// /v1/app/:appId/... — what an app's own backend can do, with the app's client secret.

import { createId, idPatterns, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import {
	and,
	appQueries,
	appUserQueries,
	getDb,
	inIds,
	isNull,
	licenseHistoryQueries,
	licenseQueries,
	planQueries,
	plans,
	priceQueries,
	subscriptionQueries,
	userQueries,
	users,
} from "../db/index.ts";
import { appSecretMiddleware } from "../middleware/app-credentials.ts";
import { createLogger } from "../platform/logger.ts";
import { fireWebhookEvent } from "../platform/outbound-webhooks.ts";
import { appProfiles } from "../utils/app-profile.ts";
import { licenseStatus } from "../utils/license.ts";
import { requiredParam } from "../utils/route-param.ts";
import {
	canCancel,
	cancelSubscription,
	canResume,
	describeSubscription,
	pickSubscription,
	resumeSubscription,
} from "../utils/subscription-actions.ts";

const log = createLogger("app-routes");
export const appRoutes = new Hono();

appRoutes.use("/:appId/*", appSecretMiddleware);

async function loadApp(publicId: string) {
	return appQueries.findByPublicId(getDb(), publicId);
}

appRoutes.get("/:appId/plans", async (c: Context) => {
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

appRoutes.get("/:appId/plans/:planId/prices", async (c: Context) => {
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

appRoutes.get("/:appId/users", async (c: Context) => {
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
		uniqueUserIds.length ? db.select().from(users).where(inIds(users.id, uniqueUserIds)) : [],
		uniquePlanIds.length
			? db
					.select()
					.from(plans)
					.where(and(inIds(plans.id, uniquePlanIds), isNull(plans.deleted_at)))
			: [],
	]);
	const userMap = new Map(userRows.map((user) => [user.id, user]));
	const profileOf = await appProfiles(db, app.id, userRows);
	const planMap = new Map(planRows.map((plan) => [plan.id, plan]));
	const listed = paginated.map((license) => {
		const user = userMap.get(license.user_id);
		const plan = planMap.get(license.plan_id);
		return {
			userId: user?.public_id ?? null,
			email: user?.primary_email ?? null,
			name: user ? profileOf(user).name : null,
			emailVerified: user?.primary_email_verified ?? false,
			createdAt: user ? new Date(user.created_at).toISOString() : null,
			license: {
				licenseId: license.public_id,
				status: licenseStatus(license),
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
		status: licenseStatus(license),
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
appRoutes.get("/:appId/users/:userId/license", async (c: Context) => {
	const loaded = await loadAppAndUser(c);
	if ("error" in loaded) return loaded.error;
	const { db, app, user } = loaded;
	const license = await licenseQueries.findByUserAndApp(db, user.id, app.id);
	if (!license) return c.json({ error: "No license found for this user" }, 404);
	return c.json(await describeLicense(db, license));
});

/** Every license the user holds in this app. */
appRoutes.get("/:appId/users/:userId/licenses", async (c: Context) => {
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
appRoutes.post("/:appId/users/:userId/licenses", async (c: Context) => {
	try {
		const loaded = await loadAppAndUser(c);
		if ("error" in loaded) return loaded.error;
		const { db, app, user } = loaded;
		if (!app.multiple_licenses) {
			return c.json({ error: "Granting licenses needs an app that allows multiple licenses" }, 400);
		}

		const body = GrantSchema.parse(await c.req.json().catch(() => ({})));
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
appRoutes.get("/:appId/users/:userId/subscriptions", async (c: Context) => {
	const loaded = await loadAppAndUser(c);
	if ("error" in loaded) return loaded.error;
	const { db, app, user } = loaded;
	const all = await subscriptionQueries.findAllByUserAndApp(db, user.id, app.id);
	return c.json({ subscriptions: await Promise.all(all.map((sub) => describeSubscription(db, sub))) });
});

/** Cancel one subscription at the payment provider, at the end of the paid period. */
appRoutes.post("/:appId/users/:userId/subscriptions/:subscriptionId/cancel", async (c: Context) => {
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
appRoutes.post("/:appId/users/:userId/subscriptions/:subscriptionId/resume", async (c: Context) => {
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

appRoutes.get("/:appId/users/:userId", async (c: Context) => {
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
	const profileOf = await appProfiles(db, app.id, [user]);
	return c.json({
		userId: user.public_id,
		email: user.primary_email,
		...profileOf(user),
		emailVerified: user.primary_email_verified ?? false,
		createdAt: new Date(user.created_at).toISOString(),
	});
});
