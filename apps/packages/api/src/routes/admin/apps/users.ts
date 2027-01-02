import { createId, idPatterns, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import {
	appQueries,
	appUserQueries,
	auditLogQueries,
	getDb,
	licenseQueries,
	planQueries,
	projectMemberQueries,
	projectQueries,
	subscriptionQueries,
	userQueries,
} from "../../../db/index.ts";
import { getClientIp } from "../../../platform/client-info.ts";
import { appProfiles } from "../../../utils/app-profile.ts";
import { licenseStatus } from "../../../utils/license.ts";
import { requiredParam } from "../../../utils/route-param.ts";
import { endSubscriptions } from "../../../utils/subscription-actions.ts";

import { log } from "./shared.ts";

const userRoutes = new Hono();

/**
 * GET /:projectId/apps/:appId/users
 * List users of an app (via licenses)
 */
userRoutes.get("/:projectId/apps/:appId/users", async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");
		const appId = requiredParam(c, "appId");

		if (!appId || !idPatterns.app.test(appId)) {
			return c.json({ error: "Invalid appId" }, 400);
		}

		const db = getDb();

		const app = await appQueries.findByPublicId(db, appId);
		if (!app) {
			return c.json({ error: "App not found" }, 404);
		}

		// Verify app belongs to project if projectId provided
		if (projectId) {
			const project = await projectQueries.findByPublicId(db, projectId);
			if (!project || app.project_id !== project.id) {
				return c.json({ error: "App not found in this project" }, 404);
			}
		}

		// Get all users who have ever authenticated with this app (persistent, not session-based)
		const appUserRows = await appUserQueries.findByAppId(db, app.id);

		const appLicenses = await licenseQueries.findByAppId(db, app.id);
		const licenseByUserId = new Map(appLicenses.map((l) => [l.user_id, l]));

		const allByUserId = Map.groupBy(appLicenses, (license) => license.user_id);

		// Build plan map to avoid repeated DB calls
		const planIds = [...new Set(appLicenses.map((l) => l.plan_id))];
		const planMap = new Map<number, { name: string; slug: string }>();
		for (const planId of planIds) {
			const plan = await planQueries.findByInternalId_(db, planId);
			if (plan) planMap.set(planId, { name: plan.name, slug: plan.slug });
		}

		const userRows = await userQueries.findByInternalIds_(
			db,
			appUserRows.map((row) => row.user_id),
		);
		const usersById = new Map(userRows.map((user) => [user.id, user]));
		const profileOf = await appProfiles(db, app.id, userRows);

		const validUsers = appUserRows.flatMap((row) => {
			const user = usersById.get(row.user_id);
			if (!user) return [];
			const license = licenseByUserId.get(user.id);
			const plan = license ? planMap.get(license.plan_id) : undefined;
			return {
				id: user.public_id,
				...profileOf(user),
				email: user.primary_email,
				primaryEmailVerified: user.primary_email_verified,
				plan: plan?.slug ?? null,
				status: license ? licenseStatus(license) : "no_license",
				licenseId: license?.public_id ?? null,
				licenses: (allByUserId.get(user.id) ?? []).map((owned) => ({
					licenseId: owned.public_id,
					plan: planMap.get(owned.plan_id)?.name ?? "Unknown plan",
					status: licenseStatus(owned),
					source: owned.source,
					validUntil: owned.valid_until ? new Date(owned.valid_until).toISOString() : null,
					createdAt: new Date(owned.created_at).toISOString(),
				})),
				createdAt: Math.floor(new Date(row.created_at).getTime() / 1000),
				lastSeenAt: Math.floor(new Date(row.last_seen_at).getTime() / 1000),
				licenseValidUntil: license?.valid_until
					? Math.floor(new Date(license.valid_until).getTime() / 1000)
					: null,
			};
		});

		return c.json({
			users: validUsers,
			total: validUsers.length,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get app users error");
		return c.json({ error: "Failed to get app users" }, 500);
	}
});

/**
 * POST /:projectId/apps/:appId/users/:userId
 * Remove a user from an app (app-scoped cleanup only; keeps global account)
 */
userRoutes.post("/:projectId/apps/:appId/users/:userId", async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");
		const appId = requiredParam(c, "appId");
		const targetUserId = requiredParam(c, "userId");

		if (!appId || !idPatterns.app.test(appId)) {
			return c.json({ error: "Invalid appId" }, 400);
		}

		if (!targetUserId || !idPatterns.user.test(targetUserId)) {
			return c.json({ error: "Invalid userId" }, 400);
		}

		const requesterUserId = c.get("auth")?.userId;
		if (!requesterUserId) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		const app = await appQueries.findByPublicId(db, appId);
		if (!app) {
			return c.json({ error: "App not found" }, 404);
		}

		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project || app.project_id !== project.id) {
			return c.json({ error: "App not found in this project" }, 404);
		}

		const requester = c.get("auth")?.user;
		if (!requester) {
			return c.json({ error: "User not found" }, 404);
		}

		const targetUser = await userQueries.findByPublicId(db, targetUserId);
		if (!targetUser) {
			return c.json({ error: "Target user not found" }, 404);
		}

		const member = await projectMemberQueries.findByProjectAndUser(db, project.id, requester.id);
		const userMember = member?.[0];
		if (!userMember || (userMember.role !== "owner" && userMember.role !== "admin")) {
			return c.json({ error: "Forbidden" }, 403);
		}

		// First at the payment provider. If it refuses, the user stays, so nobody is charged for nothing.
		const stopped = await endSubscriptions(db, {
			app,
			user: targetUser,
			subs: await subscriptionQueries.findAllByUserAndApp(db, targetUser.id, app.id),
			adminId: requester.id,
			reason: "User removed from the app",
		});
		if (!stopped.ok) return c.json({ error: stopped.error }, stopped.status);

		// Sessions, subscriptions, every license and its activations, and the membership go in one batch.
		const removal = await appUserQueries.removeUserFromApp(db, app.id, targetUser.id);
		const result = {
			revokedSessions: removal.revokedSessions,
			endedSubscriptions: stopped.ended,
			deactivatedActivations: removal.deactivatedActivations,
			licenseRemoved: removal.licensesRemoved > 0,
			licensesRemoved: removal.licensesRemoved,
			removedAppMembership: removal.removedAppMembership,
		};

		try {
			await auditLogQueries.create(db, {
				public_id: createId("auditLog"),
				user_id: requester.id,
				project_id: project.id,
				app_id: app.id,
				action: "app.user.removed",
				entity_type: "app_user",
				entity_id: targetUser.public_id,
				changes: {
					targetUserId: targetUser.public_id,
					revokedSessions: result.revokedSessions,
					endedSubscriptions: result.endedSubscriptions,
					deactivatedActivations: result.deactivatedActivations,
					licenseRemoved: result.licenseRemoved,
					removedAppMembership: result.removedAppMembership,
				},
				ip_address: getClientIp(c),
			});
		} catch (auditError) {
			log.error({ err: serializeError(auditError as Error) }, "Failed to create audit log");
		}

		return c.json({
			message: "User removed from app successfully",
			userId: targetUser.public_id,
			appId: app.public_id,
			projectId: project.public_id,
			cleanup: result,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Remove app user error");
		return c.json({ error: "Failed to remove user from app" }, 500);
	}
});

export { userRoutes };
