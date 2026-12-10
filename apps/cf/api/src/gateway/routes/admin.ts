/**
 * Admin Routes
 * Passes admin requests to Core in-process, with the signed-in user and session attached.
 * Ported from apps/services/gateway/src/routes/admin.ts: no S2S token or CORE_URL, and the
 * request's own body is forwarded as it came.
 */

import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import type { StatusCode } from "hono/utils/http-status";
import { coreFetch } from "../../platform/core-bridge.ts";
import { createLogger } from "../../platform/logger.ts";
import { clientHeaders } from "../lib/client-info";
import { getAuth } from "../middleware/auth";

const log = createLogger("admin-routes");

export const adminRoutes = new Hono();

adminRoutes.all("/*", async (c: Context) => {
	try {
		const auth = getAuth(c);
		const method = c.req.method;

		const headers: Record<string, string> = {
			"X-Nube-User-Id": auth.userId,
			"X-Nube-Session-Id": auth.coreSessionId || "",
			...clientHeaders(c),
		};
		const projectId = c.req.header("x-nube-project-id");
		if (projectId) headers["X-Nube-Project-Id"] = projectId;

		let body: string | undefined;
		if (["POST", "PUT", "PATCH"].includes(method)) {
			const text = await c.req.text();
			if (text) {
				body = text;
				headers["Content-Type"] = "application/json";
			}
		}

		const url = new URL(c.req.url);
		const response = await coreFetch(`${url.pathname}${url.search}`, {
			method,
			headers,
			...(body === undefined ? {} : { body }),
		});

		// Core's answers are JSON; pass the status and body through.
		return c.newResponse(await response.text(), response.status as StatusCode, {
			"content-type": response.headers.get("content-type") ?? "application/json",
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Admin proxy error");
		return c.json({ error: "Internal server error" }, 500);
	}
});
