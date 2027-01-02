import { Redis, type RedisOptions } from "ioredis";

export function redisUrl(): string {
	const url = process.env["REDIS_URL"];
	if (!url) throw new Error("Missing required environment variable: REDIS_URL");
	return url;
}

let shared: Redis | undefined;

/**
 * For requests: rate limits and queueing jobs. It gives up quickly, because a caller is waiting.
 * The worker process opens its own connections, which wait for Redis as long as it takes.
 */
export function getRedis(): Redis {
	shared ??= connect({ maxRetriesPerRequest: 1, commandTimeout: 2_000 });
	return shared;
}

export function connect(options: RedisOptions): Redis {
	const redis = new Redis(redisUrl(), options);
	// ioredis reconnects by itself; without a listener each attempt would be an unhandled error.
	redis.on("error", (error) => console.error(JSON.stringify({ msg: "redis connection", error: error.message })));
	return redis;
}

export async function closeRedis(): Promise<void> {
	await shared?.quit().catch(() => undefined);
	shared = undefined;
}
