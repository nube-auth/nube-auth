/**
 * Webhook Routes
 *
 * Handles webhook events from payment providers
 * - POST /v1/billing/webhooks/:provider - Receive webhook events
 */

import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { WebhookLoggingService } from "../../../../billing/index.ts";
import { enqueueWebhookProcessing } from "../../../../platform/background.ts";
import { createLogger } from "../../../../platform/logger.ts";
import { getClientIp } from "../../../middleware/client-info.ts";
import { requiredParam } from "../../../utils/route-param.js";

const log = createLogger("webhook-routes");
const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;
const STORED_WEBHOOK_HEADERS = [
	"content-type",
	"user-agent",
	"stripe-signature",
	"webhook-id",
	"webhook-signature",
	"webhook-timestamp",
	"x-signature",
	"x-webhook-signature",
	"paddle-signature",
];

export const webhookRoutes = new Hono();

// Rate limiting: the gateway's api preset (100 per minute per IP and path) covers /v1/payment/*,
// the only way in. Core's own Redis limiter of the same size is gone.

/**
 * Shared handler for both /:provider and /:provider/:configId routes.
 */
async function handleIncomingWebhook(c: Context, providerConfigPublicId?: string) {
	try {
		const provider = requiredParam(c, "provider");

		// Get signature from various header formats used by different providers
		// For Dodo: pack Standard Webhooks headers (webhook-id, webhook-signature, webhook-timestamp) as JSON
		let signature: string;
		if (provider === "dodo") {
			signature = JSON.stringify({
				"webhook-id": c.req.header("webhook-id") ?? "",
				"webhook-signature": c.req.header("webhook-signature") ?? "",
				"webhook-timestamp": c.req.header("webhook-timestamp") ?? "",
			});
		} else {
			signature =
				c.req.header("stripe-signature") || // Stripe
				c.req.header("x-signature") || // LemonSqueezy
				c.req.header("x-webhook-signature") || // Generic
				c.req.header("paddle-signature") || // Paddle
				"";
		}

		if (!signature || signature === '{"webhook-id":"","webhook-signature":"","webhook-timestamp":""}') {
			log.warn({ provider }, "Webhook received without signature");
			return c.json({ error: "Missing signature" }, 400);
		}

		const declaredLength = Number(c.req.header("content-length") ?? "0");
		if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BODY_BYTES) {
			return c.json({ error: "Webhook body is too large" }, 413);
		}

		const rawBody = await c.req.text();
		if (Buffer.byteLength(rawBody) > MAX_WEBHOOK_BODY_BYTES) {
			return c.json({ error: "Webhook body is too large" }, 413);
		}
		const parsedBody = safeParseWebhookBody(rawBody);
		const eventType = extractEventType(provider, parsedBody);

		// Get client IP address for logging and fraud detection
		const ipAddress = getClientIp(c) ?? "unknown";
		const requestHeaders: Record<string, string> = {};
		for (const name of STORED_WEBHOOK_HEADERS) {
			const value = c.req.header(name);
			if (value) requestHeaders[name] = value.slice(0, 512);
		}

		// Validate provider
		const validProviders = ["stripe", "lemon_squeezy", "lemon-squeezy", "lemonsqueezy", "dodo", "paddle"];
		if (!validProviders.includes(provider)) {
			log.warn({ provider }, "Invalid provider in webhook");
			return c.json({ error: "Invalid provider" }, 400);
		}

		// Normalize provider name
		let normalizedProvider: "stripe" | "lemon_squeezy" | "dodo" | "paddle";
		if (provider === "lemon-squeezy" || provider === "lemonsqueezy") {
			normalizedProvider = "lemon_squeezy";
		} else {
			normalizedProvider = provider as "stripe" | "lemon_squeezy" | "dodo" | "paddle";
		}

		// Extract the provider's canonical event ID at ingress so the unique
		// (provider, event_id) constraint in webhook_logs can deduplicate replays.
		// For Dodo, the Standard Webhooks spec uses the webhook-id header as the canonical ID.
		const dodoEventId = provider === "dodo" ? c.req.header("webhook-id") : null;
		const eventId = dodoEventId ?? extractEventId(provider, parsedBody);

		// Store every incoming webhook first for full ingress audit trail.
		const webhookLogId = await WebhookLoggingService.createWebhookLog({
			provider: normalizedProvider,
			eventType,
			...(eventId != null ? { eventId } : {}),
			requestBody: parsedBody,
			requestHeaders,
			signature,
			ipAddress,
			metadata: {
				stage: "ingress",
				routeProvider: provider,
				...(providerConfigPublicId ? { providerConfigPublicId } : {}),
			},
		});

		// Enqueue webhook processing (async)
		await enqueueWebhookProcessing(
			normalizedProvider,
			rawBody,
			signature,
			ipAddress,
			webhookLogId > 0 ? webhookLogId : undefined,
			providerConfigPublicId,
			{ fromProvider: true },
		);

		log.info(
			{
				provider: normalizedProvider,
				ipAddress,
				webhookLogId,
				...(providerConfigPublicId ? { providerConfigPublicId } : {}),
			},
			"Webhook queued for processing",
		);

		// Return 200 immediately to acknowledge receipt
		return c.json({ success: true, message: "Webhook received and queued" }, 200);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Webhook processing error");
		// Return 500 so providers know to retry — a 200 would silently swallow the failure
		return c.json({ error: "Processing error" }, 500);
	}
}

