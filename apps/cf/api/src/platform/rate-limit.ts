// Fixed-window counters on the rate_limits table, for limits whose window is longer than the
// 10 or 60 seconds the Workers rate-limit binding supports.

import { lte, sql } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import { rate_limits } from "../db/schema.ts";
import { createLogger } from "./logger.ts";

const log = createLogger("rate-limit");

/**
 * Counts one hit on the key and returns the count in the current window. One upsert, so
 * concurrent hits are all counted; the first hit after the window ends starts a new one.
 */
export async function hitCounter(
	key: string,
	windowSeconds: number,
	now = Date.now(),
): Promise<{ count: number; resetAt: number }> {
	const resetAt = now + windowSeconds * 1000;
	const expired = sql`${rate_limits.reset_at} <= ${now}`;
	const [row] = await getDb()
		.insert(rate_limits)
		.values({ key, count: 1, reset_at: new Date(resetAt) })
		.onConflictDoUpdate({
			target: rate_limits.key,
			set: {
				count: sql`CASE WHEN ${expired} THEN 1 ELSE ${rate_limits.count} + 1 END`,
				reset_at: sql`CASE WHEN ${expired} THEN ${resetAt} ELSE ${rate_limits.reset_at} END`,
			},
		})
		.returning({ count: rate_limits.count, reset_at: rate_limits.reset_at });
	return { count: row!.count, resetAt: row!.reset_at.getTime() };
}

/**
 * Same contract as @nube-auth/cache's rateLimit.checkLimit: true while the identifier has made
 * at most `limit` calls to the bucket in the window. Fails open, as before, because the email
 * code checks behind it have their own attempt limits.
 */
export const rateLimit = {
	async checkLimit(identifier: string, bucket: string, limit: number, windowSeconds: number): Promise<boolean> {
		try {
			const { count } = await hitCounter(`${bucket}:${identifier.trim().toLowerCase()}`, windowSeconds);
			return count <= limit;
		} catch (error) {
			log.error({ err: error, bucket }, "Rate limit check failed, allowing request");
			return true;
		}
	},
};

/** Deletes counters whose window has ended. Called from the cron. */
export async function purgeExpiredCounters(now = Date.now()): Promise<number> {
	const removed = await getDb()
		.delete(rate_limits)
		.where(lte(rate_limits.reset_at, new Date(now)))
		.returning({ key: rate_limits.key });
	return removed.length;
}
