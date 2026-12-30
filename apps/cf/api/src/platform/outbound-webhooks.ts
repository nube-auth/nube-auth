// Outbound webhooks to app owners: @nube-auth/billing's fireWebhookEvent and the workers
// service's dispatcher, on the jobs table instead of BullMQ.
//
// One change from the dispatcher: it delivered to every endpoint in one job, so when one
// endpoint failed, the retry posted the event again to the endpoints that had accepted it. Here
// "webhook.outbound" only fans out, one "webhook.deliver" job per endpoint, and each endpoint
// is retried on its own.

import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { id } from "@nube-auth/shared";
import { assertSafeOutboundUrl } from "@nube-auth/shared/outbound-url";
import {
	appQueries,
	appWebhookQueries,
	type Database,
	getDb,
	openSecret,
	outboundWebhookLogQueries,
} from "../db/index.ts";
import type { JobRow } from "../jobs.ts";
import { enqueueNow } from "./background.ts";
import { createLogger } from "./logger.ts";

const log = createLogger("outbound-webhooks");

/** Kept from the dispatcher. */
const MAX_RESPONSE_BODY_BYTES = 1024;
const REQUEST_TIMEOUT_MS = 10_000;
const DELIVERY_ATTEMPTS = 5;

/** Network access, replaceable in tests. */
export const outboundDeps = {
	lookup,
	fetch: (input: string, init: RequestInit) => fetch(input, init),
};

interface OutboundEvent {
	appId: number;
	event: string;
	payload: Record<string, unknown>;
}

/** Same signature and envelope as @nube-auth/billing's fireWebhookEvent. */
export async function fireWebhookEvent(
	db: Database,
	appId: number,
	event: string,
	data: Record<string, unknown>,
): Promise<void> {
	const app = await appQueries.findByInternalId_(db, appId);
	if (!app) return;
	const payload = {
		id: id.outboundWebhookLog(),
		event,
		appId: app.public_id,
		timestamp: new Date().toISOString(),
		data,
	};
	try {
		await enqueueNow({ type: "webhook.outbound", payload: { appId, event, payload } });
	} catch (error) {
		// As before, a failure to queue never fails the request that caused the event.
		log.error({ err: error, event, appId }, "Failed to enqueue outbound webhook event");
	}
}

/** The first `limit` bytes of a response. The endpoint decides how much it sends, so stop there. */
async function readStart(response: Response, limit: number): Promise<string> {
	if (!response.body) return "";
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let text = "";
	let left = limit;
	while (left > 0) {
		const { done, value } = await reader.read();
		if (done) break;
		text += decoder.decode(value.subarray(0, left), { stream: true });
		left -= value.byteLength;
	}
	await reader.cancel().catch(() => undefined);
	return text;
}

/** Job "webhook.outbound": one delivery job per active endpoint subscribed to the event. */
export async function fanOutWebhookEvent(_env: Env, job: JobRow): Promise<undefined> {
	const { appId, event, payload } = job.payload as unknown as OutboundEvent;
	const webhooks = await appWebhookQueries.findActiveByAppId(getDb(), appId);
	for (const webhook of webhooks) {
		const events = webhook.events as string[];
		if (!events.includes("*") && !events.includes(event)) continue;
		await enqueueNow({
			type: "webhook.deliver",
			payload: { webhookId: webhook.id, appId, event, payload },
			maxAttempts: DELIVERY_ATTEMPTS,
			// A retried fan-out does not queue a second delivery to the same endpoint.
			idempotencyKey: `webhook:${String(payload["id"])}:${webhook.id}`,
		});
	}
	return undefined;
}

/** Job "webhook.deliver": sign, POST, log the attempt. Throws to retry on failure. */
export async function deliverWebhook(_env: Env, job: JobRow): Promise<undefined> {
	const { webhookId, appId, event, payload } = job.payload as unknown as OutboundEvent & { webhookId: number };
	const db = getDb();
	const webhook = await appWebhookQueries.findByInternalId_(db, webhookId);
	// Deactivated or deleted since the event: nothing to deliver.
	if (!webhook?.is_active) return undefined;

	const body = JSON.stringify(payload);
	const started = Date.now();
	let status: "success" | "failed" = "failed";
	let responseStatus: number | undefined;
	let responseBody: string | undefined;
	let errorMessage: string | undefined;
	try {
		// The name could resolve differently for the fetch below. Cloudflare refuses private addresses
		// on that request too, and global_fetch_strictly_public covers this zone's own hostnames.
		const url = await assertSafeOutboundUrl(webhook.url, { lookup: outboundDeps.lookup });
		const signature = createHmac("sha256", openSecret(webhook.secret_enc)).update(body).digest("hex");
		const response = await outboundDeps.fetch(url.toString(), {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-Nube-Signature": `sha256=${signature}`,
				"X-Nube-Event": event,
				"X-Nube-Delivery": crypto.randomUUID(),
			},
			body,
			// A redirect could lead anywhere, including to an address the check above refused.
			redirect: "manual",
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
		responseStatus = response.status;
		responseBody = await readStart(response, MAX_RESPONSE_BODY_BYTES);
		if (response.status >= 200 && response.status < 300) status = "success";
		else errorMessage = `Non-2xx response: ${response.status}`;
	} catch (error) {
		const err = error as Error;
		errorMessage =
			err.name === "TimeoutError" || err.name === "AbortError"
				? `Request timed out after ${REQUEST_TIMEOUT_MS}ms`
				: err.message.slice(0, 500);
	}

	await outboundWebhookLogQueries.create(db, {
		public_id: id.outboundWebhookLog(),
		webhook_id: webhook.id,
		app_id: appId,
		event,
		payload,
		...(responseStatus === undefined ? {} : { response_status: responseStatus }),
		...(responseBody === undefined ? {} : { response_body: responseBody }),
		status,
		attempt: job.attempts,
		duration_ms: Date.now() - started,
		...(errorMessage === undefined ? {} : { error_message: errorMessage }),
	});

	if (status === "failed") {
		log.warn({ webhookId: webhook.public_id, event, responseStatus, errorMessage }, "Outbound webhook failed");
		throw new Error(errorMessage ?? "Outbound webhook failed");
	}
	return undefined;
}

/**
 * Sends a logged event again to one endpoint (the admin "resend" action). Uses a fresh
 * idempotency key, so it is not taken for the delivery already made.
 */
export async function resendWebhookEvent(
	webhookId: number,
	appId: number,
	event: string,
	payload: Record<string, unknown>,
) {
	await enqueueNow({
		type: "webhook.deliver",
		payload: { webhookId, appId, event, payload },
		maxAttempts: DELIVERY_ATTEMPTS,
		idempotencyKey: `resend:${crypto.randomUUID()}`,
	});
}
