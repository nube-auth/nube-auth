/** The payment adapter for a stored provider configuration. */

import type { payment_provider_configs } from "#runtime/schema.ts";
import type { Database } from "../../db/index.ts";
import { paymentProviderConfigQueries, readSealedSecret } from "../../db/index.ts";
import { createProviderAdapter } from "../adapters/factory.ts";
import type { PaymentProviderAdapter } from "../adapters/types.ts";
import { decryptProviderCredentials } from "../encryption.ts";

type ProviderConfig = typeof payment_provider_configs.$inferSelect;

/** Throws when the stored credentials cannot be opened. */
export function adapterForConfig(config: ProviderConfig): PaymentProviderAdapter {
	return createProviderAdapter(config.provider, {
		...decryptProviderCredentials(config),
		...webhookSettings(config),
	});
}

/** The signing secret is in its own column, not with the API credentials. */
export function webhookSettings(config: ProviderConfig) {
	const webhookSecret = readSealedSecret(config.webhook_secret_enc);
	return {
		...(webhookSecret ? { webhookSecret } : {}),
		...(config.provider === "dodo"
			? { environment: config.environment === "production" ? "live_mode" : "test_mode" }
			: {}),
	};
}

export async function adapterForProviderConfig(
	db: Database,
	providerConfigId: number,
): Promise<PaymentProviderAdapter> {
	const config = await paymentProviderConfigQueries.findByInternalId_(db, providerConfigId);
	if (!config) throw new Error(`Payment provider configuration ${providerConfigId} not found`);
	return adapterForConfig(config);
}
