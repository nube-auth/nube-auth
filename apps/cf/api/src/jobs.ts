import { and, asc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { jobs } from "./db/schema.ts";

export type JobRow = typeof jobs.$inferSelect;
/** A handler may return a replacement payload to keep after success (e.g. to drop codes and links). */
export type JobHandler = (env: Env, job: JobRow) => Promise<Record<string, unknown> | undefined>;
export type JobHandlers = Record<string, JobHandler>;

/** How long a claimed job stays reserved before another runner may take it over. */
export const LEASE_MS = 5 * 60_000;

export function backoffMs(attempts: number): number {
	return Math.min(30_000 * 2 ** Math.max(attempts - 1, 0), 60 * 60_000);
}

interface NewJob {
	type: string;
	payload: Record<string, unknown>;
	runAt?: number;
	maxAttempts?: number;
	/** A second enqueue with the same key is ignored. */
	idempotencyKey?: string;
}

/** Returns a statement, so callers put it in the same db.batch() as the change that causes the job. */
export function enqueue(db: Db, job: NewJob, now = Date.now()) {
	return db
		.insert(jobs)
		.values({
			type: job.type,
			payload: job.payload,
			runAt: job.runAt ?? now,
			maxAttempts: job.maxAttempts ?? 8,
			idempotencyKey: job.idempotencyKey ?? null,
		})
		.onConflictDoNothing()
		.returning({ id: jobs.id });
}

const claimSet = (now: number) => ({
	status: "running" as const,
	lockedUntil: now + LEASE_MS,
	attempts: sql`${jobs.attempts} + 1`,
	updatedAt: now,
});

/**
 * Claims up to `limit` due jobs in one statement. D1 runs statements one at a time, so two
 * runners can never claim the same row. Jobs whose lease expired (runner crashed) are reclaimed.
 */
export function claimDue(db: Db, now: number, limit = 10): Promise<JobRow[]> {
	const due = db
		.select({ id: jobs.id })
		.from(jobs)
		.where(
			or(
				and(eq(jobs.status, "pending"), lte(jobs.runAt, now)),
				and(eq(jobs.status, "running"), lte(jobs.lockedUntil, now)),
			),
		)
		.orderBy(asc(jobs.runAt))
		.limit(limit);
	return db.update(jobs).set(claimSet(now)).where(inArray(jobs.id, due)).returning();
}

export async function claimById(db: Db, id: number, now: number): Promise<JobRow | null> {
	const [job] = await db
		.update(jobs)
		.set(claimSet(now))
		.where(and(eq(jobs.id, id), eq(jobs.status, "pending"), lte(jobs.runAt, now)))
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
				lockedUntil: null,
				lastError: null,
				updatedAt: now,
				...(outcome.payload ? { payload: outcome.payload } : {}),
			})
			.where(mine);
		return;
	}
	const dead = job.attempts >= job.maxAttempts;
	const message = outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
	await db
		.update(jobs)
		.set({
			status: dead ? "dead" : "pending",
			lockedUntil: null,
			lastError: message.slice(0, 1000),
			runAt: dead ? job.runAt : now + backoffMs(job.attempts),
			updatedAt: now,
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

/** Immediate attempt right after the request (via ctx.waitUntil). The cron retries anything that fails. */
export async function runNow(env: Env, db: Db, handlers: JobHandlers, id: number) {
	const now = Date.now();
	const job = await claimById(db, id, now);
	return job ? runClaimed(env, db, job, handlers, now) : "skipped";
}

/** Cron tick. Runs sequentially to stay well inside the Free plan's 50 subrequests per invocation. */
export async function processDue(env: Env, db: Db, handlers: JobHandlers, now = Date.now(), limit = 10) {
	const claimed = await claimDue(db, now, limit);
	let done = 0;
	for (const job of claimed) if ((await runClaimed(env, db, job, handlers, now)) === "done") done++;
	return { claimed: claimed.length, done, failed: claimed.length - done };
}
