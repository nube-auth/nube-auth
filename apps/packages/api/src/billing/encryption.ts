/**
 * Payment provider credentials are stored as one enc1 envelope value (see db/secret-box.ts).
 * The webhook signing secret lives in its own column, so it is never part of this value.
 */

import { openSecret, sealSecret } from "../db/secret-box.ts";

/** Open a provider config's sealed API credentials. */
export function decryptProviderCredentials(config: { credentials: string }, kekHex?: string): Record<string, string> {
	const parsed = JSON.parse(openSecret(config.credentials, kekHex)) as Record<string, string>;
	delete parsed["webhookSecret"];
	return parsed;
}

/** Seal provider API credentials as one enc1 value. */
export function encryptProviderCredentials(credentials: Record<string, unknown>, kekHex?: string): { sealed: string } {
	const copy = { ...credentials };
	delete copy["webhookSecret"];
	return { sealed: sealSecret(JSON.stringify(copy), kekHex) };
}
