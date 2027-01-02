import { createHash } from "node:crypto";

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi;

/**
 * Adds a policy to a static page that lets only its own inline scripts run, each named by its hash.
 * The Worker's header can't do this: pages are cached, and every page has different scripts.
 */
export function withScriptHashes(html) {
	const hashes = new Set();
	for (const [, attributes, source] of html.matchAll(SCRIPT)) {
		if (/\bsrc\s*=/i.test(attributes)) continue;
		hashes.add(`'sha256-${createHash("sha256").update(source).digest("base64")}'`);
	}
	const policy = ["script-src 'self'", ...hashes, "https://static.cloudflareinsights.com"].join(" ");
	const page = html.replace(
		/<head(\s[^>]*)?>/i,
		(head) => `${head}<meta http-equiv="Content-Security-Policy" content="${policy}">`,
	);
	if (page === html) throw new Error("page has no <head>");
	return page;
}
