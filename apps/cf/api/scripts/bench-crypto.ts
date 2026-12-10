/**
 * Rough CPU cost of the auth hot paths, run under Node on a dev machine. Production Workers CPUs
 * differ, so read these as orders of magnitude next to the Free plan's 10 ms per request.
 * Run: pnpm exec tsx scripts/bench-crypto.ts
 */
import { pbkdf2Sync, randomBytes } from "node:crypto";
import Stripe from "stripe";
import { openSecret } from "../../../packages/db/src/secret-box.ts";
import { hashOtp, otpMatches } from "../src/crypto.ts";
import fixture from "../test/fixtures/secret-box.json" with { type: "json" };

async function median(label: string, runs: number, fn: () => unknown | Promise<unknown>) {
	const times: number[] = [];
	for (let i = 0; i < runs; i++) {
		const start = performance.now();
		await fn();
		times.push(performance.now() - start);
	}
	times.sort((a, b) => a - b);
	console.log(`${label.padEnd(52)} ${(times[Math.floor(runs / 2)] ?? 0).toFixed(3).padStart(8)} ms`);
}

const salt = randomBytes(16);
const stripe = new Stripe("sk_test_bench", { httpClient: Stripe.createFetchHttpClient() });
const provider = Stripe.createSubtleCryptoProvider();
const body = JSON.stringify({
	id: "evt_bench",
	object: "event",
	type: "checkout.session.completed",
	data: { object: {} },
});
const header = await stripe.webhooks.generateTestHeaderStringAsync({
	payload: body,
	secret: "whsec_bench",
	cryptoProvider: provider,
});
const stored = await hashOtp("pepper", "a@b.co", "123456");

await median("OTP today: PBKDF2-SHA256, 100k rounds", 20, () => pbkdf2Sync("123456", salt, 100_000, 64, "sha256"));
await median("OTP spike: HMAC-SHA256 hash", 200, () => hashOtp("pepper", "a@b.co", "123456"));
await median("OTP spike: HMAC-SHA256 verify", 200, () => otpMatches("pepper", "a@b.co", "123456", stored));
await median("secret-box open (AES-256-GCM envelope)", 200, () => openSecret(fixture.sealed, fixture.kek));
await median("Stripe webhook verify (async, WebCrypto)", 200, () =>
	stripe.webhooks.constructEventAsync(body, header, "whsec_bench", undefined, provider),
);
await median("unused shared/encryption: PBKDF2-SHA512, 100k", 20, () => pbkdf2Sync("x", salt, 100_000, 32, "sha512"));
