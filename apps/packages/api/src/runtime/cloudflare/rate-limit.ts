// Rate limits on Cloudflare. runtime/node/rate-limit.ts exports the same names.
//
// - The Workers rate-limit bindings count per minute and cost no D1 write. They answer yes or no only,
//   approximately, per Cloudflare location.
// - The rate_limits table counts exactly over longer windows, which the bindings cannot.

import { env } from "cloudflare:workers";
import { lte, sql } from "drizzle-orm";
import { getDb } from "./db.ts";
import { rate_limits } from "./schema.ts";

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

/** Per-minute limits. The numbers in cloudflare.config.ts must match these. */
export const MINUTE_LIMITS = { api: 100, public: 1000 } as const;

/** Counts one request against a per-minute limit. False once the caller is over it. */
export async function withinMinuteLimit(preset: keyof typeof MINUTE_LIMITS, key: string): Promise<boolean> {
	const binding = preset === "api" ? env.API_RATE_LIMIT : env.PUBLIC_RATE_LIMIT;
	return (await binding.limit({ key })).success;
}

/** Deletes counters whose window has ended. Called from the cron. */
export async function purgeExpiredCounters(now = Date.now()): Promise<number> {
	const removed = await getDb()
		.delete(rate_limits)
		.where(lte(rate_limits.reset_at, new Date(now)))
		.returning({ key: rate_limits.key });
	return removed.length;
}
