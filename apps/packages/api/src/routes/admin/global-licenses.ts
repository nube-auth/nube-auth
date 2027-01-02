import { serializeError } from "@nube-auth/shared";
import { Hono } from "hono";
import {
	and,
	apps,
	desc,
	eq,
	getDb,
	inIds,
	isNull,
	licenses,
	plans,
	projectMemberQueries,
	projects,
	users,
} from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";

const log = createLogger("admin-global-licenses");

/**
 * Global license listing routes (not app-scoped).
 * Mounted at: /v1/admin/licenses
 * Results are limited to projects the caller belongs to.
 */
export const globalLicensesRouter = new Hono();

// ---------------------------------------------------------------------------
// GET / — List licenses for apps in the caller's projects
// ---------------------------------------------------------------------------
globalLicensesRouter.get("/", async (c) => {
	try {
		const userPublicId = c.get("auth")?.userId;
		if (!userPublicId) return c.json({ error: "Unauthorized" }, 401);

		const db = getDb();
		const user = c.get("auth")?.user;
		if (!user) return c.json({ error: "Unauthorized" }, 401);

		const memberships = await projectMemberQueries.findByUserId(db, user.id);
		const projectIds = memberships.filter((member) => member.deleted_at == null).map((member) => member.project_id);
		if (projectIds.length === 0) return c.json({ licenses: [] });

		const memberApps = await db
			.select({ id: apps.id, public_id: apps.public_id, name: apps.name, projectId: projects.public_id })
			.from(apps)
			.innerJoin(projects, eq(projects.id, apps.project_id))
			.where(and(inIds(apps.project_id, projectIds), isNull(apps.deleted_at)));
		if (memberApps.length === 0) return c.json({ licenses: [] });

		const appIds = memberApps.map((app) => app.id);
		const appsById = new Map(memberApps.map((app) => [app.id, app]));
		const licenseRows = await db
			.select({
				public_id: licenses.public_id,
				app_id: licenses.app_id,
				plan_id: licenses.plan_id,
				status: licenses.status,
				valid_until: licenses.valid_until,
				created_at: licenses.created_at,
				user_name: users.name,
				user_email: users.primary_email,
			})
			.from(licenses)
			.leftJoin(users, eq(users.id, licenses.user_id))
			.where(and(inIds(licenses.app_id, appIds), isNull(licenses.deleted_at)))
			.orderBy(desc(licenses.created_at));

		const planIds = [...new Set(licenseRows.map((license) => license.plan_id))];
		const planRows =
			planIds.length === 0
				? []
				: await db.select({ id: plans.id, name: plans.name }).from(plans).where(inIds(plans.id, planIds));
		const planNames = new Map(planRows.map((plan) => [plan.id, plan.name]));

		return c.json({
			licenses: licenseRows.map((license) => ({
				id: license.public_id,
				appId: appsById.get(license.app_id)?.public_id ?? null,
				appName: appsById.get(license.app_id)?.name ?? null,
				projectId: appsById.get(license.app_id)?.projectId ?? null,
				userName: license.user_name,
				userEmail: license.user_email,
				plan: planNames.get(license.plan_id) ?? "unknown",
				status: license.status,
				validUntil: license.valid_until ? new Date(license.valid_until).toISOString() : null,
				createdAt: new Date(license.created_at).toISOString(),
			})),
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to fetch global licenses");
		return c.json({ error: "Failed to fetch licenses" }, 500);
	}
});
