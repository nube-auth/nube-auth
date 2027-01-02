// The API's settings, read once at startup: Worker variables and secrets (nodejs_compat puts them
// in process.env) or the Node process's environment.

const YEAR = 365 * 24 * 60 * 60;

/** A whole number of seconds, or undefined when the variable is not set. */
function seconds(name: string, min = 60, max = 10 * YEAR): number | undefined {
	const raw = process.env[name];
	if (raw == null || raw.trim() === "") return undefined;
	const value = Number(raw);
	if (!Number.isInteger(value) || value < min || value > max) {
		throw new Error(`${name} must be an integer between ${min} and ${max}`);
	}
	return value;
}

function required(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`Missing required environment variable: ${name}`);
	return value;
}

const text = (name: string, fallback = "") => process.env[name] || fallback;

/** Lets environments that share a parent domain keep their cookies apart. */
function cookieNamespace(value: string): string {
	const trimmed = value.trim();
	const normalized = trimmed
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "-")
		.replace(/-{2,}/g, "-")
		.replace(/^[-_]+|[-_]+$/g, "");
	if (trimmed && !normalized) throw new Error("COOKIE_NAMESPACE must contain at least one alphanumeric character");
	return normalized;
}

const NODE_ENV = text("NODE_ENV", "production");

export const env = {
	NODE_ENV,
	IS_DEVELOPMENT: NODE_ENV === "development",

	/** This API's public address: sign-in callbacks, magic links and webhook URLs use it. */
	GATEWAY_PUBLIC_URL: text("GATEWAY_PUBLIC_URL", "http://localhost:8787"),
	ADMIN_DASHBOARD_URL: text("ADMIN_DASHBOARD_URL", "http://localhost:5174"),
	USER_DASHBOARD_URL: text("USER_DASHBOARD_URL", "http://localhost:5173"),
	FRONTEND_URL: text("FRONTEND_URL", "http://localhost:5173"),

	/**
	 * Empty means a host-only cookie; ".example.com" shares it across subdomains. Never default to a
	 * domain: browsers silently drop a cookie set for a domain the API is not on.
	 */
	COOKIE_DOMAIN: text("COOKIE_DOMAIN"),
	COOKIE_NAMESPACE: cookieNamespace(text("COOKIE_NAMESPACE")),

	/** Signs session cookies. */
	SESSION_SECRET: required("SESSION_SECRET"),
	/** Key for the OTP hash (crypto.ts hashOtp). Not stored in the database. */
	OTP_PEPPER: required("OTP_PEPPER"),
	GOOGLE_CLIENT_ID: required("GOOGLE_CLIENT_ID"),
	GOOGLE_CLIENT_SECRET: required("GOOGLE_CLIENT_SECRET"),
	GITHUB_CLIENT_ID: text("GITHUB_CLIENT_ID"),
	GITHUB_CLIENT_SECRET: text("GITHUB_CLIENT_SECRET"),
	/** Seals stored secrets (db/secret-box.ts reads it itself). Named here so a missing key stops the start. */
	PAYMENT_CONFIGS_KEY: required("PAYMENT_CONFIGS_KEY"),

	/** Empty means a dry run: emails are logged, not sent. */
	EMAIL_API_BASE_URL: text("EMAIL_API_BASE_URL"),
	EMAIL_API_KEY: required("EMAIL_API_KEY"),
	EMAIL_FROM: text("EMAIL_FROM", "noreply@localhost"),

	SESSION_TTL_SECONDS: seconds("SESSION_TTL_SECONDS"),
	CORE_SESSION_TTL_SECONDS: seconds("CORE_SESSION_TTL_SECONDS") ?? YEAR,
	SESSION_REFRESH_THRESHOLD_SECONDS: seconds("SESSION_REFRESH_THRESHOLD_SECONDS") ?? 30 * 24 * 60 * 60,
	ADMIN_SESSION_TTL_SECONDS: seconds("ADMIN_SESSION_TTL_SECONDS"),
	ADMIN_INACTIVITY_TIMEOUT_SECONDS: seconds("ADMIN_INACTIVITY_TIMEOUT_SECONDS"),
	EMAIL_CODE_TTL_SECONDS: seconds("EMAIL_CODE_TTL_SECONDS", 30, 24 * 60 * 60) ?? 600,
	OAUTH_STATE_TTL_SECONDS: seconds("OAUTH_STATE_TTL_SECONDS", 30, 24 * 60 * 60) ?? 600,

	/** Only the payment playground reads these. Checkout uses the configs stored per project. */
	STRIPE_SECRET_KEY: process.env["STRIPE_SECRET_KEY"],
	STRIPE_PUBLISHABLE_KEY: process.env["STRIPE_PUBLISHABLE_KEY"],
	DODO_API_KEY: process.env["DODO_API_KEY"],
	ENABLE_PAYMENT_PLAYGROUND: process.env["ENABLE_PAYMENT_PLAYGROUND"] === "true" || NODE_ENV === "development",
};

if (NODE_ENV === "production") {
	for (const key of ["ADMIN_DASHBOARD_URL", "USER_DASHBOARD_URL"] as const) {
		if (/localhost|127\.0\.0\.1/.test(env[key])) {
			throw new Error(`${key} must be set to a non-localhost URL in production`);
		}
	}
}
