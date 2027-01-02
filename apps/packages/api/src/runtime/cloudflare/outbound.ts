import { lookup } from "node:dns/promises";

/**
 * Network access for webhooks, replaceable in tests. Cloudflare refuses private addresses on the
 * request itself, and global_fetch_strictly_public covers this zone's own hostnames.
 */
export const outboundDeps = {
	lookup,
	fetch: (url: string, init: RequestInit) => fetch(url, init),
};
