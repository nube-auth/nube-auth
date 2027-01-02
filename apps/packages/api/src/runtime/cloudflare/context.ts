// What the Workers runtime gives a request. runtime/node/context.ts exports the same names.

/** Keeps the Worker alive until the promise settles, after the response is sent. */
export { waitUntil } from "cloudflare:workers";

/** Cloudflare sets these on every request, so a caller cannot forge them. */
export const clientIp = (headers: Headers): string | null => headers.get("cf-connecting-ip");

export function clientCountry(headers: Headers): string | null {
	const country = headers.get("cf-ipcountry");
	return country && country !== "XX" ? country : null;
}
