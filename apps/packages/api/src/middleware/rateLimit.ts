// Request limits. The counters are the runtime's: D1 and the Workers bindings, or Redis.

import type { Context, Next } from "hono";
import { createMiddleware } from "hono/factory";
import { clientIp } from "#runtime/context.ts";
import { hitCounter, withinMinuteLimit } from "#runtime/rate-limit.ts";
import { env } from "../config/env.ts";
import { MINUTE_LIMITS } from "../platform/limits.ts";
import { createLogger } from "../platform/logger.ts";

const log = createLogger("rate-limit");

/** The caller's address. Local runs have none. */
const getClientIp = (c: Context): string => clientIp(c) ?? "127.0.0.1";

/**
 * A backend that sent its app's secret speaks for many users from one address, so it is counted per
 * app and gets more room. It is still counted: a leaked secret must not allow endless guessing.
 */
function trustedApp(c: Context): string | undefined {
	return c.get("trustedBackend") ? (c.get("appId") as string | undefined) : undefined;
}

function tooMany(c: Context, retryAfter: number) {
	c.header("Retry-After", retryAfter.toString());
	return c.json(
		{
			error: "Too many requests",
			message: `Rate limit exceeded. Try again in ${retryAfter} seconds.`,
			retryAfter,
		},
		429,
	);
}

/** Exact fixed-window limit: maxRequests per caller and path per windowSeconds. */
export function windowRateLimit(options: {
	maxRequests: number;
	trustedMaxRequests: number;
	windowSeconds: number;
	keyPrefix: string;
}) {
	const { windowSeconds, keyPrefix } = options;
	return createMiddleware(async (c: Context, next: Next): Promise<Response | undefined> => {
		if (env.IS_DEVELOPMENT) {
			await next();
			return;
		}
		const path = c.req.path;
		const appId = trustedApp(c);
		const maxRequests = appId ? options.trustedMaxRequests : options.maxRequests;
		try {
			const { count, resetAt } = await hitCounter(
				`${keyPrefix}:${appId ? `app:${appId}` : getClientIp(c)}:${path}`,
				windowSeconds,
			);
			const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
			c.header("X-Nube-RateLimit-Limit", maxRequests.toString());
			c.header("X-Nube-RateLimit-Remaining", Math.max(0, maxRequests - count).toString());
			c.header("X-Nube-RateLimit-Reset", resetAt.toString());
			if (count > maxRequests) {
				log.warn({ path, count, maxRequests }, "Rate limit exceeded");
				return tooMany(c, retryAfter);
			}
		} catch (error) {
			// As before: fail closed on auth and email endpoints, open elsewhere.
			if (path.startsWith("/v1/auth") || path.startsWith("/v1/email") || path.includes("/login")) {
				log.error({ err: error, path }, "Rate limit store failure on auth endpoint, blocking request");
				return c.json({ error: "Service temporarily unavailable" }, 503);
			}
			log.error({ err: error, path }, "Rate limiting error, allowing request");
		}
		await next();
		return;
	});
}

/** Per-minute limit, keyed by caller and path. */
export function minuteRateLimit(preset: keyof typeof MINUTE_LIMITS) {
	return createMiddleware(async (c, next): Promise<Response | undefined> => {
		if (env.IS_DEVELOPMENT) {
			await next();
			return;
		}
		const appId = trustedApp(c);
		const limit = appId ? "public" : preset;
		c.header("X-Nube-RateLimit-Limit", MINUTE_LIMITS[limit].toString());
		try {
			if (!(await withinMinuteLimit(limit, `${appId ? `app:${appId}` : getClientIp(c)}:${c.req.path}`))) {
				log.warn({ path: c.req.path, limit }, "Rate limit exceeded");
				return tooMany(c, 60);
			}
		} catch (error) {
			log.error({ err: error, path: c.req.path }, "Rate limiting error, allowing request");
		}
		await next();
		return;
	});
}

export const rateLimitPresets = {
	/** 10 requests per 5 minutes per IP and path, or 1000 per app for its own backend. */
	auth: windowRateLimit({
		maxRequests: 10,
		trustedMaxRequests: 1000,
		windowSeconds: 300,
		keyPrefix: "rate-limit:auth",
	}),
	/** 100 requests per minute per IP and path. */
	api: minuteRateLimit("api"),
	/** 1000 requests per minute per IP and path. */
	public: minuteRateLimit("public"),
};
