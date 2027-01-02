// The background work the API queues. How a job is stored and run is up to the runtime.

import { enqueueNow } from "#runtime/jobs.ts";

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
