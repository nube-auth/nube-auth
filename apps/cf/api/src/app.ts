import { id } from "@nube-auth/shared";
import { Hono } from "hono";
import { createDb } from "./db/client.ts";
import { webhook_logs } from "./db/schema.ts";
import { handlers } from "./handlers.ts";
import { enqueue, runNow } from "./jobs.ts";
import { verifyStripeEvent } from "./stripe.ts";

export const app = new Hono<{ Bindings: Env }>();

app.get("/health", async (c) => {
	const row = await c.env.DB.prepare("select 1 as ok").first<{ ok: number }>();
	return c.json({ ok: row?.ok === 1 });
});

app.post("/v1/webhooks/stripe", async (c) => {
	const signature = c.req.header("stripe-signature");
	if (!signature) return c.json({ error: "Missing signature" }, 400);
	const event = await verifyStripeEvent(c.env, await c.req.text(), signature);
	if (!event) return c.json({ error: "Invalid signature" }, 400);

	const db = createDb(c.env.DB);
	// The logged event and its processing job are written together; a redelivered event changes nothing.
	const [stored, queued] = await db.batch([
		db
			.insert(webhook_logs)
			.values({
				public_id: id.webhookLog(),
				provider: "stripe",
				event_type: event.type,
				event_id: event.id,
				request_body: event,
				signature,
				ip_address: c.req.header("cf-connecting-ip") ?? null,
			})
			.onConflictDoNothing()
			.returning({ id: webhook_logs.id }),
		enqueue(db, {
			type: "stripe.event",
			payload: { eventId: event.id, type: event.type },
			idempotencyKey: `stripe:${event.id}`,
		}),
	]);

	const jobId = queued[0]?.id;
	if (jobId !== undefined) c.executionCtx.waitUntil(runNow(c.env, db, handlers, jobId));
	return c.json({ received: true, duplicate: stored.length === 0 });
});
