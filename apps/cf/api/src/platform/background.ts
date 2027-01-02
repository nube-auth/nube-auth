// Background work for code ported from core: replaces the BullMQ queues with the jobs table.

import { env, waitUntil } from "cloudflare:workers";
import { getDb } from "../db/index.ts";
import { handlers } from "../handlers.ts";
import { enqueue, type NewJob, runNow } from "../jobs.ts";

/**
 * Queues a job and tries it once as soon as the response is sent. If that attempt fails, or the
 * Worker stops first, the per-minute cron retries it. Returns the job id, or undefined when a
 * job with the same idempotency key was already queued.
 */
export async function enqueueNow(job: NewJob): Promise<number | undefined> {
	const db = getDb();
	const [row] = await enqueue(db, job);
	if (row) waitUntil(runNow(env, db, handlers, row.id));
	return row?.id;
}

export interface EnqueueEmailOptions {
	to: string;
	templateSlug: string;
	subject?: string;
	variables?: Record<string, unknown>;
}

/** Same call as @nube-auth/queue's enqueueEmail: 5 attempts, as the BullMQ job had. */
export async function enqueueEmail(options: EnqueueEmailOptions): Promise<void> {
	await enqueueNow({
		type: "email.send",
		payload: {
			to: options.to,
			templateSlug: options.templateSlug,
			...(options.subject ? { subject: options.subject } : {}),
			variables: options.variables ?? {},
		},
		maxAttempts: 5,
	});
}

/**
 * Replaces @nube-auth/billing's enqueuePlanSync: creates a plan's prices at the payment providers.
 * Retries back off to an hour apart, so ten attempts cover about four and a half hours.
 */
export async function enqueuePlanSync(data: {
	planId: string;
	reconcileStatus?: boolean;
	statusPriceId?: string;
}): Promise<void> {
	await enqueueNow({ type: "plan.sync", payload: data, maxAttempts: 10 });
}

/** The payload of a "billing.webhook" job: a provider webhook kept as received, verified when run. */
export interface ProcessWebhookJobData {
	provider: string;
	rawBody: string;
	signature: string;
	ipAddress: string;
	webhookLogId?: number;
	/** public_id of the payment_provider_config named in the webhook URL (CFG0...). */
	providerConfigPublicId?: string;
}

/**
 * Replaces @nube-auth/billing's enqueueWebhookProcessing. A webhook log gets one job; the rescue
 * cron passes its own key. Fresh signed Dodo deliveries can revive dead ingress jobs.
 */
export async function enqueueWebhookProcessing(
	provider: string,
	rawBody: string,
	signature: string,
	ipAddress: string,
	webhookLogId?: number,
	providerConfigPublicId?: string,
	options?: { idempotencyKey?: string; fromProvider?: boolean },
): Promise<void> {
	const payload: ProcessWebhookJobData = {
		provider,
		rawBody,
		signature,
		ipAddress,
		...(webhookLogId != null ? { webhookLogId } : {}),
		...(providerConfigPublicId ? { providerConfigPublicId } : {}),
	};
	const key = options?.idempotencyKey ?? (webhookLogId != null ? `webhook-log:${webhookLogId}` : undefined);
	await enqueueNow({
		type: "billing.webhook",
		payload: payload as unknown as Record<string, unknown>,
		maxAttempts: 3,
		...(key ? { idempotencyKey: key } : {}),
		...(options?.fromProvider && provider === "dodo" && webhookLogId != null
			? { webhookRedelivery: { logId: webhookLogId, signature } }
			: {}),
	});
}
