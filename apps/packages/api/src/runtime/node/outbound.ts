import { lookup } from "node:dns/promises";
import { postOutboundWebhook } from "@nube-auth/shared/outbound-url";

/**
 * Network access for webhooks, replaceable in tests. Nothing around a Node server keeps it out of
 * private networks, so the request goes to the very address that was checked: a name that resolves
 * differently the second time gains nothing.
 */
export const outboundDeps = {
	lookup,
	fetch: (url: string, init: RequestInit) =>
		postOutboundWebhook(url, {
			headers: init.headers as Record<string, string>,
			body: String(init.body),
			timeoutMs: 10_000,
		}),
};
