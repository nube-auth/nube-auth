// What a background job is, on both runtimes. Cloudflare keeps jobs in a D1 table that a cron
// drains (runtime/cloudflare/jobs.ts); Node keeps them in Redis with BullMQ (runtime/node/jobs.ts).

/** A job as its handler sees it. */
export interface Job {
	payload: Record<string, unknown>;
	/** Which attempt this is, from 1. */
	attempts: number;
}

/** A handler may return a replacement payload to keep after success (e.g. to drop codes and links). */
export type JobHandler = (job: Job) => Promise<Record<string, unknown> | undefined>;
export type JobHandlers = Record<string, JobHandler>;

export interface NewJob {
	type: string;
	payload: Record<string, unknown>;
	/** Epoch milliseconds. Defaults to now. */
	runAt?: number;
	maxAttempts?: number;
	/** A second enqueue with the same key is ignored. */
	idempotencyKey?: string;
	/** A provider redelivery can revive a dead webhook with newly signed data. */
	webhookRedelivery?: { logId: number; signature: string };
}

export const DEFAULT_MAX_ATTEMPTS = 8;

/** Finished jobs are kept a week and failed ones a month, long enough to look into a problem. */
export const KEEP_DONE_MS = 7 * 24 * 60 * 60_000;
export const KEEP_DEAD_MS = 30 * 24 * 60 * 60_000;

/**
 * What to keep of a job that will not be tried again, if not all of it. Nothing will send this email
 * any more, so don't keep the code or link it carried.
 */
export function payloadWhenDead(type: string, payload: Record<string, unknown>): Record<string, unknown> | undefined {
	return type === "email.send" ? { to: payload["to"], templateSlug: payload["templateSlug"] } : undefined;
}

/** Wait before the next attempt: 30 seconds, doubling up to an hour. */
export function backoffMs(attempts: number): number {
	return Math.min(30_000 * 2 ** Math.max(attempts - 1, 0), 60 * 60_000);
}
