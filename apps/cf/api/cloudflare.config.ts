import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

/**
 * Local-only D1 id. `cf d1 migrations apply --local` only accepts an id, and the real database
 * doesn't exist until the first deploy creates it. Replace with the real id once it does.
 */
const LOCAL_D1_ID = "00000000-0000-4000-8000-00000000d1d1";

/**
 * Public URLs per mode. Production uses the hostnames the web Worker serves. Nothing points at
 * this Worker until cutover, so check COOKIE_DOMAIN and ALLOWED_REDIRECT_ORIGINS against the
 * Railway settings then.
 */
const urls = (production: boolean) =>
	production
		? {
				GATEWAY_PUBLIC_URL: "https://api.nubeauth.com",
				ADMIN_DASHBOARD_URL: "https://manage.nubeauth.com",
				USER_DASHBOARD_URL: "https://me.nubeauth.com",
				FRONTEND_URL: "https://me.nubeauth.com",
				COOKIE_DOMAIN: ".nubeauth.com",
				ALLOWED_REDIRECT_ORIGINS: "https://manage.nubeauth.com,https://me.nubeauth.com",
			}
		: {
				GATEWAY_PUBLIC_URL: "http://localhost:8787",
				ADMIN_DASHBOARD_URL: "http://localhost:5174",
				USER_DASHBOARD_URL: "http://localhost:5173",
				FRONTEND_URL: "http://localhost:5173",
				COOKIE_DOMAIN: "",
				ALLOWED_REDIRECT_ORIGINS: "http://localhost:8787,http://localhost:5173,http://localhost:5174",
			};

export default defineConfig(({ mode }) => {
	const production = mode === "production";
	const text = Object.fromEntries(
		Object.entries(urls(production)).map(([key, value]) => [key, bindings.text(value)]),
	);
	return {
		worker: {
			name: "nube-auth-api",
			compatibilityDate: "2026-12-07",
			entrypoint,
			env: {
				DB: bindings.d1(production ? { name: "nube-auth" } : { name: "nube-auth", id: LOCAL_D1_ID }),
				// The gateway's per-minute presets (approximate, per Cloudflare location). The auth preset's
				// 5-minute window is kept in D1 instead; see src/gateway/middleware/rateLimit.ts.
				API_RATE_LIMIT: bindings.rateLimit({ namespace: "1001", simple: { limit: 100, period: 60 } }),
				PUBLIC_RATE_LIMIT: bindings.rateLimit({ namespace: "1002", simple: { limit: 1000, period: 60 } }),
				NODE_ENV: bindings.text(production ? "production" : "development"),
				...text,
				// Empty base URL = dry run: emails are logged, not sent.
				EMAIL_API_BASE_URL: bindings.text(""),
				EMAIL_FROM: bindings.text("Nube Auth <noreply@nubeauth.com>"),
				EMAIL_API_KEY: bindings.secret(),
				OTP_PEPPER: bindings.secret(),
				// Signs session cookies.
				SESSION_SECRET: bindings.secret(),
				GOOGLE_CLIENT_ID: bindings.secret(),
				GOOGLE_CLIENT_SECRET: bindings.secret(),
				GITHUB_CLIENT_ID: bindings.secret(),
				GITHUB_CLIENT_SECRET: bindings.secret(),
				// 32-byte hex key that seals stored secrets (webhook signing secrets, provider credentials).
				PAYMENT_CONFIGS_KEY: bindings.secret(),
				// Only the payment playground reads it (to tell test keys from live ones). Provider
				// credentials and webhook secrets are stored per provider config, sealed in D1.
				STRIPE_SECRET_KEY: bindings.secret(),
			},
			// One trigger drives the jobs table (retries and anything the immediate attempt missed), the
			// purges, and every ten minutes the provider-webhook rescue.
			triggers: [triggers.scheduled({ schedule: "* * * * *" })],
		},
	};
});
