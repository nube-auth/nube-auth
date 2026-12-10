import { env } from "cloudflare:test";
import { describe, expect, it } from "vite-plus/test";
import { openSecret, protectSecret, sealSecret } from "../../../packages/db/src/secret-box.ts";
import fixture from "./fixtures/secret-box.json";

describe("runtime compatibility", () => {
	it("opens secrets sealed by today's Node code, unchanged", () => {
		expect(openSecret(fixture.sealed, fixture.kek)).toBe(fixture.plaintext);
		expect(protectSecret(fixture.plaintext, fixture.kek).hash).toBe(fixture.hash);
		const resealed = sealSecret("round trip", fixture.kek);
		expect(openSecret(resealed, fixture.kek)).toBe("round trip");
	});

	it("loads @nube-auth/shared (constants, logger) in the Workers runtime", async () => {
		const shared = await import("@nube-auth/shared");
		expect(shared.OTP_MAX_ATTEMPTS).toBe(3);
		expect(typeof shared.createLogger).toBe("function");
		shared.createLogger("compat-probe").info("logger works in workerd");
	});

	it("exposes only the declared bindings (no monorepo .env.local leakage)", () => {
		// The test runner adds its own __VITEST_POOL_WORKERS_* bindings; everything else must be declared.
		const ours = Object.keys(env).filter((k) => !k.startsWith("__VITEST_POOL_WORKERS_"));
		expect(ours.sort()).toEqual(
			[
				"AUTH_RATE_LIMIT",
				"DB",
				"EMAIL_API_BASE_URL",
				"EMAIL_API_KEY",
				"EMAIL_FROM",
				"OTP_PEPPER",
				"STRIPE_SECRET_KEY",
				"STRIPE_WEBHOOK_SECRET",
				"TEST_MIGRATIONS",
			].sort(),
		);
	});
});
