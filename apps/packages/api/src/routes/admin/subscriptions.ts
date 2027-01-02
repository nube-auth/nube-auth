import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import {
	appQueries,
	getDb,
	inArray,
	licenseQueries,
	licenses,
	planQueries,
	plans,
	priceQueries,
	prices,
	subscriptionQueries,
	userQueries,
	users,
} from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";
import { requiredParam } from "../../utils/route-param.ts";
import { cancelSubscription, resumeSubscription } from "../../utils/subscription-actions.ts";

const log = createLogger("admin-subscription-routes");

/**
 * App-scoped admin subscription routes.
 * Mounted at: /v1/admin/apps/:appId/subscriptions
 */
export const subscriptionsRouter = new Hono();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatSubscription(sub: any, extras?: { user?: any; plan?: any; price?: any }) {
	return {
		subscriptionId: sub.public_id,
		userId: extras?.user?.public_id,
		userEmail: extras?.user?.primary_email,
		userName: extras?.user?.name,
		plan: extras?.plan
			? { planId: extras.plan.public_id, name: extras.plan.name, slug: extras.plan.slug }
			: undefined,
		price: extras?.price
			? {
					priceId: extras.price.public_id,
					billingType: extras.price.billing_type,
					interval: extras.price.interval,
					amountCents: extras.price.amount_cents,
				}
			: undefined,
		status: sub.status,
		provider: sub.provider,
		billingInterval: sub.billing_interval,
		billingPeriodStart: sub.billing_period_start ? new Date(sub.billing_period_start).toISOString() : null,
		billingPeriodEnd: sub.billing_period_end ? new Date(sub.billing_period_end).toISOString() : null,
		nextBillingDate: sub.next_billing_date ? new Date(sub.next_billing_date).toISOString() : null,
		cancelAtPeriodEnd: sub.cancel_at_period_end,
		canceledAt: sub.canceled_at ? new Date(sub.canceled_at).toISOString() : null,
		trialStart: sub.trial_start ? new Date(sub.trial_start).toISOString() : null,
		trialEnd: sub.trial_end ? new Date(sub.trial_end).toISOString() : null,
		amountCents: sub.amount_cents,
		currency: sub.currency,
		createdAt: new Date(sub.created_at).toISOString(),
		updatedAt: new Date(sub.updated_at).toISOString(),
	};
}

// ---------------------------------------------------------------------------
// GET / — List subscriptions for app
// ---------------------------------------------------------------------------

subscriptionsRouter.get("/", async (c: Context) => {
	try {
		const appId = requiredParam(c, "appId");
		const statusFilter = c.req.query("status") as string | undefined;

		const db = getDb();
		const app = await appQueries.findByPublicId(db, appId);
		if (!app) return c.json({ error: "App not found" }, 404);

		const allSubs = await subscriptionQueries.findByAppId(db, app.id);

		const filtered = statusFilter ? allSubs.filter((s) => s.status === statusFilter) : allSubs;

		const userIds = [...new Set(filtered.map((sub) => sub.user_id))];
		const licenseIds = [...new Set(filtered.flatMap((sub) => (sub.license_id ? [sub.license_id] : [])))];
		const priceIds = [...new Set(filtered.flatMap((sub) => (sub.price_id ? [sub.price_id] : [])))];
		const [userRows, licenseRows, priceRows] = await Promise.all([
			userIds.length ? db.select().from(users).where(inArray(users.id, userIds)) : [],
			licenseIds.length ? db.select().from(licenses).where(inArray(licenses.id, licenseIds)) : [],
			priceIds.length ? db.select().from(prices).where(inArray(prices.id, priceIds)) : [],
		]);
		const planIds = [...new Set(licenseRows.map((license) => license.plan_id))];
		const planRows = planIds.length ? await db.select().from(plans).where(inArray(plans.id, planIds)) : [];
		const usersById = new Map(userRows.map((user) => [user.id, user]));
		const licensesById = new Map(licenseRows.map((license) => [license.id, license]));
		const plansById = new Map(planRows.map((plan) => [plan.id, plan]));
		const pricesById = new Map(priceRows.map((price) => [price.id, price]));
		const results = filtered.map((sub) => {
			const license = sub.license_id ? licensesById.get(sub.license_id) : null;
			return formatSubscription(sub, {
				user: usersById.get(sub.user_id),
				plan: license ? plansById.get(license.plan_id) : null,
				price: sub.price_id ? pricesById.get(sub.price_id) : null,
			});
		});

		return c.json({ subscriptions: results, total: results.length });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "List subscriptions error");
		return c.json({ error: "Failed to list subscriptions" }, 500);
	}
});

// ---------------------------------------------------------------------------
// GET /:subId — Get subscription detail
// ---------------------------------------------------------------------------

subscriptionsRouter.get("/:subId", async (c: Context) => {
	try {
		const appId = requiredParam(c, "appId");
		const subId = requiredParam(c, "subId");

		const db = getDb();
		const app = await appQueries.findByPublicId(db, appId);
		if (!app) return c.json({ error: "App not found" }, 404);

		const sub = await subscriptionQueries.findByPublicId(db, subId);
		if (!sub || sub.app_id !== app.id) return c.json({ error: "Subscription not found" }, 404);

		const user = await userQueries.findByInternalId_(db, sub.user_id);
		const license = sub.license_id ? await licenseQueries.findByInternalId_(db, sub.license_id) : null;
		const plan = license ? await planQueries.findByInternalId_(db, license.plan_id) : null;
		const price = sub.price_id ? await priceQueries.findByInternalId_(db, sub.price_id) : null;

		return c.json(formatSubscription(sub, { user, plan, price }));
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get subscription error");
		return c.json({ error: "Failed to get subscription" }, 500);
	}
});

// ---------------------------------------------------------------------------
// PATCH /:subId — cancel at once, or undo a cancellation that has not taken effect yet
// ---------------------------------------------------------------------------

const AdminUpdateSubSchema = z.object({
	action: z.enum(["cancel", "resume"]),
	note: z.string().max(500).optional(),
});

subscriptionsRouter.patch("/:subId", async (c: Context) => {
	try {
		const appId = requiredParam(c, "appId");
		const subId = requiredParam(c, "subId");
		const { action, note } = AdminUpdateSubSchema.parse(await c.req.json());

		const admin = c.get("auth")?.user;
		if (!admin) return c.json({ error: "Unauthorized" }, 401);

		const db = getDb();
		const app = await appQueries.findByPublicId(db, appId);
		if (!app) return c.json({ error: "App not found" }, 404);

		const sub = await subscriptionQueries.findByPublicId(db, subId);
		if (!sub || sub.app_id !== app.id) return c.json({ error: "Subscription not found" }, 404);
		const user = await userQueries.findByInternalId_(db, sub.user_id);
		if (!user) return c.json({ error: "User not found" }, 404);

		const params = { app, user, sub, actor: "admin" as const, adminId: admin.id };
		const result =
			action === "cancel"
				? await cancelSubscription(db, { ...params, reason: note })
				: await resumeSubscription(db, params);
		return result.ok ? c.json(result.body) : c.json({ error: result.error }, result.status);
	} catch (error) {
		if (error instanceof z.ZodError) return c.json({ error: "Invalid request", details: error.issues }, 400);
		log.error({ err: serializeError(error as Error) }, "Admin subscription update error");
		return c.json({ error: "Failed to update subscription" }, 500);
	}
});
