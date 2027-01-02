// What the shared tests need from the runtime they run on. ./node.ts exports the same names.

import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { asc, eq } from "drizzle-orm";
import { app } from "../../src/app.ts";
import { handlers } from "../../src/handlers.ts";
import type { NewJob } from "../../src/platform/jobs.ts";
import { createDb } from "../../src/runtime/cloudflare/db.ts";
import { enqueue, processDue, runNow } from "../../src/runtime/cloudflare/jobs.ts";
import { jobs, rate_limits } from "../../src/runtime/cloudflare/schema.ts";
import type { QueuedJob } from "./types.ts";

export const db = () => createDb(env.DB);

/** Answers a request, and finishes the background work it started. */
export async function run(request: Request): Promise<Response> {
	const ctx = createExecutionContext();
	const response = await app.fetch(request, env, ctx);
	await waitOnExecutionContext(ctx);
	return response;
}

/** Jobs of one type, oldest first. With `key`, only the one queued under it. */
export async function queued(type: string, key?: string): Promise<QueuedJob[]> {
	const rows = await db().select().from(jobs).where(eq(jobs.type, type)).orderBy(asc(jobs.id));
	return rows.filter((row) => key === undefined || row.idempotency_key === key);
}

/** Queues a job and finishes its first attempt. */
export async function startJob(job: NewJob): Promise<void> {
	const [row] = await enqueue(db(), job);
	if (row) await runNow(db(), handlers, row.id);
}

/** Runs every job due within the next `aheadMs`, retries included. */
export async function runDueJobs(aheadMs = 0): Promise<void> {
	await processDue(db(), handlers, Date.now() + aheadMs);
}

/** As if this many requests had been counted against a limit. */
export async function setHits(key: string, count: number): Promise<void> {
	await db().update(rate_limits).set({ count }).where(eq(rate_limits.key, key));
}
