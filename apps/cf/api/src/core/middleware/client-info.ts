// getClientIp and getClientCountry from apps/services/core/src/middleware/rateLimit.ts. The rest
// of that file (Redis rate limits) is replaced by platform/rate-limit.ts.
//
// Core is reached only from the gateway in the same Worker, which passes on the CF-Connecting-IP
// and CF-IPCountry headers Cloudflare set on its own request (gateway/lib/client-info.ts).

import type { Context } from "hono";

export function getClientIp(c: Context): string | null {
	return c.req.header("cf-connecting-ip") ?? null;
}

export function getClientCountry(c: Context): string | null {
	const cfCountry = c.req.header("cf-ipcountry");
	return cfCountry && cfCountry !== "XX" ? cfCountry : null;
}
