import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { appQueries, getDb, subscriptionQueries } from "../../../../db/index.ts";
import { createLogger } from "../../../../platform/logger.ts";
import { requireMatchingSession } from "../../../middleware/forwarded-session.js";
import {
	canCancel,
	cancelSubscription,
	canResume,
	describeSubscription,
	pickSubscription,
	resumeSubscription,
} from "../../../utils/subscription-actions.js";

const log = createLogger("subscription-routes");
const router = new Hono();

// ---------------------------------------------------------------------------
// GET / — The current user's subscriptions for an app
// `subscription` is the active one (kept for existing callers); `subscriptions` lists
// every subscription, which matters for apps that allow multiple licenses.
// ---------------------------------------------------------------------------

router.get("/", async (c: Context) => {
	try {
		const user = await requireMatchingSession(c);
		if (!user) return c.json({ error: "Unauthorized" }, 401);

		const appId = c.req.query("appId");
		if (!appId) return c.json({ error: "Missing appId query parameter" }, 400);

		const db = getDb();

		const app = await appQueries.findByPublicId(db, appId);
		if (!app) return c.json({ error: "App not found" }, 404);

		const active = await subscriptionQueries.findActiveByUserAndApp(db, user.id, app.id);
		const all = await subscriptionQueries.findAllByUserAndApp(db, user.id, app.id);

		return c.json({
			subscription: active ? await describeSubscription(db, active) : null,
			subscriptions: await Promise.all(all.map((sub) => describeSubscription(db, sub))),
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get subscription error");
		return c.json({ error: "Failed to get subscription" }, 500);
	}
});

// ---------------------------------------------------------------------------
// POST /cancel — Cancel at the payment provider, at the end of the paid period
// (a trial ends at once)
// ---------------------------------------------------------------------------

const CancelSchema = z.object({
	appId: z.string().min(1),
	subscriptionId: z.string().min(1).optional(),
	reason: z.string().max(500).optional(),
});

router.post("/cancel", async (c: Context) => {
	try {
		const user = await requireMatchingSession(c);
		if (!user) return c.json({ error: "Unauthorized" }, 401);

		const validated = CancelSchema.parse(await c.req.json());
		const db = getDb();

		const app = await appQueries.findByPublicId(db, validated.appId);
		if (!app) return c.json({ error: "App not found" }, 404);

		const picked = await pickSubscription(db, app, user, validated.subscriptionId, canCancel);
		if ("error" in picked) return c.json({ error: picked.error }, picked.status);

		const result = await cancelSubscription(db, {
			app,
			user,
			sub: picked.sub,
			...(validated.reason ? { reason: validated.reason } : {}),
			actor: "user",
		});
		return result.ok ? c.json(result.body) : c.json({ error: result.error }, result.status);
	} catch (error) {
		if (error instanceof z.ZodError) return c.json({ error: "Invalid request", details: error.issues }, 400);
		log.error({ err: serializeError(error as Error) }, "Cancel subscription error");
		return c.json({ error: "Failed to cancel subscription" }, 500);
	}
});

// ---------------------------------------------------------------------------
// POST /resume — Undo a cancellation before the paid period ends
// ---------------------------------------------------------------------------

const ResumeSchema = z.object({
	appId: z.string().min(1),
	subscriptionId: z.string().min(1).optional(),
});

router.post("/resume", async (c: Context) => {
	try {
		const user = await requireMatchingSession(c);
		if (!user) return c.json({ error: "Unauthorized" }, 401);

		const validated = ResumeSchema.parse(await c.req.json());
		const db = getDb();

		const app = await appQueries.findByPublicId(db, validated.appId);
		if (!app) return c.json({ error: "App not found" }, 404);

		const picked = await pickSubscription(db, app, user, validated.subscriptionId, canResume);
		if ("error" in picked) return c.json({ error: picked.error }, picked.status);

		const result = await resumeSubscription(db, { app, user, sub: picked.sub, actor: "user" });
		return result.ok ? c.json(result.body) : c.json({ error: result.error }, result.status);
	} catch (error) {
		if (error instanceof z.ZodError) return c.json({ error: "Invalid request", details: error.issues }, 400);
		log.error({ err: serializeError(error as Error) }, "Resume subscription error");
		return c.json({ error: "Failed to resume subscription" }, 500);
	}
});

export const subscriptionRoutes = router;
