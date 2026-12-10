import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

/**
 * Local-only D1 id. `cf d1 migrations apply --local` only accepts an id, and the real database
 * doesn't exist until the first deploy creates it. Replace with the real id once it does.
 */
const LOCAL_D1_ID = "00000000-0000-4000-8000-00000000d1d1";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "nube-auth-api",
		compatibilityDate: "2026-12-07",
		entrypoint,
		env: {
			DB: bindings.d1(mode === "production" ? { name: "nube-auth" } : { name: "nube-auth", id: LOCAL_D1_ID }),
			// Abuse limit per email on the OTP endpoints (approximate, per location).
			AUTH_RATE_LIMIT: bindings.rateLimit({ namespace: "1001", simple: { limit: 20, period: 60 } }),
			// Empty base URL = dry run: emails are logged, not sent.
			EMAIL_API_BASE_URL: bindings.text(""),
			EMAIL_FROM: bindings.text("Nube Auth <noreply@nubeauth.com>"),
			EMAIL_API_KEY: bindings.secret(),
			OTP_PEPPER: bindings.secret(),
			STRIPE_SECRET_KEY: bindings.secret(),
			STRIPE_WEBHOOK_SECRET: bindings.secret(),
		},
		// One trigger drives the jobs table: retries and anything the immediate attempt missed.
		triggers: [triggers.scheduled({ schedule: "* * * * *" })],
	},
}));
