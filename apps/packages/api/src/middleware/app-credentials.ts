// How an app's own backend proves who it is: its client secret, or its service token.

import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { appQueries, getDb, presentedSecretMatches } from "../db/index.ts";
import { createLogger } from "../platform/logger.ts";

const log = createLogger("app-credentials");

/** /v1/app/:appId/* — Authorization: Bearer <client secret of that app> */
export const appSecretMiddleware = createMiddleware(async (c: Context, next): Promise<Response | undefined> => {
	const authHeader = c.req.header("Authorization");
	if (!authHeader?.startsWith("Bearer ")) {
		return c.json({ error: "Missing or invalid Authorization header" }, 401);
	}
	const secret = authHeader.slice(7).trim();
	if (!secret) return c.json({ error: "Empty app secret" }, 401);

	const appId = c.req.param("appId");
	if (!appId) return c.json({ error: "appId path parameter required" }, 400);

	try {
		const app = await appQueries.findByPublicId(getDb(), appId);
		if (!app?.is_active || !presentedSecretMatches(secret, { hash: app.client_secret_hash })) {
			log.warn({ appId }, "Invalid app credentials");
			return c.json({ error: "Invalid app credentials" }, 401);
		}
	} catch (error) {
		log.error({ appId, err: serializeError(error as Error) }, "App secret validation error");
		return c.json({ error: "Authentication error" }, 500);
	}
	await next();
	return;
});

/** X-Nube-Service-Token: which app it belongs to. The token is not logged. */
export const serviceTokenMiddleware = createMiddleware<{ Variables: { serviceApp: { publicId: string } } }>(
	async (c, next): Promise<Response | undefined> => {
		const token = c.req.header("X-Nube-Service-Token");
		const app = token ? await appQueries.findByServiceToken(getDb(), token) : undefined;
		if (!app) return c.json({ error: "Unauthorized" }, 401);

		c.set("serviceApp", { publicId: app.public_id });
		await next();
		return;
	},
);
