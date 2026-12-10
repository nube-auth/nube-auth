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
 * Replaces @nube-auth/billing's enqueuePlanSync: asks for a plan's prices to be created at the
 * payment providers. The "plan.sync" handler arrives with the billing port.
 */
export async function enqueuePlanSync(data: { planId: string }): Promise<void> {
	await enqueueNow({ type: "plan.sync", payload: data, maxAttempts: 5 });
}
