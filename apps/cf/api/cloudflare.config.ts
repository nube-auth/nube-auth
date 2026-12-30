import { bindings, defineConfig, triggers } from "cf/config";
import { type NubeHosts, nubeHosts } from "../../../scripts/nube-hosts.mjs";
import { STAGING_COOKIE_NAMESPACE, STAGING_HOSTS } from "../staging.ts";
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
const urls = (hosts: NubeHosts | undefined) =>
	hosts
		? {
				GATEWAY_PUBLIC_URL: hosts.gateway,
				ADMIN_DASHBOARD_URL: hosts.admin,
				USER_DASHBOARD_URL: hosts.user,
				FRONTEND_URL: hosts.user,
				COOKIE_DOMAIN: `.${hosts.domain}`,
				ALLOWED_REDIRECT_ORIGINS: `${hosts.gateway},${hosts.admin},${hosts.user}`,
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
	const staging = mode === "staging";
	const production = mode === "production";
	const hosts = staging ? STAGING_HOSTS : production ? nubeHosts() : undefined;
	const text = Object.fromEntries(Object.entries(urls(hosts)).map(([key, value]) => [key, bindings.text(value)]));
	return {
		worker: {
			name: staging ? "nube-auth-api-staging" : "nube-auth-api",
			compatibilityDate: "2026-12-07",
			// Webhooks go to addresses app owners choose, so fetch must not reach this zone's origins directly.
			compatibilityFlags: ["global_fetch_strictly_public"],
			entrypoint,
			observability: {
				redactQueryString: true,
				logs: { enabled: true, headSamplingRate: 1, invocationLogs: true },
				traces: { enabled: true, headSamplingRate: staging ? 1 : 0.1 },
			},
			env: {
				DB: bindings.d1({
					name: staging ? "nube-auth-staging" : "nube-auth",
					id: staging ? process.env.NUBE_CF_STAGING_D1_ID : production ? undefined : LOCAL_D1_ID,
				}),
				// The gateway's per-minute presets (approximate, per Cloudflare location). The auth preset's
				// 5-minute window is kept in D1 instead; see src/gateway/middleware/rateLimit.ts.
				API_RATE_LIMIT: bindings.rateLimit({
					namespace: staging ? "2001" : "1001",
					simple: { limit: 100, period: 60 },
				}),
				PUBLIC_RATE_LIMIT: bindings.rateLimit({
					namespace: staging ? "2002" : "1002",
					simple: { limit: 1000, period: 60 },
				}),
				NODE_ENV: bindings.text(hosts ? "production" : "development"),
				...(staging && {
					COOKIE_NAMESPACE: bindings.text(STAGING_COOKIE_NAMESPACE),
					// Preserve the admin session limits used by staging before the migration.
					ADMIN_SESSION_TTL_SECONDS: bindings.text("86400"),
					ADMIN_INACTIVITY_TIMEOUT_SECONDS: bindings.text("21600"),
				}),
				...text,
				// Empty base URL = dry run: emails are logged, not sent.
				EMAIL_API_BASE_URL: bindings.text(
					staging ? (process.env.NUBE_CF_STAGING_EMAIL_API_BASE_URL ?? "") : "",
				),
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
				// Only the payment playground reads this key. Staging checkout uses the provider
				// config and webhook secret stored in D1.
				...(!staging && { STRIPE_SECRET_KEY: bindings.secret() }),
			},
			// One trigger drives the jobs table (retries and anything the immediate attempt missed), the
			// purges, and every ten minutes the provider-webhook rescue.
			triggers: [
				triggers.scheduled({ schedule: "* * * * *" }),
				...(staging
					? [
							triggers.fetch({
								pattern: `${new URL(STAGING_HOSTS.gateway).hostname}/*`,
								zone: STAGING_HOSTS.domain,
							}),
						]
					: []),
			],
		},
	};
});
