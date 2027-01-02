/**
 * License Routes (public)
 * Proxy to Core service for license validation by native macOS clients.
 * No user session required — licenseId is used as the lookup key.
 * The server (Core) is the sole source of truth for plan/feature data.
 */

import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { corePingpong } from "../../platform/core-bridge.ts";
import { createLogger } from "../../platform/logger.ts";
import { clientHeaders } from "../lib/client-info";
import { getAuth } from "../middleware/auth";

const log = createLogger("license-routes");

export const licenseRoutes = new Hono();

/**
 * GET /v1/license/check?licenseId=lic_xxx&appId=app_xxx&deviceId=<IOPlatformUUID>
 *
 * Public endpoint — no auth cookie required.
 * Rate limited at the middleware level in index.ts.
 * Calls core's /v1/license/check in-process.
 *
 * On success, Core returns:
 *   { valid: true, license: { licenseId, plan: { slug, name, features }, validUntil } }
 * On failure:
 *   { valid: false, reason: "<reason_string>" }
 */
licenseRoutes.get("/check", async (c: Context) => {
	const licenseId = c.req.query("licenseId");
	const appId = c.req.query("appId");
	const deviceId = c.req.query("deviceId");

	if (!licenseId || !appId || !deviceId) {
		return c.json({ valid: false, reason: "missing_params" }, 400);
	}

	try {
		const query = new URLSearchParams({ licenseId, appId, deviceId });
		const response = await corePingpong(`/v1/license/check?${query}`, {
			method: "GET",
			headers: clientHeaders(c),
		});

		return c.json(response.data, response.status as ContentfulStatusCode);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "License check proxy error");
		return c.json({ valid: false, reason: "service_unavailable" }, 502);
	}
});

/**
 * GET /v1/license/:appId
 *
 * Returns the license for the authenticated user in the context of the given app.
 * Requires a valid Bearer token or session cookie (audience=app sessions).
 */
licenseRoutes.get("/:appId", async (c: Context) => {
	try {
		const appId = c.req.param("appId");
		if (!appId) return c.json({ error: "Not found" }, 404);
		const auth = getAuth(c);

		const response = await corePingpong(`/v1/license/for-user?${new URLSearchParams({ appId })}`, {
			method: "GET",
			headers: {
				"X-Nube-User-Id": auth.userId,
				"X-Nube-Session-Id": auth.coreSessionId || "",
			},
		});
		return c.json(response.data, response.status as ContentfulStatusCode);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get license error");
		return c.json({ error: "Failed to get license" }, 500);
	}
});
