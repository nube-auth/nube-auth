// Ported from apps/services/core/src/routes/v1/edge.ts.

import { createId, idPatterns, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import {
	and,
	appQueries,
	appUserQueries,
	getDb,
	inArray,
	isNull,
	licenseHistoryQueries,
	licenseQueries,
	planQueries,
	plans,
	priceQueries,
	sessionQueries,
	subscriptionQueries,
	userQueries,
	users,
} from "../../../db/index.ts";
import { createLogger } from "../../../platform/logger.ts";
import { fireWebhookEvent } from "../../../platform/outbound-webhooks.ts";
import { requiredParam } from "../../utils/route-param.js";
import {
	canCancel,
	cancelSubscription,
	canResume,
	describeSubscription,
	pickSubscription,
	resumeSubscription,
} from "../../utils/subscription-actions.js";

const log = createLogger("edge-routes");
export const edgeRoutes = new Hono();

async function loadApp(publicId: string) {
	return appQueries.findByPublicId(getDb(), publicId);
}

edgeRoutes.get("/users/:userId", async (c: Context) => {
	const user = await userQueries.findByPublicId(getDb(), requiredParam(c, "userId"));
	return c.json({
		createdAt: user?.created_at ? new Date(user.created_at).toISOString() : null,
	});
});

edgeRoutes.patch("/users/:userId", async (c: Context) => {
	try {
		const db = getDb();
		const user = await userQueries.findByPublicId(db, requiredParam(c, "userId"));
		if (!user) return c.json({ error: "User not found" }, 404);

		const { name, picture } = (await c.req.json()) as { name?: string; picture?: string };
		const updateData: Parameters<typeof userQueries.update>[2] = {};
		if (name !== undefined) updateData.name = name;
		if (picture !== undefined) updateData.avatar_url = picture;
		const updated = (await userQueries.update(db, user.id, updateData))[0];
		if (!updated) return c.json({ error: "User not found" }, 404);

		return c.json({
			id: updated.public_id,
			email: updated.primary_email,
			name: updated.name,
			createdAt: updated.created_at ? new Date(updated.created_at).toISOString() : null,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Update profile error");
		return c.json({ error: "Failed to update profile" }, 500);
	}
});

edgeRoutes.get("/users/:userId/sessions", async (c: Context) => {
	const db = getDb();
	const user = await userQueries.findByPublicId(db, requiredParam(c, "userId"));
	if (!user) return c.json({ error: "User not found" }, 404);
	const current = c.req.query("current");
	const sessionRows = await sessionQueries.findActiveByUserId(db, user.id);
	sessionRows.sort((a, b) => {
		const aIsCurrent = a.public_id === current;
		const bIsCurrent = b.public_id === current;
		if (aIsCurrent !== bIsCurrent) return aIsCurrent ? -1 : 1;
		return new Date(b.last_seen_at).getTime() - new Date(a.last_seen_at).getTime();
	});
	return c.json({
		sessions: sessionRows.map((session) => ({
			id: session.public_id,
			createdAt: new Date(session.created_at).toISOString(),
			lastSeenAt: new Date(session.last_seen_at).toISOString(),
			expiresAt: new Date(session.expires_at).toISOString(),
			isCurrent: session.public_id === current,
			ipAddress: session.ip_address || null,
			userAgent: session.user_agent || null,
			country: session.country || null,
		})),
	});
});

edgeRoutes.delete("/users/:userId/sessions", async (c: Context) => {
	const db = getDb();
	const user = await userQueries.findByPublicId(db, requiredParam(c, "userId"));
	if (!user) return c.json({ error: "User not found" }, 404);
	const activeSessions = await sessionQueries.findActiveByUserId(db, user.id);
	for (const session of activeSessions) {
		await sessionQueries.revoke(db, session.id);
	}
	return c.json({ revoked: activeSessions.length });
});

edgeRoutes.delete("/users/:userId/sessions/:sessionId", async (c: Context) => {
	const sessionId = requiredParam(c, "sessionId");
	if (!idPatterns.session.test(sessionId)) return c.json({ error: "Invalid session id" }, 400);
	const db = getDb();
	const user = await userQueries.findByPublicId(db, requiredParam(c, "userId"));
	if (!user) return c.json({ error: "User not found" }, 404);
	const session = await sessionQueries.findByPublicId(db, sessionId);
	if (!session || session.user_id !== user.id) return c.json({ error: "Session not found" }, 404);
	await sessionQueries.revoke(db, session.id);
	return c.json({ publicId: session.public_id });
});

edgeRoutes.get("/users/:userId/apps/:appId/subscription", async (c: Context) => {
	const db = getDb();
	const [user, app] = await Promise.all([
		userQueries.findByPublicId(db, requiredParam(c, "userId")),
		appQueries.findByPublicId(db, requiredParam(c, "appId")),
	]);
	const empty = { hasActivePlan: false, planSlug: null, status: null, billingInterval: null, periodEnd: null };
	if (!user || !app) return c.json(empty);

	const subscription = await subscriptionQueries.findActiveByUserAndApp(db, user.id, app.id);
	if (!subscription) {
		const license = await licenseQueries.findByUserAndApp(db, user.id, app.id);
		if (license?.status !== "active") return c.json(empty);
		const licensePrice = license.price_id ? await priceQueries.findByInternalId_(db, license.price_id) : null;
		const licensePlan = licensePrice
			? await planQueries.findByInternalId_(db, licensePrice.plan_id)
			: license.plan_id
				? await planQueries.findByInternalId_(db, license.plan_id)
				: null;
		return c.json({
			hasActivePlan: true,
			planSlug: licensePlan?.slug ?? null,
			status: license.status,
			billingInterval: null,
			periodEnd: license.valid_until ? new Date(license.valid_until).toISOString() : null,
		});
	}

	const subMeta = (subscription.metadata as Record<string, unknown> | null) ?? {};
	const metaPriceId = typeof subMeta["priceId"] === "number" ? subMeta["priceId"] : undefined;
	const priceId = subscription.price_id ?? metaPriceId;
	const price = priceId ? await priceQueries.findByInternalId_(db, priceId) : null;
	const plan = price ? await planQueries.findByInternalId_(db, price.plan_id) : null;
	return c.json({
		hasActivePlan: true,
		planSlug: plan?.slug ?? null,
		priceId: price?.public_id ?? null,
		status: subscription.status,
		billingInterval: subscription.billing_interval,
		periodEnd: subscription.billing_period_end ? new Date(subscription.billing_period_end).toISOString() : null,
	});
});

edgeRoutes.get("/apps/:appId/client-secret-hash", async (c: Context) => {
	const app = await loadApp(requiredParam(c, "appId"));
	if (!app) return c.json({ error: "App not found" }, 404);
	return c.json({ hash: app.client_secret_hash ?? null, isActive: app.is_active });
});

edgeRoutes.get("/apps/:appId/security-settings", async (c: Context) => {
	const app = await loadApp(requiredParam(c, "appId"));
	if (!app) return c.json({ error: "App not found" }, 404);
	return c.json({
		corsOrigins: app.cors_origins ?? [],
		allowedHosts: app.allowed_hosts ?? [],
	});
});

edgeRoutes.post("/service-token/resolve", async (c: Context) => {
	const { token } = (await c.req.json()) as { token?: string };
	if (!token) return c.json({ error: "Unauthorized" }, 401);
	const app = await appQueries.findByServiceToken(getDb(), token);
	if (!app) return c.json({ error: "Unauthorized" }, 401);
	return c.json({ appId: app.public_id });
});

edgeRoutes.post("/apps/:appId/users/provision", async (c: Context) => {
	try {
		const body = (await c.req.json()) as { email?: string; name?: string; avatarUrl?: string };
		if (!body.email || typeof body.email !== "string") return c.json({ error: "email is required" }, 400);
		const db = getDb();
		const app = await loadApp(requiredParam(c, "appId"));
		if (!app) return c.json({ error: "App not found" }, 404);

		let user = await userQueries.findByEmail(db, body.email);
		let created = false;
		if (!user) {
			user = await userQueries.create(db, {
				public_id: createId("user"),
				primary_email: body.email.toLowerCase(),
				// The app vouches for this address, the user hasn't shown it is theirs. Signing in does that.
				primary_email_verified: false,
				name: body.name ?? null,
				avatar_url: body.avatarUrl ?? null,
			});
			created = true;
		}
		await appUserQueries.upsert(db, app.id, user.id);
		return c.json({ userId: user.public_id }, created ? 201 : 200);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Provision user error");
		return c.json({ error: "Failed to provision user" }, 500);
	}
});

edgeRoutes.get("/apps/:appId/plans", async (c: Context) => {
	const app = await loadApp(requiredParam(c, "appId"));
	if (!app) return c.json({ error: "App not found" }, 404);
	const plansList = await planQueries.findActiveByAppId(getDb(), app.id);
	return c.json({
		plans: plansList.map((plan) => ({
			planId: plan.public_id,
			name: plan.name,
			slug: plan.slug,
			description: plan.description ?? null,
			features: plan.features && !Array.isArray(plan.features) ? plan.features : {},
			displayOrder: plan.display_order,
		})),
	});
});

edgeRoutes.get("/apps/:appId/plans/:planId/prices", async (c: Context) => {
	const planPublicId = requiredParam(c, "planId");
	const db = getDb();
	const app = await loadApp(requiredParam(c, "appId"));
	if (!app) return c.json({ error: "App not found" }, 404);
	const plan = await planQueries.findByPublicId(db, planPublicId);
	if (!plan || plan.app_id !== app.id) return c.json({ error: "Plan not found" }, 404);
	const pricesList = await priceQueries.findActiveByPlanId(db, plan.id);
	return c.json({
		planId: plan.public_id,
		prices: pricesList.map((price) => ({
			priceId: price.public_id,
			billingType: price.billing_type,
			interval: price.interval ?? null,
			amountCents: price.amount_cents,
			currency: price.currency,
			trialEnabled: price.trial_enabled,
			trialDays: price.trial_days ?? null,
			metadata: price.metadata ?? {},
		})),
	});
});

edgeRoutes.get("/apps/:appId/users", async (c: Context) => {
	const app = await loadApp(requiredParam(c, "appId"));
	if (!app) return c.json({ error: "App not found" }, 404);
	const limitRaw = Number(c.req.query("limit") ?? "100");
	const limit = Number.isFinite(limitRaw) && Number.isInteger(limitRaw) ? Math.min(Math.max(1, limitRaw), 500) : 100;
	const pageRaw = Number(c.req.query("page") ?? "1");
	const page = Number.isFinite(pageRaw) && Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;
	const offset = (page - 1) * limit;
	const db = getDb();
	const allLicenses = await licenseQueries.findByAppId(db, app.id);
	const total = allLicenses.length;
	const paginated = allLicenses.slice(offset, offset + limit);
	if (paginated.length === 0) return c.json({ users: [], total, page, limit, hasMore: false });

	const uniqueUserIds = [...new Set(paginated.map((license) => license.user_id))];
	const uniquePlanIds = [...new Set(paginated.map((license) => license.plan_id))];
	const [userRows, planRows] = await Promise.all([
		uniqueUserIds.length ? db.select().from(users).where(inArray(users.id, uniqueUserIds)) : [],
		uniquePlanIds.length
			? db
					.select()
					.from(plans)
					.where(and(inArray(plans.id, uniquePlanIds), isNull(plans.deleted_at)))
			: [],
	]);
	const userMap = new Map(userRows.map((user) => [user.id, user]));
	const planMap = new Map(planRows.map((plan) => [plan.id, plan]));
	const listed = paginated.map((license) => {
		const user = userMap.get(license.user_id);
		const plan = planMap.get(license.plan_id);
		return {
			userId: user?.public_id ?? null,
			email: user?.primary_email ?? null,
			name: user?.name ?? null,
			emailVerified: user?.primary_email_verified ?? false,
			createdAt: user ? new Date(user.created_at).toISOString() : null,
			license: {
				licenseId: license.public_id,
				status: license.status,
				source: license.source ?? null,
				maxActivations: license.max_activations ?? null,
				validFrom: Math.floor(license.created_at.getTime() / 1000),
				validUntil: license.valid_until ? Math.floor(new Date(license.valid_until).getTime() / 1000) : null,
				plan: plan
					? {
							planId: plan.public_id,
							slug: plan.slug,
							name: plan.name,
							features: (plan.features as Record<string, unknown>) ?? {},
						}
					: null,
			},
		};
	});
	return c.json({ users: listed, total, page, limit, hasMore: offset + limit < total });
});

/** A license as the app backend sees it: plan, price (with its metadata) and subscription. */
async function describeLicense(
	db: ReturnType<typeof getDb>,
	license: NonNullable<Awaited<ReturnType<typeof licenseQueries.findByInternalId_>>>,
) {
	const price = license.price_id ? await priceQueries.findByInternalId_(db, license.price_id) : null;
	const plan = price
		? await planQueries.findByInternalId_(db, price.plan_id)
		: await planQueries.findByInternalId_(db, license.plan_id);
	const subscription = (await subscriptionQueries.findByLicenseId(db, license.id))[0] ?? null;
	return {
		licenseId: license.public_id,
		status: license.status,
		source: license.source ?? null,
		maxActivations: license.max_activations ?? null,
		validFrom: Math.floor(license.created_at.getTime() / 1000),
		validUntil: license.valid_until ? Math.floor(new Date(license.valid_until).getTime() / 1000) : null,
		plan: plan
			? {
					planId: plan.public_id,
					slug: plan.slug,
					name: plan.name,
					features: (plan.features as Record<string, unknown>) ?? {},
				}
			: null,
		price: price
			? {
					priceId: price.public_id,
					billingType: price.billing_type,
					interval: price.interval ?? null,
					metadata: price.metadata ?? {},
				}
			: null,
		subscription: subscription
			? {
					subscriptionId: subscription.public_id,
					status: subscription.status,
					billingInterval: subscription.billing_interval ?? null,
					periodEnd: subscription.billing_period_end
						? new Date(subscription.billing_period_end).toISOString()
						: null,
					cancelAtPeriodEnd: subscription.cancel_at_period_end,
				}
			: null,
	};
}

async function loadAppAndUser(c: Context) {
	const userPublicId = requiredParam(c, "userId");
	if (!idPatterns.user.test(userPublicId)) return { error: c.json({ error: "Invalid userId" }, 400) };
	const db = getDb();
	const app = await loadApp(requiredParam(c, "appId"));
	if (!app) return { error: c.json({ error: "App not found" }, 404) };
	const user = await userQueries.findByPublicId(db, userPublicId);
	if (!user) return { error: c.json({ error: "User not found" }, 404) };
	return { db, app, user };
}

/** The user's license. With multiple licenses, the primary one; use /licenses for all of them. */
edgeRoutes.get("/apps/:appId/users/:userId/license", async (c: Context) => {
	const loaded = await loadAppAndUser(c);
	if ("error" in loaded) return loaded.error;
	const { db, app, user } = loaded;
	const license = await licenseQueries.findByUserAndApp(db, user.id, app.id);
	if (!license) return c.json({ error: "No license found for this user" }, 404);
	return c.json(await describeLicense(db, license));
});

/** Every license the user holds in this app. */
edgeRoutes.get("/apps/:appId/users/:userId/licenses", async (c: Context) => {
	const loaded = await loadAppAndUser(c);
	if ("error" in loaded) return loaded.error;
	const { db, app, user } = loaded;
	const all = await licenseQueries.findAllByUserAndApp(db, user.id, app.id);
	return c.json({
		multipleLicenses: app.multiple_licenses,
		licenses: await Promise.all(all.map((license) => describeLicense(db, license))),
	});
});

const GrantSchema = z.object({
	planId: z.string().min(1),
	priceId: z.string().min(1).optional(),
	durationDays: z.number().int().min(1).max(3650),
	maxActivations: z.number().int().min(1).optional(),
	note: z.string().max(500).optional(),
});

/**
 * Grant the user a license for a set number of days, with no payment: for example free
 * months that come with a purchase. Only for apps with multiple licenses, so a grant is
 * always its own license and never replaces one that was paid for.
 */
edgeRoutes.post("/apps/:appId/users/:userId/licenses", async (c: Context) => {
	try {
		const loaded = await loadAppAndUser(c);
		if ("error" in loaded) return loaded.error;
		const { db, app, user } = loaded;
		if (!app.multiple_licenses) {
			return c.json({ error: "Granting licenses needs an app that allows multiple licenses" }, 400);
		}

		const body = GrantSchema.parse(await c.req.json());
		const plan = await planQueries.findByPublicId(db, body.planId);
		if (!plan || plan.app_id !== app.id) return c.json({ error: "Plan not found" }, 404);
		const price = body.priceId ? await priceQueries.findByPublicId(db, body.priceId) : null;
		if (body.priceId && (!price || price.plan_id !== plan.id)) return c.json({ error: "Price not found" }, 404);

		const licensePublicId = createId("license");
		const validUntil = new Date(Date.now() + body.durationDays * 24 * 60 * 60 * 1000);
		const license = await licenseQueries.create(db, {
			public_id: licensePublicId,
			user_id: user.id,
			app_id: app.id,
			plan_id: plan.id,
			price_id: price?.id ?? null,
			status: "active",
			valid_until: validUntil,
			source: "app_grant",
			source_ref: `grant:${licensePublicId}`,
			max_activations: body.maxActivations ?? null,
			metadata: body.note ? { note: body.note } : null,
		});

		await licenseHistoryQueries.create(db, {
			public_id: createId("licenseHistory"),
			license_id: license.id,
			change_type: "created",
			old_value: null,
			new_value: { plan_id: plan.id, status: "active", valid_until: validUntil.toISOString() },
			reason: "app_grant",
			changed_by_system: true,
			notes: body.note ?? null,
		});

		try {
			await fireWebhookEvent(db, app.id, "license.created", {
				licenseId: license.public_id,
				appId: app.public_id,
				userId: user.public_id,
				planId: plan.public_id,
				priceId: price?.public_id ?? null,
				priceMetadata: price?.metadata ?? {},
				status: "active",
				source: "app_grant",
				validUntil: validUntil.toISOString(),
			});
		} catch (webhookEventError) {
			log.error(
				{ err: serializeError(webhookEventError as Error), licenseId: license.public_id },
				"Failed to emit license.created outbound event",
			);
		}

		return c.json(await describeLicense(db, license), 201);
	} catch (error) {
		if (error instanceof z.ZodError) return c.json({ error: "Invalid request", details: error.issues }, 400);
		log.error({ err: serializeError(error as Error) }, "Grant license error");
		return c.json({ error: "Failed to grant license" }, 500);
	}
});

/** Every subscription the user has in this app. */
edgeRoutes.get("/apps/:appId/users/:userId/subscriptions", async (c: Context) => {
	const loaded = await loadAppAndUser(c);
	if ("error" in loaded) return loaded.error;
	const { db, app, user } = loaded;
	const all = await subscriptionQueries.findAllByUserAndApp(db, user.id, app.id);
	return c.json({ subscriptions: await Promise.all(all.map((sub) => describeSubscription(db, sub))) });
});

/** Cancel one subscription at the payment provider, at the end of the paid period. */
edgeRoutes.post("/apps/:appId/users/:userId/subscriptions/:subscriptionId/cancel", async (c: Context) => {
	try {
		const loaded = await loadAppAndUser(c);
		if ("error" in loaded) return loaded.error;
		const { db, app, user } = loaded;
		const body = z.object({ reason: z.string().max(500).optional() }).parse(await c.req.json().catch(() => ({})));
		const picked = await pickSubscription(db, app, user, requiredParam(c, "subscriptionId"), canCancel);
		if ("error" in picked) return c.json({ error: picked.error }, picked.status);
		const result = await cancelSubscription(db, {
			app,
			user,
			sub: picked.sub,
			...(body.reason ? { reason: body.reason } : {}),
			actor: "app",
		});
		return result.ok ? c.json(result.body) : c.json({ error: result.error }, result.status);
	} catch (error) {
		if (error instanceof z.ZodError) return c.json({ error: "Invalid request", details: error.issues }, 400);
		log.error({ err: serializeError(error as Error) }, "Cancel subscription error");
		return c.json({ error: "Failed to cancel subscription" }, 500);
	}
});

/** Undo a cancellation before the paid period ends. */
edgeRoutes.post("/apps/:appId/users/:userId/subscriptions/:subscriptionId/resume", async (c: Context) => {
	try {
		const loaded = await loadAppAndUser(c);
		if ("error" in loaded) return loaded.error;
		const { db, app, user } = loaded;
		const picked = await pickSubscription(db, app, user, requiredParam(c, "subscriptionId"), canResume);
		if ("error" in picked) return c.json({ error: picked.error }, picked.status);
		const result = await resumeSubscription(db, { app, user, sub: picked.sub, actor: "app" });
		return result.ok ? c.json(result.body) : c.json({ error: result.error }, result.status);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Resume subscription error");
		return c.json({ error: "Failed to resume subscription" }, 500);
	}
});

edgeRoutes.get("/apps/:appId/users/:userId", async (c: Context) => {
	const userPublicId = requiredParam(c, "userId");
	if (!idPatterns.user.test(userPublicId)) return c.json({ error: "Invalid userId" }, 400);
	const db = getDb();
	const app = await loadApp(requiredParam(c, "appId"));
	const user = await userQueries.findByPublicId(db, userPublicId);
	// An app reads only its own users: people who signed in to it, or hold a license in it.
	const isAppUser =
		app &&
		user &&
		((await appUserQueries.exists(db, app.id, user.id)) ||
			(await licenseQueries.findByUserAndApp(db, user.id, app.id)));
	if (!user || !isAppUser) return c.json({ error: "User not found" }, 404);
	return c.json({
		userId: user.public_id,
		email: user.primary_email,
		name: user.name ?? null,
		avatarUrl: user.avatar_url ?? null,
		emailVerified: user.primary_email_verified ?? false,
		createdAt: new Date(user.created_at).toISOString(),
	});
});
