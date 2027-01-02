// What the Node server gives a request. runtime/cloudflare/context.ts exports the same names.

import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";

const pending = new Set<Promise<unknown>>();

/** Work that goes on after the response. The server waits for it before it stops. */
export function waitUntil(work: Promise<unknown>): void {
	const tracked = work
		.catch((error) => console.error(JSON.stringify({ msg: "background work failed", error: String(error) })))
		.finally(() => pending.delete(tracked));
	pending.add(tracked);
}

export async function backgroundSettled(): Promise<void> {
	while (pending.size > 0) await Promise.allSettled([...pending]);
}

/**
 * The caller's address decides rate limits, so it must not be something the caller can write.
 * CLIENT_IP_HEADER names a header the proxy in front always overwrites, such as x-real-ip or
 * cf-connecting-ip. Without it, this is the address the connection came from. X-Forwarded-For does not
 * qualify: proxies add to it, so its first entry is the caller's own claim.
 */
const ipHeader = process.env["CLIENT_IP_HEADER"]?.toLowerCase();
if (ipHeader === "x-forwarded-for") {
	throw new Error("CLIENT_IP_HEADER cannot be x-forwarded-for: callers can write it. Use x-real-ip");
}

export function clientIp(c: Context): string | null {
	if (ipHeader) return c.req.header(ipHeader) ?? null;
	return getConnInfo(c).remote.address ?? null;
}

/** Only Cloudflare says which country a request came from. */
export function clientCountry(c: Context): string | null {
	const country = ipHeader === "cf-connecting-ip" ? c.req.header("cf-ipcountry") : undefined;
	return country && country !== "XX" ? country : null;
}
