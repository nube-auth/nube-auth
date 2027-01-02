// What the Workers runtime gives a request. runtime/node/context.ts exports the same names.

import type { Context } from "hono";

/** Keeps the Worker alive until the promise settles, after the response is sent. */
export { waitUntil } from "cloudflare:workers";

/** Cloudflare sets these on every request, so a caller cannot forge them. */
export const clientIp = (c: Context): string | null => c.req.header("cf-connecting-ip") ?? null;

export function clientCountry(c: Context): string | null {
	const country = c.req.header("cf-ipcountry");
	return country && country !== "XX" ? country : null;
}
