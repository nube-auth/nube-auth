type PingpongRequestOptions = {
	method?: string;
	headers?: Record<string, string>;
	body?: unknown;
	credentials?: "include" | "omit" | "same-origin"; // For compatibility with fetch API (ignored - pingpong handles automatically)
};

/** The response shape of @pingpong-js/fetch, which this module used to wrap. */
export interface PingpongResponse<T = any> {
	status: number;
	statusText: string;
	/** Lower-case header names. */
	headers: Record<string, string>;
	/** The response body as text. */
	body: string;
	/** The body parsed as JSON, or null when it is not JSON. */
	data: T | null;
	time: number;
	size: number;
	ok(): boolean;
	redirected(): boolean;
	isError(): boolean;
	json(): T;
	text(): string;
	header(name: string): string | undefined;
}

/** Same test @pingpong-js/fetch used to choose its browser client. */
const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";

/** @pingpong-js/fetch's Node client gave up on a response body after 30 seconds. */
const TIMEOUT_MS = 30_000;

function respond(
	status: number,
	statusText: string,
	headers: Record<string, string>,
	body: string,
	startedAt: number,
): PingpongResponse {
	let data: unknown = null;
	if (status !== 0) {
		try {
			data = JSON.parse(body);
		} catch {
			data = null;
		}
	}
	return {
		status,
		statusText,
		headers,
		body,
		data,
		time: Date.now() - startedAt,
		size: new TextEncoder().encode(body).length,
		ok: () => status >= 200 && status < 300,
		redirected: () => status >= 300 && status < 400,
		isError: () => status >= 400,
		json: () => {
			if (status === 0) throw new Error(`Request failed: ${body}`);
			return JSON.parse(body);
		},
		text: () => body,
		header: (name: string) => headers[name.toLowerCase()],
	};
}

/**
 * HTTP helper with the response shape of @pingpong-js/fetch (`ok()`, parsed `data`, text
 * `body`), built on the platform's fetch.
 *
 * @pingpong-js/fetch uses its browser client only where `window` and `document` exist and
 * undici everywhere else, and undici does not run on Cloudflare Workers. fetch runs in the
 * browser, on Node and on Workers. As with the Node client, redirects are returned, not
 * followed, outside the browser, and a network error gives status 0 with the message in `body`.
 */
export async function pingpongFetch(url: string, options: PingpongRequestOptions = {}): Promise<PingpongResponse> {
	const method = (options.method ?? "GET").toUpperCase();
	const headers: Record<string, string> = { ...options.headers };
	let body: string | undefined;

	// @pingpong-js/fetch sent no body with GET, HEAD, DELETE or OPTIONS.
	if (options.body !== undefined && !["GET", "HEAD", "DELETE", "OPTIONS"].includes(method)) {
		if (options.body instanceof URLSearchParams) {
			body = options.body.toString();
		} else if (typeof options.body === "string") {
			body = options.body;
		} else {
			body = JSON.stringify(options.body);
		}
		// As @pingpong-js/fetch did for POST, PUT and PATCH: JSON unless the caller says otherwise.
		if (!Object.keys(headers).some((key) => key.toLowerCase() === "content-type")) {
			headers["Content-Type"] = "application/json";
		}
	}

	const startedAt = Date.now();
	try {
		const response = await fetch(url, {
			method,
			headers,
			...(body !== undefined ? { body } : {}),
			...(isBrowser ? { credentials: "include" as const } : { redirect: "manual" as const }),
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		const text = await response.text();
		const responseHeaders: Record<string, string> = {};
		response.headers.forEach((value, key) => {
			responseHeaders[key.toLowerCase()] = value;
		});
		return respond(response.status, response.statusText, responseHeaders, text, startedAt);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const aborted = error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
		return respond(
			0,
			aborted ? "Cancelled" : "Error",
			{},
			JSON.stringify({ error: aborted ? "Request cancelled" : message }, null, 2),
			startedAt,
		);
	}
}

// Export as default for backward compatibility
export { pingpongFetch as pingpong };
