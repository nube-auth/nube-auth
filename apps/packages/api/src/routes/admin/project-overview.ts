import { idPatterns, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import {
	and,
	app_users,
	apps,
	atomic,
	eq,
	getDb,
	inArray,
	isNull,
	licenses,
	payment_transactions,
	project_members,
	sql,
	users,
} from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";

const log = createLogger("admin-project-overview");

export async function getProjectOverview(c: Context) {
	const projectId = c.req.param("projectId");
	if (!projectId || !idPatterns.project.test(projectId)) {
		return c.json({ error: "Invalid projectId" }, 400);
	}

	const project = c.get("authorizedAdminProject");
	if (project?.public_id !== projectId) {
		return c.json({ error: "Project not found" }, 404);
	}

	try {
		const db = getDb();
		const inProject = eq(apps.project_id, project.id);
		const isLiveApp = isNull(apps.deleted_at);
		const productionApps = and(inProject, eq(apps.is_test, false));
		const [appRows, members, [projectUsers], appUsers, licenseTotals, revenue] = await atomic(db, (tx) => [
			tx
				.select({
					id: apps.id,
					publicId: apps.public_id,
					name: apps.name,
					icon: apps.icon,
					isTest: apps.is_test,
				})
				.from(apps)
				.where(and(inProject, isLiveApp)),
			tx
				.select({
					id: project_members.public_id,
					userId: sql<string>`${users.public_id}`.as("member_user_id"),
					name: users.name,
					role: project_members.role,
					createdAt: project_members.created_at,
				})
				.from(project_members)
				.innerJoin(users, eq(users.id, project_members.user_id))
				.where(and(eq(project_members.project_id, project.id), isNull(project_members.deleted_at))),
			// Project user and revenue totals include historical activity in archived apps.
			tx
				.select({ count: sql<number>`count(distinct ${app_users.user_id})` })
				.from(app_users)
				.innerJoin(apps, eq(apps.id, app_users.app_id))
				.where(productionApps),
			tx
				.select({ appId: app_users.app_id, count: sql<number>`count(*)` })
				.from(app_users)
				.innerJoin(apps, eq(apps.id, app_users.app_id))
				.where(and(productionApps, isLiveApp))
				.groupBy(app_users.app_id),
			tx
				.select({
					appId: licenses.app_id,
					count: sql<number>`count(*)`,
					active: sql<number>`sum(case when ${licenses.status} in ('active', 'trialing') then 1 else 0 end)`,
				})
				.from(licenses)
				.innerJoin(apps, eq(apps.id, licenses.app_id))
				.where(and(productionApps, isLiveApp, isNull(licenses.deleted_at), eq(licenses.is_test, false)))
				.groupBy(licenses.app_id),
			tx
				.select({
					appId: licenses.app_id,
					currency: payment_transactions.currency,
					cents: sql<number>`sum(${payment_transactions.amount_cents})`,
				})
				.from(payment_transactions)
				.innerJoin(licenses, eq(licenses.id, payment_transactions.license_id))
				.innerJoin(apps, eq(apps.id, licenses.app_id))
				.where(
					and(
						productionApps,
						eq(licenses.is_test, false),
						eq(payment_transactions.status, "success"),
						inArray(payment_transactions.type, ["purchase", "renewal"]),
					),
				)
				.groupBy(licenses.app_id, payment_transactions.currency),
		]);

		const usersByApp = new Map(appUsers.map((row) => [row.appId, row.count]));
		const licensesByApp = new Map(licenseTotals.map((row) => [row.appId, row.count]));
		// Amounts in different currencies are never added together.
		const sumByCurrency = (rows: typeof revenue) => {
			const totals: Record<string, number> = {};
			for (const row of rows) totals[row.currency] = (totals[row.currency] ?? 0) + Number(row.cents) / 100;
			return totals;
		};
		const revenueByCurrency = sumByCurrency(revenue);

		return c.json({
			project: {
				id: project.public_id,
				name: project.name,
				slug: project.slug,
				description: project.description ?? undefined,
				icon: project.icon,
				createdAt: project.created_at,
				updatedAt: project.updated_at,
			},
			apps: appRows.map((app) => {
				const appRevenue = sumByCurrency(revenue.filter((row) => row.appId === app.id));
				return {
					id: app.publicId,
					name: app.name,
					icon: app.icon,
					stats: app.isTest
						? null
						: {
								users: usersByApp.get(app.id) ?? 0,
								licenses: licensesByApp.get(app.id) ?? 0,
								revenue: appRevenue["usd"] ?? 0,
								revenueByCurrency: appRevenue,
							},
				};
			}),
			members,
			stats: {
				totalApps: appRows.filter((app) => !app.isTest).length,
				totalUsers: projectUsers?.count ?? 0,
				totalLicenses: licenseTotals.reduce((sum, row) => sum + row.count, 0),
				activeLicenses: licenseTotals.reduce((sum, row) => sum + row.active, 0),
				totalRevenue: revenueByCurrency["usd"] ?? 0,
				revenueByCurrency,
			},
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get project overview error");
		return c.json({ error: "Failed to get project overview" }, 500);
	}
}
