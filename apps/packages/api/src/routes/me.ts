import { idPatterns, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import {
	appQueries,
	getDb,
	licenseQueries,
	planQueries,
	priceQueries,
	sessionQueries,
	subscriptionQueries,
	userQueries,
} from "../db/index.ts";
import { type AuthContext, getAuth } from "../middleware/auth.ts";
import { sessionStore } from "../platform/app-sessions.ts";
import { createLogger } from "../platform/logger.ts";
import { isLicenseLive } from "../utils/license.ts";
import {
	canCancel,
	cancelSubscription,
	canResume,
	pickSubscription,
	resumeSubscription,
} from "../utils/subscription-actions.ts";

const log = createLogger("me-routes");

export const meRoutes = new Hono();

/** GET /v1/me */
meRoutes.get("/", (c: Context) => {
	const { user, entitlements } = getAuth(c);
	return c.json({
		id: user.public_id,
		email: user.primary_email,
		name: user.name,
		createdAt: user.created_at.toISOString(),
		entitlements,
	});
});

/** PATCH /v1/me — name and picture */
meRoutes.patch("/", async (c: Context) => {
	try {
		const { user } = getAuth(c);
		const { name, picture } = (await c.req.json()) as { name?: string; picture?: string };
		const [updated] = await userQueries.update(getDb(), user.id, {
			...(name !== undefined ? { name } : {}),
			...(picture !== undefined ? { avatar_url: picture } : {}),
		});
		if (!updated) return c.json({ error: "User not found" }, 404);

		return c.json({
			id: updated.public_id,
			email: updated.primary_email,
			name: updated.name,
			createdAt: updated.created_at.toISOString(),
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Update profile error");
		return c.json({ error: "Failed to update profile" }, 500);
	}
});

/** DELETE /v1/me/sessions — sign out everywhere */
meRoutes.delete("/sessions", async (c: Context) => {
	try {
		const { user } = getAuth(c);
		const db = getDb();
		const active = await sessionQueries.findActiveByUserId(db, user.id);
		for (const session of active) await sessionQueries.revoke(db, session.id);
		await sessionStore.revokeUserSessions(user.public_id);

		return c.json({ message: "All sessions revoked", revoked: active.length });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Logout error");
		return c.json({ error: "Failed to logout" }, 500);
	}
});

/** GET /v1/me/sessions — the current one first, then the most recently used */
meRoutes.get("/sessions", async (c: Context) => {
	try {
		const { user, coreSessionId: current } = getAuth(c);
		const rows = await sessionQueries.findActiveByUserId(getDb(), user.id);
		rows.sort(
			(a, b) =>
				Number(b.public_id === current) - Number(a.public_id === current) ||
				b.last_seen_at.getTime() - a.last_seen_at.getTime(),
		);
		return c.json({
			sessions: rows.map((session) => ({
				id: session.public_id,
				createdAt: session.created_at.toISOString(),
				lastSeenAt: session.last_seen_at.toISOString(),
				expiresAt: session.expires_at.toISOString(),
				isCurrent: session.public_id === current,
				ipAddress: session.ip_address || null,
				userAgent: session.user_agent || null,
				country: session.country || null,
			})),
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get sessions error");
		return c.json({ error: "Failed to get sessions" }, 500);
	}
});

/** DELETE /v1/me/sessions/:sessionId — sign out one device */
meRoutes.delete("/sessions/:sessionId", async (c: Context) => {
	try {
		const { user, coreSessionId } = getAuth(c);
		const sessionId = c.req.param("sessionId");
		if (!sessionId || !idPatterns.session.test(sessionId)) return c.json({ error: "Invalid session id" }, 400);

		const db = getDb();
		const session = await sessionQueries.findByPublicId(db, sessionId);
		if (!session || session.user_id !== user.id) return c.json({ error: "Session not found" }, 404);
		await sessionQueries.revoke(db, session.id);
		await sessionStore.revokeUserSessions(user.public_id, session.public_id);

		return c.json({ message: "Session revoked", currentSessionRevoked: session.public_id === coreSessionId });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Revoke session error");
		return c.json({ error: "Failed to revoke session" }, 500);
	}
});

/**
 * GET /v1/me/subscription
 *
 * Whether the user has a plan in the app the session token is for. Native and CLI clients check this
 * after sign-in.
 */
meRoutes.get("/subscription", async (c: Context) => {
	try {
		const { user, appId } = getAuth(c);
		const db = getDb();
		const app = await appQueries.findByPublicId(db, appId);
		const empty = { hasActivePlan: false, planSlug: null, status: null, billingInterval: null, periodEnd: null };
		if (!app) return c.json(empty);

		// A subscription counts while the license it pays for does: an unpaid one runs out.
		const subscription = await subscriptionQueries.findActiveByUserAndApp(db, user.id, app.id);
		const paidFor = subscription && (await licenseQueries.findByInternalId_(db, subscription.license_id));
		if (!subscription || !paidFor || !isLicenseLive(paidFor)) {
			const license = await licenseQueries.findByUserAndApp(db, user.id, app.id);
			if (!license || !isLicenseLive(license)) return c.json(empty);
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
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Subscription check error");
		return c.json({ error: "Failed to fetch subscription" }, 500);
	}
});

const CancelSchema = z.object({ reason: z.string().max(500).optional() });

/** The user's own subscription in the app the session is for. */
async function ownSubscription(auth: AuthContext, fits: Parameters<typeof pickSubscription>[4]) {
	const db = getDb();
	const app = await appQueries.findByPublicId(db, auth.appId);
	if (!app) return { status: 404 as const, error: "App not found" };
	const picked = await pickSubscription(db, app, auth.user, undefined, fits);
	return "error" in picked ? picked : { app, sub: picked.sub };
}

/** POST /v1/me/subscription/cancel — at the end of the paid period; a trial ends at once */
meRoutes.post("/subscription/cancel", async (c: Context) => {
	try {
		const auth = getAuth(c);
		const body = await c.req.json<{ reason?: unknown } | null>().catch(() => null);
		const parsed = CancelSchema.safeParse(typeof body?.reason === "string" ? { reason: body.reason } : {});
		if (!parsed.success) return c.json({ error: "Invalid request", details: parsed.error.issues }, 400);

		const own = await ownSubscription(auth, canCancel);
		if ("error" in own) return c.json({ error: own.error }, own.status);
		const result = await cancelSubscription(getDb(), {
			...own,
			user: auth.user,
			...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
			actor: "user",
		});
		return result.ok ? c.json(result.body) : c.json({ error: result.error }, result.status);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Subscription cancel error");
		return c.json({ error: "Failed to cancel subscription" }, 500);
	}
});

/** POST /v1/me/subscription/resume — undo a cancellation before the paid period ends */
meRoutes.post("/subscription/resume", async (c: Context) => {
	try {
		const auth = getAuth(c);
		const own = await ownSubscription(auth, canResume);
		if ("error" in own) return c.json({ error: own.error }, own.status);
		const result = await resumeSubscription(getDb(), { ...own, user: auth.user, actor: "user" });
		return result.ok ? c.json(result.body) : c.json({ error: result.error }, result.status);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Subscription resume error");
		return c.json({ error: "Failed to resume subscription" }, 500);
	}
});
