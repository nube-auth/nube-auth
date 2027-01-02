// What the shared tests need from the runtime they run on. ./cloudflare.ts exports the same names.

import type { Job as BullJob } from "bullmq";
import { app } from "../../src/app.ts";
import { handlers } from "../../src/handlers.ts";
import type { NewJob } from "../../src/platform/jobs.ts";
import { backgroundSettled } from "../../src/runtime/node/context.ts";
import { getDb } from "../../src/runtime/node/db.ts";
import { enqueueNow, queueFor } from "../../src/runtime/node/jobs.ts";
import { getRedis } from "../../src/runtime/node/redis.ts";
import type { QueuedJob } from "./types.ts";

export const db = getDb;

const types = Object.keys(handlers);

/** Waits until the workers (started in the Node app's test setup) have nothing left to do now. */
async function idle(): Promise<void> {
	const deadline = Date.now() + 10_000;
	while (Date.now() < deadline) {
		await backgroundSettled();
		const counts = await Promise.all(types.map((type) => queueFor(type).getJobCounts("waiting", "active")));
		if (counts.every((count) => !count["waiting"] && !count["active"])) return;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	throw new Error("The workers did not finish");
}

/** Answers a request. The jobs it queued go on in the workers, as they do on Cloudflare. */
export async function run(request: Request): Promise<Response> {
	const response = await app.fetch(request);
	await backgroundSettled();
	return response;
}

const STATUS: Record<string, QueuedJob["status"]> = { completed: "done", failed: "dead", active: "running" };

/** Jobs of one type, oldest first. With `key`, only the one queued under it. */
export async function queued(type: string, key?: string): Promise<QueuedJob[]> {
	const jobs = (await queueFor(type).getJobs()) as BullJob[];
	const wanted = jobs.filter((job) => job && (key === undefined || job.id === key.replaceAll(":", "_")));
	wanted.sort((a, b) => a.timestamp - b.timestamp);
	return Promise.all(
		wanted.map(async (job) => ({
			type,
			payload: job.data,
			status: STATUS[await job.getState()] ?? "pending",
			attempts: job.attemptsMade,
		})),
	);
}

/** Queues a job and finishes its first attempt. */
export async function startJob(job: NewJob): Promise<void> {
	await enqueueNow(job);
	await idle();
}

/** Runs every job due within the next `aheadMs`, retries included. */
export async function runDueJobs(aheadMs = 0): Promise<void> {
	const until = Date.now() + aheadMs;
	for (const type of types) {
		const waiting = (await queueFor(type).getDelayed()) as BullJob[];
		for (const job of waiting) if (job.timestamp + job.delay <= until) await job.promote();
	}
	await idle();
}

/** As if this many requests had been counted against a limit. */
export async function setHits(key: string, count: number): Promise<void> {
	await getRedis().set(`rl:${key}`, count, "KEEPTTL");
}
