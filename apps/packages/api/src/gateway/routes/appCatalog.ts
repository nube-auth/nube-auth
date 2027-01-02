/**
 * App Catalog Routes — /v1/app/:appId/...
 *
 * Authenticated by the app secret. The rows are read by Core.
 */

import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { createLogger } from "../../platform/logger.ts";
import { coreClient } from "../lib/core-client";
import { appSecretMiddleware } from "../middleware/appSecret.js";

const log = createLogger("app-catalog-routes");
export const appCatalogRoutes = new Hono();

appCatalogRoutes.use("/:appId/*", appSecretMiddleware);

async function proxy(c: Context, path: string, failure: string, method: "GET" | "POST" = "GET") {
	try {
		const query = new URL(c.req.url).search;
		const body =
			method === "POST" ? ((await c.req.json().catch(() => ({}))) as Record<string, unknown>) : undefined;
		const result = await coreClient.edge<Record<string, unknown>>(method, `${path}${query}`, body);
		if (result.status >= 500) return c.json({ error: failure }, 500);
		return c.json(result.data, result.status as ContentfulStatusCode);
	} catch (error) {
		log.error({ err: serializeError(error as Error), path }, failure);
		return c.json({ error: failure }, 500);
	}
}

appCatalogRoutes.get("/:appId/plans", (c) =>
	proxy(c, `/v1/edge/apps/${encodeURIComponent(c.req.param("appId"))}/plans`, "Failed to get plans"),
);

appCatalogRoutes.get("/:appId/plans/:planId/prices", (c) =>
	proxy(
		c,
		`/v1/edge/apps/${encodeURIComponent(c.req.param("appId"))}/plans/${encodeURIComponent(c.req.param("planId"))}/prices`,
		"Failed to get prices",
	),
);

appCatalogRoutes.get("/:appId/users", (c) =>
	proxy(c, `/v1/edge/apps/${encodeURIComponent(c.req.param("appId"))}/users`, "Failed to list users"),
);

appCatalogRoutes.get("/:appId/users/:userId/license", (c) =>
	proxy(
		c,
		`/v1/edge/apps/${encodeURIComponent(c.req.param("appId"))}/users/${encodeURIComponent(c.req.param("userId"))}/license`,
		"Failed to get user license",
	),
);

const userPath = (c: Context) =>
	`/v1/edge/apps/${encodeURIComponent(c.req.param("appId") ?? "")}/users/${encodeURIComponent(c.req.param("userId") ?? "")}`;

// Every license the user holds (apps with multiple licenses hold one per subscription or purchase).
appCatalogRoutes.get("/:appId/users/:userId/licenses", (c) =>
	proxy(c, `${userPath(c)}/licenses`, "Failed to list user licenses"),
);

// Grant a license for a set number of days, with no payment (apps with multiple licenses only).
appCatalogRoutes.post("/:appId/users/:userId/licenses", (c) =>
	proxy(c, `${userPath(c)}/licenses`, "Failed to grant license", "POST"),
);

appCatalogRoutes.get("/:appId/users/:userId/subscriptions", (c) =>
	proxy(c, `${userPath(c)}/subscriptions`, "Failed to list user subscriptions"),
);

// Cancel or resume one subscription at the payment provider.
appCatalogRoutes.post("/:appId/users/:userId/subscriptions/:subscriptionId/cancel", (c) =>
	proxy(
		c,
		`${userPath(c)}/subscriptions/${encodeURIComponent(c.req.param("subscriptionId"))}/cancel`,
		"Failed to cancel subscription",
		"POST",
	),
);

appCatalogRoutes.post("/:appId/users/:userId/subscriptions/:subscriptionId/resume", (c) =>
	proxy(
		c,
		`${userPath(c)}/subscriptions/${encodeURIComponent(c.req.param("subscriptionId"))}/resume`,
		"Failed to resume subscription",
		"POST",
	),
);

appCatalogRoutes.get("/:appId/users/:userId", (c) =>
	proxy(
		c,
		`/v1/edge/apps/${encodeURIComponent(c.req.param("appId"))}/users/${encodeURIComponent(c.req.param("userId"))}`,
		"Failed to get user",
	),
);
