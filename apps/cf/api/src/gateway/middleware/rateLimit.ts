// Ported from apps/services/gateway/src/middleware/rateLimit.ts. Redis counters are replaced by:
// - the rate_limits table for the auth preset, whose 5-minute window the Workers binding cannot
//   express (it only counts over 10 or 60 seconds);
// - the Workers rate-limit bindings for the per-minute api and public presets, which cost no
//   D1 write per request. A binding only says yes or no, so those responses carry the limit
//   but no remaining count or reset time.

import type { Context, Next } from "hono";
import { createMiddleware } from "hono/factory";
import { createLogger } from "../../platform/logger.ts";
import { hitCounter } from "../../platform/rate-limit.ts";
import { env } from "../config/env";

const log = createLogger("rate-limit");

/**
 * The caller's IP, from the cf-connecting-ip header Cloudflare sets on every request.
 * Local runs have none.
 */
function getClientIp(c: Context): string {
	return c.req.header("cf-connecting-ip") ?? "127.0.0.1";
}

function skip(c: Context): boolean {
	// As before: off in development, and for trusted app backends (valid X-Nube-App-Secret).
	return env.IS_DEVELOPMENT || Boolean(c.get("trustedBackend"));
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

/** Exact fixed-window limit kept in D1: maxRequests per IP and path per windowSeconds. */
export function d1RateLimit(options: { maxRequests: number; windowSeconds: number; keyPrefix: string }) {
	const { maxRequests, windowSeconds, keyPrefix } = options;
	return createMiddleware(async (c: Context, next: Next): Promise<Response | undefined> => {
		if (skip(c)) {
			await next();
			return;
		}
		const path = c.req.path;
		try {
			const { count, resetAt } = await hitCounter(`${keyPrefix}:${getClientIp(c)}:${path}`, windowSeconds);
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

type BindingName = "API_RATE_LIMIT" | "PUBLIC_RATE_LIMIT";

/** Per-minute limit on a Workers rate-limit binding, keyed by IP and path. */
export function bindingRateLimit(binding: BindingName, maxRequests: number) {
	return createMiddleware<{ Bindings: Env }>(async (c, next): Promise<Response | undefined> => {
		if (skip(c)) {
			await next();
			return;
		}
		c.header("X-Nube-RateLimit-Limit", maxRequests.toString());
		try {
			const { success } = await c.env[binding].limit({ key: `${getClientIp(c)}:${c.req.path}` });
			if (!success) {
				log.warn({ path: c.req.path, binding }, "Rate limit exceeded");
				return tooMany(c, 60);
			}
		} catch (error) {
			log.error({ err: error, path: c.req.path }, "Rate limiting error, allowing request");
		}
		await next();
		return;
	});
}

/** The same presets as before. The limits in cloudflare.config.ts must match maxRequests here. */
export const rateLimitPresets = {
	/** 10 requests per 5 minutes per IP and path. */
	auth: d1RateLimit({ maxRequests: 10, windowSeconds: 300, keyPrefix: "rate-limit:auth" }),
	/** 100 requests per minute per IP and path. */
	api: bindingRateLimit("API_RATE_LIMIT", 100),
	/** 1000 requests per minute per IP and path. */
	public: bindingRateLimit("PUBLIC_RATE_LIMIT", 1000),
};
