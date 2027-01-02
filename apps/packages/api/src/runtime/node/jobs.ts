// Background jobs on Node: BullMQ queues in Redis, one per job type, run by the worker process
// (apps/services/api/src/worker.ts). runtime/cloudflare/jobs.ts exports the same enqueueNow.

import { type Job as BullJob, Queue, Worker } from "bullmq";
import { eq } from "drizzle-orm";
import {
	backoffMs,
	DEFAULT_MAX_ATTEMPTS,
	type JobHandlers,
	KEEP_DEAD_MS,
	KEEP_DONE_MS,
	type NewJob,
	payloadWhenDead,
} from "../../platform/jobs.ts";
import { getDb } from "./db.ts";
import { connect, getRedis } from "./redis.ts";
import { webhook_logs } from "./schema.ts";

/** Jobs of one type run side by side up to this number, so a slow endpoint does not hold up the rest. */
const CONCURRENCY = 10;

const queues = new Map<string, Queue>();

/** The queue for one type of job. */
export function queueFor(type: string): Queue {
	let queue = queues.get(type);
	if (!queue) {
		queue = new Queue(type, {
			connection: getRedis(),
			defaultJobOptions: {
				backoff: { type: "custom" },
				removeOnComplete: { age: KEEP_DONE_MS / 1000 },
				removeOnFail: { age: KEEP_DEAD_MS / 1000 },
			},
		});
		queues.set(type, queue);
	}
	return queue;
}

/** BullMQ uses ":" in its own keys and refuses it in an id. */
const jobId = (key: string) => key.replaceAll(":", "_");

/** Queues a job for the worker. A job whose idempotency key is taken is ignored. */
export async function enqueueNow(job: NewJob): Promise<void> {
	const queue = queueFor(job.type);
	if (job.webhookRedelivery && job.idempotencyKey) {
		await dropDeadWebhook(queue, jobId(job.idempotencyKey), job.webhookRedelivery);
	}
	await queue.add(job.type, job.payload, {
		attempts: job.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
		...(job.runAt ? { delay: Math.max(0, job.runAt - Date.now()) } : {}),
		...(job.idempotencyKey ? { jobId: jobId(job.idempotencyKey) } : {}),
	});
}

/**
 * A provider that signs and sends an event again gets a new try, if the last one failed for good and
 * the event was not handled some other way. Two such deliveries at once still add one job.
 */
async function dropDeadWebhook(queue: Queue, id: string, redelivery: { logId: number; signature: string }) {
	const old = (await queue.getJob(id)) as BullJob | undefined;
	if (!old || old.data.signature === redelivery.signature || !(await old.isFailed())) return;
	const [log] = await getDb()
		.select({ status: webhook_logs.status })
		.from(webhook_logs)
		.where(eq(webhook_logs.id, redelivery.logId));
	if (log?.status !== "completed") await old.remove();
}

/** Runs the jobs of every type until `close`, which waits for the ones already running. */
export function startWorkers(handlers: JobHandlers): { close: () => Promise<void> } {
	// BullMQ needs a connection that waits for Redis rather than give up.
	const connection = connect({ maxRetriesPerRequest: null });
	const workers = Object.entries(handlers).map(([type, handler]) => {
		const worker = new Worker(
			type,
			async (job) => {
				const attempts = job.attemptsMade + 1;
				try {
					const kept = await handler({ payload: job.data, attempts });
					if (kept) await job.updateData(kept);
				} catch (error) {
					const kept = attempts >= (job.opts.attempts ?? 1) ? payloadWhenDead(type, job.data) : undefined;
					if (kept) await job.updateData(kept);
					throw error;
				}
			},
			{ connection, concurrency: CONCURRENCY, settings: { backoffStrategy: (made) => backoffMs(made) } },
		);
		worker.on("failed", (job, error) =>
			console.warn(JSON.stringify({ msg: "job failed", type, id: job?.id, error: error.message })),
		);
		worker.on("error", (error) => console.error(JSON.stringify({ msg: "worker", type, error: error.message })));
		return worker;
	});
	return {
		close: async () => {
			await Promise.all(workers.map((worker) => worker.close()));
			await connection.quit().catch(() => undefined);
		},
	};
}

/** Runs `task` every so often, once across all workers, however many there are. */
export async function startSchedule(name: string, everyMs: number, task: () => Promise<void>) {
	const queue = queueFor(name);
	await queue.upsertJobScheduler(name, { every: everyMs }, { name, opts: { attempts: 1 } });
	const connection = connect({ maxRetriesPerRequest: null });
	const worker = new Worker(name, task, { connection });
	worker.on("error", (error) => console.error(JSON.stringify({ msg: "schedule", name, error: error.message })));
	return {
		close: async () => {
			await worker.close();
			await connection.quit().catch(() => undefined);
		},
	};
}

export async function closeQueues(): Promise<void> {
	await Promise.all([...queues.values()].map((queue) => queue.close()));
	queues.clear();
}
