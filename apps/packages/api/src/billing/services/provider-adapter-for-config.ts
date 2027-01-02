/**
 * Build the payment adapter for a stored provider configuration, so a subscription can be
 * changed at the provider that bills it.
 */

import type { Database } from "../../db/index.ts";
import { paymentProviderConfigQueries, readSealedSecret } from "../../db/index.ts";
import { createProviderAdapter } from "../adapters/factory.js";
import type { PaymentProviderAdapter } from "../adapters/types.js";
import { decryptProviderCredentials } from "../encryption.js";

export async function adapterForProviderConfig(
	db: Database,
	providerConfigId: number,
): Promise<PaymentProviderAdapter> {
	const config = await paymentProviderConfigQueries.findByInternalId_(db, providerConfigId);
	if (!config) throw new Error(`Payment provider configuration ${providerConfigId} not found`);

	const credentials: Record<string, unknown> = decryptProviderCredentials(config);
	if (config.provider === "dodo") {
		credentials["environment"] = config.environment === "production" ? "live_mode" : "test_mode";
		credentials["webhookSecret"] = readSealedSecret(config.webhook_secret_enc);
	}
	return createProviderAdapter(config.provider, credentials);
}