/**
 * POST /v1/billing/webhooks/:provider/:configId
 * Config-scoped webhook — pins verification to a specific payment_provider_config (CFG0...).
 */
webhookRoutes.post("/:provider/:configId", (c: Context) => handleIncomingWebhook(c, requiredParam(c, "configId")));

/**
 * POST /v1/billing/webhooks/:provider
 * Receive webhook from payment provider
 */
webhookRoutes.post("/:provider", (c: Context) => handleIncomingWebhook(c));

/**
 * Get client IP address from request headers
 */
function safeParseWebhookBody(rawBody: string): unknown {
	try {
		return JSON.parse(rawBody);
	} catch {
		return { rawBody };
	}
}

function extractEventType(provider: string, payload: unknown): string {
	if (!payload || typeof payload !== "object") {
		return `${provider}.incoming`;
	}

	const body = payload as Record<string, unknown>;

	if (provider === "dodo" || provider === "stripe" || provider === "paddle") {
		if (typeof body["type"] === "string") return body["type"];
	}

	if (provider === "lemon_squeezy" || provider === "lemon-squeezy" || provider === "lemonsqueezy") {
		if (typeof body["meta"] === "object" && body["meta"] != null) {
			const meta = body["meta"] as Record<string, unknown>;
			if (typeof meta["event_name"] === "string") return meta["event_name"];
		}
	}

	return `${provider}.incoming`;
}

/**
 * Extract the provider's canonical event ID from the payload.
 * Used at ingress to populate webhook_logs.event_id so the unique
 * (provider, event_id) constraint can prevent duplicate processing.
 */
function extractEventId(provider: string, payload: unknown): string | null {
	if (!payload || typeof payload !== "object") return null;
	const body = payload as Record<string, unknown>;

	// Stripe: top-level "id" field (e.g. "evt_xxx")
	if (provider === "stripe") {
		if (typeof body["id"] === "string") return body["id"];
	}

	// Dodo: top-level "id" field — prefer header webhook-id but we don't have it here;
	// fall back to body id if available
	if (provider === "dodo") {
		if (typeof body["id"] === "string") return body["id"];
	}

	// LemonSqueezy: meta.webhook_id
	if (provider === "lemon_squeezy" || provider === "lemon-squeezy" || provider === "lemonsqueezy") {
		if (typeof body["meta"] === "object" && body["meta"] != null) {
			const meta = body["meta"] as Record<string, unknown>;
			if (typeof meta["webhook_id"] === "string") return meta["webhook_id"];
		}
	}

	return null;
}
