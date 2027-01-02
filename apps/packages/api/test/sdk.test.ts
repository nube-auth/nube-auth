// The published client against the real API: what it says when a request is refused.

import { expect, it } from "vite-plus/test";
import { NubeAuthClient, NubeAuthError } from "../../client/src/client.ts";
import { seedApp, uniqueIp } from "./gateway-helpers.ts";
import { call } from "./helpers.ts";

it("an SDK error carries the API's own message and code", async () => {
	const app = await seedApp();
	const sdk = new NubeAuthClient({ gatewayUrl: "https://api.nubeauth.test", appId: app.public_id });
	const ip = uniqueIp();
	// Sends the client's requests to the API under test instead of over the network.
	Object.assign(sdk, {
		httpClient: {
			send: async (request: { url: string; method: string; headers: Record<string, string>; body?: string }) => {
				const response = await call(new URL(request.url).pathname, {
					method: request.method,
					headers: { ...request.headers, "cf-connecting-ip": ip },
					...(request.body ? { body: request.body } : {}),
				});
				const text = await response.text();
				return {
					ok: () => response.ok,
					status: response.status,
					statusText: response.statusText,
					json: () => JSON.parse(text),
				};
			},
		},
	});
	const error = await sdk.license.getDetails().catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(NubeAuthError);
	expect(error).toMatchObject({ status: 401, message: "Unauthorized", code: "HTTP_401" });
	expect(await sdk.license.isActive()).toBe(false);
});
