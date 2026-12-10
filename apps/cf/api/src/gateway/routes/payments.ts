/**
 * Payment Routes (ported from apps/services/gateway/src/routes/payments.ts)
 * Call core's billing routes in-process.
 * Webhook route is unauthenticated (providers send webhooks directly).
 * Checkout and other routes require authentication.
 */

import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { corePingpong } from "../../platform/core-bridge.ts";
import { createLogger } from "../../platform/logger.ts";
import { clientHeaders } from "../lib/client-info";
import { getAuth } from "../middleware/auth";
import { s2sAuthMiddleware } from "../middleware/s2s";

const log = createLogger("payment-routes");

export const paymentsRoutes = new Hono<{ Variables: { s2sApp: { publicId: string } } }>();

/**
 * Build the headers to forward to core for webhook signature verification.
 */
function buildWebhookForwardHeaders(c: Context): Record<string, string> {
	const forwardHeaders: Record<string, string> = {
		"Content-Type": c.req.header("content-type") || "application/json",
		...clientHeaders(c),
	};
	const signatureHeaders = [
		"webhook-id",
		"webhook-signature",
		"webhook-timestamp", // Dodo / Standard Webhooks
		"stripe-signature",
		"x-signature",
		"x-webhook-signature",
		"paddle-signature",
	];
	for (const header of signatureHeaders) {
		const value = c.req.header(header);
		if (value) forwardHeaders[header] = value;
	}
	return forwardHeaders;
}

/**
 * POST /v1/payment/webhooks/:provider/:configId
 * Config-scoped webhook — skips the "try all configs" loop on core.
 * configId is the payment_provider_configs.public_id (CFG0...).
 */
paymentsRoutes.post("/webhooks/:provider/:configId", async (c: Context) => {
	try {
		const provider = c.req.param("provider");
		const configId = c.req.param("configId");
		if (!provider || !configId) return c.json({ error: "Missing webhook target" }, 400);
		const rawBody = await c.req.text();
		const corePath = `/v1/billing/webhooks/${encodeURIComponent(provider)}/${encodeURIComponent(configId)}`;

		const response = await corePingpong(corePath, {
			method: "POST",
			headers: buildWebhookForwardHeaders(c),
			body: rawBody,
		});

		return c.json(response.data, response.status as ContentfulStatusCode);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Webhook proxy error");
		return c.json({ error: "Webhook delivery failed" }, 502);
	}
});

/**
 * POST /v1/payment/webhooks/:provider
 * Webhook endpoint — no auth required. Forward raw body + headers to core.
 */
paymentsRoutes.post("/webhooks/:provider", async (c: Context) => {
	try {
		const provider = c.req.param("provider");
		if (!provider) return c.json({ error: "Missing webhook provider" }, 400);
		const rawBody = await c.req.text();
		const corePath = `/v1/billing/webhooks/${encodeURIComponent(provider)}`;

		const response = await corePingpong(corePath, {
			method: "POST",
			headers: buildWebhookForwardHeaders(c),
			body: rawBody,
		});

		return c.json(response.data, response.status as ContentfulStatusCode);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Webhook proxy error");
		return c.json({ error: "Webhook delivery failed" }, 502);
	}
});

/**
 * POST /v1/payment/validate-promo
 * Public endpoint — no auth required. Used by native apps to validate a promo
 * code before opening the browser for the OAuth+checkout flow.
 */
paymentsRoutes.post("/validate-promo", async (c: Context) => {
	try {
		const body = await c.req.json();
		const response = await corePingpong("/v1/billing/validate-promo", {
			method: "POST",
			headers: { "Content-Type": "application/json", ...clientHeaders(c) },
			body,
		});

		return c.json(response.data, response.status as ContentfulStatusCode);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "validate-promo proxy error");
		return c.json({ error: "Service unavailable" }, 502);
	}
});

/**
 * POST /v1/payment/checkout-guest
 * Guest checkout for an app's backend, authenticated by the app's service token.
 * No user session required. appId is always the token's app.
 * Accepts: { email, name, priceId, appId, promoCode?, successUrl, cancelUrl }
 * Returns: { checkoutUrl }
 */
paymentsRoutes.post("/checkout-guest", s2sAuthMiddleware, async (c: Context) => {
	try {
		const body = await c.req.json();
		if (!body || typeof body !== "object" || Array.isArray(body)) {
			return c.json({ error: "Invalid request body" }, 400);
		}
		// The checkout is for the app the service token belongs to, whatever the body names.
		const { publicId } = c.get("s2sApp");

		const response = await corePingpong("/v1/billing/checkout/checkout-guest", {
			method: "POST",
			headers: { "Content-Type": "application/json", ...clientHeaders(c) },
			body: { ...body, appId: publicId },
		});

		return c.json(response.data, response.status as ContentfulStatusCode);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "checkout-guest proxy error");
		return c.json({ error: "Payment service unavailable" }, 502);
	}
});

/**
 * Proxy all other payment routes to Core service with authentication.
 */
paymentsRoutes.all("/*", async (c: Context) => {
	try {
		const method = c.req.method;
		const path = c.req.path;

		// validate-promo is a public endpoint — no auth required.
		// Guard here as a safety net in case the dedicated POST route above doesn't match.
		if (path.endsWith("/validate-promo") && method === "POST") {
			const body = await c.req.json();
			const response = await corePingpong("/v1/billing/validate-promo", {
				method: "POST",
				headers: { "Content-Type": "application/json", ...clientHeaders(c) },
				body,
			});
			return c.json(response.data, response.status as ContentfulStatusCode);
		}

		const auth = getAuth(c);

		// Map /v1/payment/* → /v1/billing/*
		const corePath = path.replace("/v1/payment", "/v1/billing");

		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			...clientHeaders(c),
			"X-Nube-User-Id": auth.userId,
			"X-Nube-Session-Id": auth.coreSessionId || "",
		};

		let body: unknown;
		if (["POST", "PUT", "PATCH"].includes(method)) {
			try {
				body = await c.req.json();
			} catch {
				// No body or invalid JSON
			}
		}

		// Checkout security: always stamp userId and customerEmail from the authenticated
		// session so callers cannot claim a different identity. appId is left to the
		// caller (needed for cases where the web dashboard triggers checkout on behalf
		// of a specific app).
		if (
			method === "POST" &&
			path.endsWith("/checkout") &&
			body &&
			typeof body === "object" &&
			!Array.isArray(body)
		) {
			const checkoutBody = body as Record<string, unknown>;
			checkoutBody["userId"] = auth.userId;
			checkoutBody["customerEmail"] = auth.email;
		}

		const queryString = c.req.url.split("?")[1];
		const response = await corePingpong(queryString ? `${corePath}?${queryString}` : corePath, {
			method,
			headers,
			...(body ? { body } : {}),
		});

		return c.json(response.data, response.status as ContentfulStatusCode);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Payment proxy error");
		return c.json({ error: "Payment service unavailable" }, 502);
	}
});
