/**
 * The log of incoming payment events, which is also what their jobs run from. A job carries only the
 * log's id, so an event can be run again at any time without the provider's signature: that was
 * checked when the event came in.
 */

import { id } from "@nube-auth/shared";
import { enqueueNow } from "#runtime/jobs.ts";
import { and, type Database, eq, getDb, inArray, isNull, lt, ne, or, sql, webhook_logs } from "../../db/index.ts";

type WebhookLog = typeof webhook_logs.$inferSelect;
type Status = "not_started" | "picked" | "processing" | "completed" | "failed" | "signature_failed" | "skipped";

export interface IncomingWebhook {
	provider: string;
	/** Internal id of the payment account that sent it. */
	providerConfigId: number;
	eventType: string;
	body: unknown;
	headers: Record<string, string>;
	signature: string;
	ipAddress: string;
}

/**
 * The value kept in webhook_logs.event_id. (provider, event_id) is unique, and event IDs are only
 * unique within one payment account, so it starts with that account's config ID.
 */
export function scopedEventId(eventId: string, providerConfigPublicId: string): string {
	return `${providerConfigPublicId}:${eventId}`;
}

/** The provider's own event ID, without the config it was scoped to. */
export function providerEventId(stored: string | null): string | null {
	return stored?.replace(/^CFG[^:]*:/, "") ?? null;
}

/** Whether the event's signature was good. Only then may it ever be processed. */
export const isVerified = (log: Pick<WebhookLog, "metadata">): boolean =>
	(log.metadata as { stage?: string } | null)?.stage === "verified";

const KEEP_CONTENT_MS = 90 * 24 * 60 * 60_000;
const CLEARED = "Content cleared after 90 days";

export const isCleared = (log: { metadata: unknown }): boolean =>
	(log.metadata as { stage?: string } | null)?.stage === "cleared";

/**
 * Takes the content out of events older than 90 days, which holds customers' details. The line itself
 * stays. Its stage is no longer "verified", so an event without content never runs again.
 */
export async function clearOldWebhookContent(now = new Date()): Promise<number> {
	const cleared = await getDb()
		.update(webhook_logs)
		.set({
			request_body: {},
			request_headers: null,
			signature: null,
			metadata: { stage: "cleared" },
			notes: CLEARED,
		})
		.where(
			and(
				lt(webhook_logs.received_at, new Date(now.getTime() - KEEP_CONTENT_MS)),
				or(isNull(webhook_logs.notes), ne(webhook_logs.notes, CLEARED)),
			),
		)
		.returning({ id: webhook_logs.id });
	return cleared.length;
}

const columns = (webhook: IncomingWebhook) => ({
	provider: webhook.provider,
	provider_config_id: webhook.providerConfigId,
	event_type: webhook.eventType,
	request_body: webhook.body,
	request_headers: webhook.headers,
	signature: webhook.signature,
	ip_address: webhook.ipAddress,
});

const again = (notes: string) => ({
	status: "not_started",
	retry_count: sql`${webhook_logs.retry_count} + 1`,
	last_retry_at: new Date(),
	processing_started_at: null,
	processing_completed_at: null,
	processing_duration_ms: null,
	error_message: null,
	error_stack: null,
	notes,
	updated_at: new Date(),
});

const queueEntry = { id: webhook_logs.id, retry_count: webhook_logs.retry_count };

/** One job per round of tries: a second call for the same round is ignored. */
async function queue(log: { id: number; retry_count: number }): Promise<void> {
	await enqueueNow({
		type: "billing.webhook",
		payload: { webhookLogId: log.id },
		maxAttempts: 3,
		idempotencyKey: `webhook-log:${log.id}:${log.retry_count}`,
	});
}

/** Saves an event whose signature is good, and queues it. An event already handled is left alone. */
export async function receiveWebhook(webhook: IncomingWebhook, eventId: string): Promise<void> {
	const db = getDb();
	const values = { ...columns(webhook), metadata: { stage: "verified" } };
	const sameEvent = and(eq(webhook_logs.provider, webhook.provider), eq(webhook_logs.event_id, eventId));

	const [added] = await db
		.insert(webhook_logs)
		.values({ public_id: id.webhookLog(), event_id: eventId, ...values })
		.onConflictDoNothing({ target: [webhook_logs.provider, webhook_logs.event_id] })
		.returning(queueEntry);
	if (added) return queue(added);

	// The provider sent it again. That is how a payment whose processing failed gets repaired.
	const [retried] = await db
		.update(webhook_logs)
		.set({ ...values, ...again("Sent again by the provider") })
		.where(and(sameEvent, inArray(webhook_logs.status, ["failed", "signature_failed"])))
		.returning(queueEntry);
	if (retried) return queue(retried);

	// Saved earlier, but perhaps never queued.
	const [waiting] = await db
		.select(queueEntry)
		.from(webhook_logs)
		.where(and(sameEvent, eq(webhook_logs.status, "not_started")));
	if (waiting) await queue(waiting);
}

/** Notes an event that did not pass the signature check, so a wrong signing secret can be noticed. */
export async function logRejectedWebhook(webhook: Omit<IncomingWebhook, "body">): Promise<void> {
	await getDb()
		.insert(webhook_logs)
		.values({
			public_id: id.webhookLog(),
			// Anyone can send one of these, so neither its content nor its event ID is kept.
			...columns({ ...webhook, body: {} }),
			status: "signature_failed",
			error_message: "The signature does not match this account's webhook signing secret",
		});
}

/** Runs a saved event again. False when it is not in one of these states, or was never verified. */
export async function requeueWebhook(
	db: Database,
	log: Pick<WebhookLog, "id" | "metadata">,
	from: Status[],
	notes: string,
): Promise<boolean> {
	if (!isVerified(log)) return false;
	const [claimed] = await db
		.update(webhook_logs)
		.set(again(notes))
		.where(and(eq(webhook_logs.id, log.id), inArray(webhook_logs.status, from)))
		.returning(queueEntry);
	if (claimed) await queue(claimed);
	return claimed !== undefined;
}
