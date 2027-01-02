// The caller's address, and the headers that pass it on to core.
//
// On Workers, Cloudflare sets cf-connecting-ip and cf-ipcountry on every request; those are the
// headers read here.

import type { Context } from "hono";

export function clientIp(c: Context): string {
	return c.req.header("cf-connecting-ip") || "unknown";
}

/** Headers for a core call that records who made the request (sessions, sign-in emails). */
export function clientHeaders(c: Context): Record<string, string> {
	const headers: Record<string, string> = {};
	const ip = c.req.header("cf-connecting-ip");
	const country = c.req.header("cf-ipcountry");
	const userAgent = c.req.header("user-agent");
	if (ip) headers["CF-Connecting-IP"] = ip;
	if (country) headers["CF-IPCountry"] = country;
	if (userAgent) headers["User-Agent"] = userAgent;
	return headers;
}
