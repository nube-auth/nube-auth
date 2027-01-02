// Rate limits on Node, in Redis, so every copy of the API shares them.
// runtime/cloudflare/rate-limit.ts exports the same names.

import { MINUTE_LIMITS } from "../../platform/limits.ts";
import { getRedis } from "./redis.ts";

/**
 * Counts one hit on the key and returns the count in the current window. The first hit starts the
 * window. All in one transaction, so a counter can never be left without an expiry.
 */
export async function hitCounter(
	key: string,
	windowSeconds: number,
	now = Date.now(),
): Promise<{ count: number; resetAt: number }> {
	const redisKey = `rl:${key}`;
	const results = await getRedis()
		.multi()
		.incr(redisKey)
		.pexpire(redisKey, windowSeconds * 1000, "NX")
		.pttl(redisKey)
		.exec();
	if (!results) throw new Error("The rate limit counter was not updated");
	const [count, , ttl] = results.map(([error, value]) => {
		if (error) throw error;
		return Number(value);
	}) as [number, number, number];
	return { count, resetAt: now + ttl };
}

/** Counts one request against a per-minute limit. False once the caller is over it. */
export async function withinMinuteLimit(preset: keyof typeof MINUTE_LIMITS, key: string): Promise<boolean> {
	return (await hitCounter(`${preset}:${key}`, 60)).count <= MINUTE_LIMITS[preset];
}
