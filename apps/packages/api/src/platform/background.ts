// The background work the API queues. How a job is stored and run is up to the runtime.

import { enqueueNow } from "#runtime/jobs.ts";

export interface EnqueueEmailOptions {
	to: string;
	templateSlug: string;
	/** The app this email is sent for: its name goes in the sender. */
	sentFor?: string;
	subject?: string;
	variables?: Record<string, unknown>;
	/** A second email with the same key is not sent. */
	idempotencyKey?: string;
}

/** Same call as @nube-auth/queue's enqueueEmail: 5 attempts, as the BullMQ job had. */
export async function enqueueEmail(options: EnqueueEmailOptions): Promise<void> {
	await enqueueNow({
		type: "email.send",
		payload: {
			to: options.to,
			templateSlug: options.templateSlug,
			...(options.sentFor ? { sentFor: options.sentFor } : {}),
			...(options.subject ? { subject: options.subject } : {}),
			variables: options.variables ?? {},
		},
		maxAttempts: 5,
		...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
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
