import { vi } from "vite-plus/test";
import { db, run } from "#test/harness.ts";

export { db };

/** Calls the API. Jobs it queues may still be running when this returns. */
export function call(path: string, init?: RequestInit & { json?: unknown }): Promise<Response> {
	const { json, ...rest } = init ?? {};
	return run(
		new Request(`https://api.nubeauth.test${path}`, {
			method: json === undefined ? "GET" : "POST",
			...rest,
			headers: { ...(json === undefined ? {} : { "content-type": "application/json" }), ...rest.headers },
			body: json === undefined ? rest.body : JSON.stringify(json),
		}),
	);
}

export interface SentEmail {
	url: string;
	authorization: string | null;
	body: { from: string; to: string; templateSlug: string; variables: Record<string, string> };
}

/** Replaces fetch to the Email API. `status` decides what the fake API answers. */
export function mockEmailApi(status: () => number = () => 200) {
	const sent: SentEmail[] = [];
	const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const request = new Request(input as RequestInfo, init);
		if (!request.url.startsWith("https://email.test/")) throw new Error(`Unexpected fetch to ${request.url}`);
		sent.push({
			url: request.url,
			authorization: request.headers.get("authorization"),
			body: await request.json(),
		});
		return new Response(null, { status: status() });
	});
	return { sent, restore: () => spy.mockRestore() };
}

let counter = 0;
export const uniqueEmail = (label: string) => `${label}-${Date.now()}-${counter++}@example.com`;
