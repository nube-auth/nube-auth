// How gateway code reaches core inside the one Worker. The gateway used to call core over HTTP
// at CORE_URL with a shared S2S token; here it calls core's Hono app in-process. Core has no
// public route, so this is the only way in, and the S2S token is gone.

import { env } from "cloudflare:workers";
import { coreApp } from "../core/index.ts";

/** Never resolved or fetched: it only gives core's router a URL to match paths against. */
const CORE_ORIGIN = "http://core.internal";

/** Replaces fetch(`${env.CORE_URL}${path}`, init). Redirects come back as responses, not followed. */
export async function coreFetch(path: string, init: RequestInit = {}): Promise<Response> {
	return coreApp.fetch(new Request(new URL(path, CORE_ORIGIN), init), env);
}

export interface CoreResponse<T = unknown> {
	status: number;
	statusText: string;
	headers: Headers;
	data: T;
	ok(): boolean;
}

/**
 * Replaces pingpong(`${env.CORE_URL}${path}`, options) with the same response shape: an object
 * body is sent as JSON, and a JSON response is parsed into `data`.
 */
export async function corePingpong<T = any>(
	path: string,
	options: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<CoreResponse<T>> {
	const method = (options.method ?? "GET").toUpperCase();
	const headers = new Headers(options.headers);
	let body: BodyInit | undefined;
	if (options.body !== undefined && method !== "GET" && method !== "HEAD" && method !== "DELETE") {
		if (typeof options.body === "string" || options.body instanceof URLSearchParams) {
			body = options.body;
		} else {
			body = JSON.stringify(options.body);
			if (!headers.has("content-type")) headers.set("content-type", "application/json");
		}
	}
	const response = await coreFetch(path, { method, headers, ...(body === undefined ? {} : { body }) });
	const text = await response.text();
	let data: unknown = text;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		// Not JSON: keep the text, as pingpong did.
	}
	return {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers,
		data: data as T,
		ok: () => response.ok,
	};
}
