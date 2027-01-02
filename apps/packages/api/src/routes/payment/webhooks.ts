/**
 * Webhook Routes
 *
 * Handles webhook events from payment providers
 * - POST /v1/payment/webhooks/:provider - Receive webhook events
 */

import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { logRejectedWebhook, receiveWebhook, scopedEventId, verifyWebhook } from "../../billing/index.ts";
import { getClientIp } from "../../platform/client-info.ts";
import { createLogger } from "../../platform/logger.ts";
import { requiredParam } from "../../utils/route-param.ts";

const log = createLogger("webhook-routes");
/** Same limit for a declared length, a streamed body and the stored copy. */
export const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;
const STORED_WEBHOOK_HEADERS = [
	"content-type",
	"user-agent",
	"stripe-signature",
	"webhook-id",
	"webhook-signature",
	"webhook-timestamp",
];

export const webhookRoutes = new Hono();

// Rate limiting: app.ts applies the api preset to /v1/payment/*.

/**
 * Shared handler for both /:provider and /:provider/:configId routes.
 */
async function handleIncomingWebhook(c: Context, configPublicId?: string) {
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
			signature = c.req.header("stripe-signature") ?? "";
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
		if (provider !== "stripe" && provider !== "dodo") {
			log.warn({ provider }, "Invalid provider in webhook");
			return c.json({ error: "Invalid provider" }, 400);
		}

		const headers: Record<string, string> = {};
		for (const name of STORED_WEBHOOK_HEADERS) {
			const value = c.req.header(name);
			if (value) headers[name] = value.slice(0, 512);
		}
		const received = { provider, headers, signature, ipAddress: getClientIp(c) ?? "unknown" };

		const { event, config } = await verifyWebhook({ provider, rawBody, signature, configPublicId });
		if (!event || !config) {
			log.warn({ provider, configPublicId }, "Webhook signature does not match");
			if (config) {
				await logRejectedWebhook({
					...received,
					providerConfigId: config.id,
					eventType: `${provider}.rejected`,
				});
			}
			// The provider shows this as failed and sends the event again later.
			return c.json({ error: "Invalid signature" }, 400);
		}

		await receiveWebhook(
			{ ...received, providerConfigId: config.id, eventType: event.type, body: JSON.parse(rawBody) },
			scopedEventId(event.id, config.public_id),
		);

		log.info({ provider, eventType: event.type, configId: config.public_id }, "Webhook queued for processing");
		return c.json({ success: true, message: "Webhook received and queued" }, 200);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Webhook processing error");
		// Return 500 so providers know to retry — a 200 would silently swallow the failure
		return c.json({ error: "Processing error" }, 500);
	}
}

/**
 * POST /v1/payment/webhooks/:provider/:configId
 * Config-scoped webhook — pins verification to a specific payment_provider_config (CFG0...).
 */
webhookRoutes.post("/:provider/:configId", (c: Context) => handleIncomingWebhook(c, requiredParam(c, "configId")));

/**
 * POST /v1/payment/webhooks/:provider
 * Receive webhook from payment provider
 */
webhookRoutes.post("/:provider", (c: Context) => handleIncomingWebhook(c));
