// Signing in with Google or GitHub: from the provider's code to a user and a new sign-in.

import { GitHubOAuthAdapter, GoogleOAuthAdapter } from "@nube-auth/auth";
import { createId, type SessionEntitlements, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { waitUntil } from "#runtime/context.ts";
import { env } from "../../config/env.ts";
import {
	appQueries,
	appUserQueries,
	type Database,
	getDb,
	identityQueries,
	invitationQueries,
	licenseQueries,
	planQueries,
	projectInvitationQueries,
	projectMemberQueries,
	projectQueries,
	sessionQueries,
	userQueries,
} from "../../db/index.ts";
import { providerLinked } from "../../emails.ts";
import { enqueueEmail } from "../../platform/background.ts";
import { getClientCountry, getClientIp } from "../../platform/client-info.ts";
import { createLogger } from "../../platform/logger.ts";
import { fireWebhookEvent } from "../../platform/outbound-webhooks.ts";
import { ensureLicenseForApp } from "../../utils/license.ts";
import { enqueueSignupEmails } from "../../utils/signup-email.ts";

const log = createLogger("provider-sign-in");

export const PROVIDERS = ["google", "github"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const isProvider = (name: string | undefined): name is Provider => PROVIDERS.includes(name as Provider);

export const providerAdapter = (provider: Provider) =>
	provider === "google"
		? new GoogleOAuthAdapter({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET })
		: new GitHubOAuthAdapter({ clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET });

/** The address the provider sends the browser back to. It is registered with the provider. */
export const providerCallbackUrl = (provider: Provider) => `${env.GATEWAY_PUBLIC_URL}/v1/auth/callback/${provider}`;

/** What an admin session may open: each project, with the caller's role and the apps in it. */
export async function buildAdminEntitlements(userId: number): Promise<SessionEntitlements> {
	const db = getDb();
	const memberships = await projectMemberQueries.findByUserId(db, userId);
	const entitlements: SessionEntitlements = {};
	for (const membership of memberships) {
		const project = await projectQueries.findByInternalId_(db, membership.project_id);
		if (!project) continue;
		const projectApps = await appQueries.findByProjectId(db, membership.project_id);
		entitlements[project.public_id] = {
			role: membership.role,
			resources: projectApps.map((app) => app.public_id),
		};
	}
	return entitlements;
}

/** Invitations waiting for this address. A failure here never fails the sign-in. */
async function acceptInvitations(
	db: Database,
	userId: number,
	profile: { email: string },
	params: { appId?: string | undefined; invite?: string | undefined },
): Promise<void> {
	// Check for and consume pending app invitations
	if (params.appId) {
		try {
			const app = await appQueries.findByPublicId(db, params.appId);
			if (app) {
				// Find pending invitations for this email and app
				const pendingInvitations = await invitationQueries.findPendingByEmailAndApp(
					db,
					profile.email.toLowerCase(),
					app.id,
				);

				for (const invitation of pendingInvitations) {
					// Mark invitation as consumed
					await invitationQueries.markConsumed(db, invitation.id, userId);

					// Grant license if specified in invitation
					if (invitation.plan_id) {
						const plan = await planQueries.findByInternalId_(db, invitation.plan_id);
						if (plan) {
							const now = new Date();
							let validUntil = null;
							if (invitation.license_duration_days) {
								validUntil = new Date(
									now.getTime() + invitation.license_duration_days * 24 * 60 * 60 * 1000,
								);
							}

							// Someone who has the app already moves to the invited plan, unless they pay for theirs.
							const existing = await licenseQueries.findByUserAndApp(db, userId, app.id);
							if (!existing?.price_id) {
								await licenseQueries.upsert(db, userId, app.id, {
									public_id: createId("license"),
									plan_id: plan.id,
									status: "active",
									source: "invitation",
									valid_until: validUntil,
								});
							}
						}
					}
				}
			}
		} catch (invitationError) {
			log.error(
				{ err: serializeError(invitationError as Error), appId: params.appId },
				"Error processing app invitations",
			);
			// Don't fail signup if invitation processing fails
		}
	}

	// Check for and consume pending project invitations
	try {
		// First check if there's a specific project invitation code passed
		if (params.invite) {
			const projectInvitation = await projectInvitationQueries.findByPublicId(db, params.invite);
			if (
				projectInvitation?.status === "pending" &&
				projectInvitation.deleted_at === null &&
				projectInvitation.expires_at.getTime() > Date.now() &&
				projectInvitation.email.toLowerCase() === profile.email.toLowerCase()
			) {
				// Check if user is not already a member
				const existingMember = await projectMemberQueries.findByProjectAndUser(
					db,
					projectInvitation.project_id,
					userId,
				);

				if (!existingMember || existingMember.length === 0) {
					// Create project member entry
					await projectMemberQueries.create(db, {
						public_id: createId("projectMember"),
						project_id: projectInvitation.project_id,
						user_id: userId,
						role: projectInvitation.role || "member",
					});
				}

				// Mark project invitation as accepted
				await projectInvitationQueries.update(db, projectInvitation.id, {
					status: "accepted",
					accepted_by_user_id: userId,
					accepted_at: new Date(),
				});
			}
		} else {
			// Fallback: look up by email if no specific invitation code was passed
			const pendingProjectInvitations = await projectInvitationQueries.findByEmail(
				db,
				profile.email.toLowerCase(),
			);

			for (const projectInvitation of pendingProjectInvitations) {
				// Check if user is not already a member
				const existingMember = await projectMemberQueries.findByProjectAndUser(
					db,
					projectInvitation.project_id,
					userId,
				);

				if (!existingMember || existingMember.length === 0) {
					// Create project member entry
					await projectMemberQueries.create(db, {
						public_id: createId("projectMember"),
						project_id: projectInvitation.project_id,
						user_id: userId,
						role: projectInvitation.role || "member",
					});
				}

				// Mark project invitation as accepted
				await projectInvitationQueries.update(db, projectInvitation.id, {
					status: "accepted",
					accepted_by_user_id: userId,
					accepted_at: new Date(),
				});
			}
		}
	} catch (projectInvitationError) {
		log.error(
			{ err: serializeError(projectInvitationError as Error), invite: params.invite },
			"Error processing project invitations",
		);
		// Don't fail signup if invitation processing fails
	}
}

/** Swaps the provider's code for the person's profile, finds or creates their user, and signs them in. */
export async function signInWithProvider(
	c: Context,
	params: { provider: Provider; code: string; appId?: string | undefined; invite?: string | undefined },
) {
	const { provider, appId } = params;
	const db = getDb();
	const adapter = providerAdapter(provider);
	const token = await adapter.exchangeCodeForTokens(params.code, providerCallbackUrl(provider));
	// Google signs the profile into an ID token; GitHub is asked for it with the access token.
	const profile = await adapter.fetchUserProfile((token as { idToken?: string }).idToken || token.accessToken);

	const identity = await identityQueries.findByProviderUserId(db, provider, profile.id);
	// The adapters refuse an address the provider has not verified, so an account with the same one
	// belongs to the same person, however they signed in before.
	let user = identity
		? await userQueries.findByInternalId_(db, identity.user_id)
		: await userQueries.findByEmail(db, profile.email);
	if (identity && !user) throw new Error("The identity's user no longer exists");

	const isNewUser = !user;
	/** Their account was opened another way until now, so they should hear of the new one. */
	const linksProvider = !identity && user?.primary_email_verified === true;
	user ??= await userQueries.create(db, {
		public_id: createId("user"),
		primary_email: profile.email,
		primary_email_verified: true,
		name: profile.name,
		avatar_url: profile.picture || null,
	});
	if (!user.primary_email_verified) {
		// An app added this address. Its owner has now arrived, so their own details replace the app's.
		[user = user] = await userQueries.update(db, user.id, {
			primary_email_verified: true,
			name: profile.name,
			avatar_url: profile.picture || null,
		});
	}
	if (!identity) {
		await identityQueries.create(db, {
			public_id: createId("identity"),
			user_id: user.id,
			provider,
			provider_user_id: profile.id,
			email: profile.email,
			email_verified: true,
		});
		await acceptInvitations(db, user.id, profile, params);
	}

	await ensureLicenseForApp(db, user.id, appId);

	const app = appId ? await appQueries.findByPublicId(db, appId) : undefined;
	if (app) {
		try {
			// Remembers everyone who has signed in to the app, whatever happens to the session.
			await appUserQueries.upsert(db, app.id, user.id);
		} catch (error) {
			log.error({ err: serializeError(error as Error), appId }, "Failed to upsert app_user");
		}
	}

	const session = await sessionQueries.create(db, {
		public_id: createId("session"),
		user_id: user.id,
		expires_at: new Date(Date.now() + env.CORE_SESSION_TTL_SECONDS * 1000),
		ip_address: getClientIp(c),
		user_agent: c.req.header("user-agent") || null,
		country: getClientCountry(c),
		...(app ? { app_id: app.id } : {}),
	});

	if (linksProvider && user.primary_email) {
		waitUntil(
			enqueueEmail({
				to: user.primary_email,
				...providerLinked(
					user.name || user.primary_email.split("@")[0] || "there",
					provider === "google" ? "Google" : "GitHub",
				),
			}).catch((err: unknown) => {
				log.error({ err: serializeError(err as Error) }, "Failed to enqueue the linked provider email");
			}),
		);
	}
	if (isNewUser) {
		enqueueSignupEmails({
			email: user.primary_email ?? "",
			userName: user.name || user.primary_email?.split("@")[0] || "",
			appName: app?.name,
		});
	}
	if (app) {
		if (isNewUser) {
			await fireWebhookEvent(db, app.id, "user.registered", {
				userId: user.public_id,
				email: user.primary_email,
				name: user.name,
			});
			await fireWebhookEvent(db, app.id, "oauth.connected", { userId: user.public_id, provider });
		}
		await fireWebhookEvent(db, app.id, "session.created", {
			userId: user.public_id,
			sessionId: session.public_id,
		});
	}

	return {
		user,
		session,
		/** An app decides how long its users stay signed in. */
		ttlSeconds:
			app && app.session_ttl_days > 0 ? app.session_ttl_days * 24 * 60 * 60 : env.CORE_SESSION_TTL_SECONDS,
	};
}
