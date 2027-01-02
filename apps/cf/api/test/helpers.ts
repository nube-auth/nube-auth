import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { createDb } from "@nube-auth/api/runtime/cloudflare/db.ts";
import { vi } from "vite-plus/test";
import worker from "../src/index.ts";

export const db = () => createDb(env.DB);

/** Calls the Worker and waits for its background work (the immediate job attempt) to finish. */
export async function call(path: string, init?: RequestInit & { json?: unknown }): Promise<Response> {
	const { json, ...rest } = init ?? {};
	const request = new Request(`https://api.nubeauth.test${path}`, {
		method: json === undefined ? "GET" : "POST",
		...rest,
		headers: { ...(json === undefined ? {} : { "content-type": "application/json" }), ...rest.headers },
		body: json === undefined ? rest.body : JSON.stringify(json),
	});
	const ctx = createExecutionContext();
	const response = await worker.fetch(request, env, ctx);
	await waitOnExecutionContext(ctx);
	return response;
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
