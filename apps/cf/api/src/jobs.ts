import { and, asc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { jobs, webhook_logs } from "./db/schema.ts";

export type JobRow = typeof jobs.$inferSelect;
/** A handler may return a replacement payload to keep after success (e.g. to drop codes and links). */
export type JobHandler = (env: Env, job: JobRow) => Promise<Record<string, unknown> | undefined>;
export type JobHandlers = Record<string, JobHandler>;

/** How long a claimed job stays reserved before another runner may take it over. */
export const LEASE_MS = 5 * 60_000;

export function backoffMs(attempts: number): number {
	return Math.min(30_000 * 2 ** Math.max(attempts - 1, 0), 60 * 60_000);
}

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

/** Returns a statement, so callers put it in the same db.batch() as the change that causes the job. */
export function enqueue(db: Db, job: NewJob, now = Date.now()) {
	const statement = db.insert(jobs).values({
		type: job.type,
		payload: job.payload,
		run_at: new Date(job.runAt ?? now),
		max_attempts: job.maxAttempts ?? 8,
		idempotency_key: job.idempotencyKey ?? null,
	});
	const redelivery = job.webhookRedelivery;
	if (!redelivery) return statement.onConflictDoNothing().returning({ id: jobs.id });

	// D1 applies the status and signature guards atomically with the update.
	return statement
		.onConflictDoUpdate({
			target: jobs.idempotency_key,
			set: {
				payload: job.payload,
				status: "pending",
				attempts: 0,
				run_at: new Date(job.runAt ?? now),
				locked_until: null,
				last_error: null,
				updated_at: new Date(now),
			},
			setWhere: and(
				eq(jobs.type, "billing.webhook"),
				eq(jobs.status, "dead"),
				sql`json_extract(${jobs.payload}, '$.signature') IS NOT ${redelivery.signature}`,
				sql`NOT EXISTS (
					SELECT 1 FROM ${webhook_logs}
					WHERE ${webhook_logs.id} = ${redelivery.logId}
					  AND ${webhook_logs.status} = 'completed'
				)`,
			),
		})
		.returning({ id: jobs.id });
}

const claimSet = (now: number) => ({
	status: "running" as const,
	locked_until: new Date(now + LEASE_MS),
	attempts: sql`${jobs.attempts} + 1`,
	updated_at: new Date(now),
});

/**
 * Claims up to `limit` due jobs in one statement. D1 runs statements one at a time, so two
 * runners can never claim the same row. Jobs whose lease expired (runner crashed) are reclaimed.
 */
export function claimDue(db: Db, now: number, limit = 10): Promise<JobRow[]> {
	const at = new Date(now);
	const due = db
		.select({ id: jobs.id })
		.from(jobs)
		.where(
			or(
				and(eq(jobs.status, "pending"), lte(jobs.run_at, at)),
				and(eq(jobs.status, "running"), lte(jobs.locked_until, at)),
			),
		)
		.orderBy(asc(jobs.run_at))
		.limit(limit);
	return db.update(jobs).set(claimSet(now)).where(inArray(jobs.id, due)).returning();
}

export async function claimById(db: Db, id: number, now: number): Promise<JobRow | null> {
	const [job] = await db
		.update(jobs)
		.set(claimSet(now))
		.where(and(eq(jobs.id, id), eq(jobs.status, "pending"), lte(jobs.run_at, new Date(now))))
		.returning();
	return job ?? null;
}

async function settle(
	db: Db,
	job: JobRow,
	now: number,
	outcome: { error?: unknown; payload?: Record<string, unknown> },
) {
	const mine = and(eq(jobs.id, job.id), eq(jobs.status, "running"));
	if (outcome.error === undefined) {
		await db
			.update(jobs)
			.set({
				status: "done",
				locked_until: null,
				last_error: null,
				updated_at: new Date(now),
				...(outcome.payload ? { payload: outcome.payload } : {}),
			})
			.where(mine);
		return;
	}
	const dead = job.attempts >= job.max_attempts;
	const message = outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
	await db
		.update(jobs)
		.set({
			status: dead ? "dead" : "pending",
			// Nothing will send this email any more, so don't keep the code or link it carried.
			...(dead && job.type === "email.send"
				? { payload: { to: job.payload["to"], templateSlug: job.payload["templateSlug"] } }
				: {}),
			locked_until: null,
			last_error: message.slice(0, 1000),
			run_at: dead ? job.run_at : new Date(now + backoffMs(job.attempts)),
			updated_at: new Date(now),
		})
		.where(mine);
}

/** `now` is the tick time; backoff is measured from it so retries line up with cron ticks. */
export async function runClaimed(
	env: Env,
	db: Db,
	job: JobRow,
	handlers: JobHandlers,
	now = Date.now(),
): Promise<"done" | "failed"> {
	try {
		const handler = handlers[job.type];
		if (!handler) throw new Error(`No handler for job type "${job.type}"`);
		const payload = await handler(env, job);
		await settle(db, job, now, { payload });
		return "done";
	} catch (error) {
		await settle(db, job, now, { error });
		return "failed";
	}
}

const DAY_MS = 24 * 60 * 60_000;

/** Finished jobs are kept a week and failed ones a month, long enough to look into a problem. */
export async function purgeOldJobs(db: Db, now = new Date()): Promise<number> {
	const removed = await db
		.delete(jobs)
		.where(
			or(
				and(eq(jobs.status, "done"), lte(jobs.run_at, new Date(now.getTime() - 7 * DAY_MS))),
				and(eq(jobs.status, "dead"), lte(jobs.run_at, new Date(now.getTime() - 30 * DAY_MS))),
			),
		)
		.returning({ id: jobs.id });
	return removed.length;
}

/** Immediate attempt right after the request (via ctx.waitUntil). The cron retries anything that fails. */
export async function runNow(env: Env, db: Db, handlers: JobHandlers, id: number) {
	const now = Date.now();
	const job = await claimById(db, id, now);
	return job ? runClaimed(env, db, job, handlers, now) : "skipped";
}

/**
 * Cron tick. Runs jobs one at a time, so a struggling downstream API gets one request at a time.
 * Each job costs about two D1 queries; the Paid plan allows 1,000 per invocation.
 */
export async function processDue(env: Env, db: Db, handlers: JobHandlers, now = Date.now(), limit = 50) {
	const claimed = await claimDue(db, now, limit);
	let done = 0;
	for (const job of claimed) if ((await runClaimed(env, db, job, handlers, now)) === "done") done++;
	return { claimed: claimed.length, done, failed: claimed.length - done };
}
