/**
 * Incoming payment events: checking who sent one, and processing it later from the log.
 */

import { serializeError } from "@nube-auth/shared";
import type { payment_provider_configs } from "#runtime/schema.ts";
import { getDb, paymentProviderConfigQueries, webhookLogQueries } from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";
import { createProviderAdapter } from "../adapters/index.ts";
import type { PaymentProviderAdapter, WebhookEvent } from "../adapters/types.ts";
import { adapterForConfig, webhookSettings } from "./provider-adapter-for-config.ts";
import { isVerified } from "./webhook-logging.ts";
import { processWebhookEvent } from "./webhook-processor.ts";

const log = createLogger("webhook-handler");

type ProviderConfig = typeof payment_provider_configs.$inferSelect;

function webhookAdapter(config: ProviderConfig): PaymentProviderAdapter {
	try {
		return adapterForConfig(config);
	} catch (error) {
		// Dodo's events hold everything we need, so they work even when the API key cannot be opened.
		if (config.provider !== "dodo") throw error;
		log.warn({ configId: config.public_id }, "Credentials cannot be opened, using only the signing secret");
		return createProviderAdapter("dodo", { apiKey: "webhooks-only", ...webhookSettings(config) });
	}
}

/**
 * The event, and the payment account that signed it. No event when no account did. With a config id
 * only that account is tried; without one, every active account of the provider.
 */
export async function verifyWebhook(params: {
	provider: string;
	rawBody: string;
	signature: string;
	configPublicId?: string | undefined;
}): Promise<{ event: WebhookEvent | null; config: ProviderConfig | undefined }> {
	const db = getDb();
	const named = params.configPublicId
		? await paymentProviderConfigQueries.findByPublicId(db, params.configPublicId)
		: undefined;
	const configs = params.configPublicId
		? named
			? [named]
			: []
		: await paymentProviderConfigQueries.findActiveByProvider(db, params.provider);

	for (const config of configs) {
		if (config.provider !== params.provider) continue;
		try {
			const event = await webhookAdapter(config).verifyWebhook(params.signature, params.rawBody);
			if (event) return { event, config };
		} catch (error) {
			log.warn({ err: serializeError(error as Error), configId: config.public_id }, "Could not check a webhook");
		}
	}
	return { event: null, config: named };
}

/** Job "billing.webhook". Throws when it should be tried again. */
export async function processWebhook(webhookLogId: number): Promise<void> {
	const db = getDb();
	const entry = await webhookLogQueries.findByInternalId_(db, webhookLogId);
	if (!entry || !isVerified(entry) || entry.provider_config_id === null) {
		throw new Error("No verified webhook with this id");
	}
	if (entry.status === "completed" || entry.status === "skipped") return;

	const started = new Date();
	await webhookLogQueries.update(db, entry.id, { status: "processing", processing_started_at: started });
	const finish = async (outcome: Parameters<typeof webhookLogQueries.update>[2]) => {
		const now = new Date();
		await webhookLogQueries.update(db, entry.id, {
			...outcome,
			processing_completed_at: now,
			processing_duration_ms: now.getTime() - started.getTime(),
		});
	};

	try {
		const config = await paymentProviderConfigQueries.findByInternalId_(db, entry.provider_config_id);
		if (!config) throw new Error("The payment account no longer exists");

		const { data } = entry.request_body as { data: unknown };
		const paymentDetails = await webhookAdapter(config).extractPaymentDetails({
			id: entry.event_id ?? "",
			type: entry.event_type,
			data: config.provider === "stripe" ? (data as { object: unknown }).object : data,
		});
		if (!paymentDetails) {
			await finish({ status: "skipped", notes: `Nothing to do for event type: ${entry.event_type}` });
			return;
		}

		await processWebhookEvent({
			paymentDetails,
			providerConfigId: config.id,
			provider: config.provider,
			eventType: entry.event_type,
		});
		await finish({ status: "completed", error_message: null, error_stack: null });
	} catch (error) {
		const { message, stack } = error as Error;
		await finish({ status: "failed", error_message: message, error_stack: stack ?? null });
		throw error;
	}
}
