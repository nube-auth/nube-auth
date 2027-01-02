/**
 * Runs payment events again whose processing failed or never finished, for example because the
 * provider or the database was down for longer than the job's own retries last.
 */

import { serializeError } from "@nube-auth/shared";
import { and, asc, getDb, inArray, lt, lte, webhook_logs } from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";
import { requeueWebhook } from "../services/webhook-logging.ts";

const log = createLogger("webhook-rescue-cron");

const STALE_MS = 30 * 60_000;
const BATCH_SIZE = 25;
const MAX_RETRIES = 5;
const UNFINISHED = ["not_started", "picked", "processing", "failed"] as const;

/** Every ten minutes: the per-minute cron calls this and skips the other ticks. */
export function rescueDue(scheduledTime: number): boolean {
	return new Date(scheduledTime).getUTCMinutes() % 10 === 0;
}

export async function rescueWebhookLogs(): Promise<void> {
	const db = getDb();
	try {
		const stuck = await db
			.select({ id: webhook_logs.id, metadata: webhook_logs.metadata })
			.from(webhook_logs)
			.where(
				and(
					inArray(webhook_logs.status, [...UNFINISHED]),
					lte(webhook_logs.updated_at, new Date(Date.now() - STALE_MS)),
					lt(webhook_logs.retry_count, MAX_RETRIES),
				),
			)
			.orderBy(asc(webhook_logs.updated_at))
			.limit(BATCH_SIZE);

		let rescued = 0;
		for (const entry of stuck) {
			if (await requeueWebhook(db, entry, [...UNFINISHED], "Queued again automatically")) rescued++;
		}
		if (stuck.length > 0) log.info({ rescued, stuck: stuck.length }, "Unfinished webhooks queued again");
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Webhook rescue failed");
	}
}
