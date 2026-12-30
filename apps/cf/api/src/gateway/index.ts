// Ported from apps/services/gateway/src/index.ts: the same middleware chain, as a Hono app the
// Worker's fetch handler calls (src/index.ts) instead of a Node server.
//
// /v1/debug, which was development-only, is not ported.

import { configureSessionSecret } from "@nube-auth/auth";
import { resolveAllowedOrigin, serializeError } from "@nube-auth/shared";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { getDb, sql } from "../db/index.ts";
import { createLogger } from "../platform/logger.ts";
import { env } from "./config/env";
import { getClientSecretHash } from "./lib/appClientSecret";
import { getAppSecuritySettings } from "./lib/appSecuritySettings";
import { presentedSecretMatches } from "./lib/secret-match";
import { allowedHostsMiddleware } from "./middleware/allowedHosts";
import { appResolverMiddleware } from "./middleware/appResolver";
import { authMiddleware } from "./middleware/auth";
import { csrfProtection } from "./middleware/csrf";
import { httpLogger } from "./middleware/logger";
import { rateLimitPresets } from "./middleware/rateLimit";
import { s2sAuthMiddleware } from "./middleware/s2s";
import { adminRoutes } from "./routes/admin";
import { appCatalogRoutes } from "./routes/appCatalog";
import { authRoutes } from "./routes/auth";
import { emailRoutes } from "./routes/email";
import { licenseRoutes } from "./routes/license";
import { meRoutes } from "./routes/me";
import { paymentsRoutes } from "./routes/payments";
import { s2sRoutes } from "./routes/s2s";

// Configure session secret before any auth operations
configureSessionSecret(env.SESSION_SECRET);

const log = createLogger("gateway");
const app = new Hono();

// CORS configuration for cross-subdomain requests with credentials
// Build allowed origins dynamically from env vars so staging/production work without code changes
const allowedOrigins = [env.USER_DASHBOARD_URL, env.ADMIN_DASHBOARD_URL, env.FRONTEND_URL].filter(
	(origin): origin is string => Boolean(origin),
);

function getAllowedOriginOrNull(origin: string): string | null {
	let serviceHostname = "";
	try {
		serviceHostname = new URL(env.GATEWAY_PUBLIC_URL).hostname;
	} catch {
		serviceHostname = "";
	}
	return resolveAllowedOrigin({
		origin,
		serviceHostname,
		explicitOrigins: allowedOrigins,
		allowLocalhost: env.IS_DEVELOPMENT,
	});
}

// Security headers middleware
app.use(
	"*",
	secureHeaders({
		contentSecurityPolicy: {
			defaultSrc: ["'self'"],
			scriptSrc: ["'self'", "'unsafe-inline'"],
			styleSrc: ["'self'", "'unsafe-inline'"],
			imgSrc: ["'self'", "data:", "https:"],
			connectSrc: ["'self'", env.GATEWAY_PUBLIC_URL],
			fontSrc: ["'self'"],
			objectSrc: ["'none'"],
			mediaSrc: ["'self'"],
			frameSrc: ["'none'"],
		},
		strictTransportSecurity: "max-age=31536000; includeSubDomains",
		xFrameOptions: "DENY",
		xContentTypeOptions: "nosniff",
		referrerPolicy: "strict-origin-when-cross-origin",
		permissionsPolicy: {
			camera: ["none"],
			microphone: ["none"],
			geolocation: ["none"],
		},
	}),
);

const CORS_ALLOW_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const CORS_ALLOW_HEADERS =
	"Content-Type, Authorization, X-Nube-Service-Token, X-Nube-CSRF-Token, X-Nube-S2S-Token, X-Nube-Project-Id";

function originMatchesPattern(origin: string, pattern: string): boolean {
	// Bare wildcard — allow any origin (we still echo the exact origin,
	// not "*", so credentials: "include" keeps working).
	if (pattern === "*") return true;
	if (pattern === origin) return true;
	if (pattern.startsWith("*.")) {
		const domain = pattern.slice(2);
		return origin.endsWith(`.${domain}`) || origin === `https://${domain}` || origin === `http://${domain}`;
	}
	return false;
}

// Resolve app ID from query param (?app=), X-App-ID header, or hostname.
// Must run before CORS so per-app origin lookups have appId in context.
app.use("*", appResolverMiddleware);

// Trusted-backend validation — checks X-Nube-App-Secret against the app's
// stored clientSecret. When valid, marks the
// request as trustedBackend in context, which counts it per app with higher limits.
// This enables a Cloudflare WAF bypass rule: requests carrying a valid secret
// skip Bot Management, allowing server-side calls from Vercel to go through.
app.use("*", async (c, next) => {
	const secretHeader = c.req.header("x-nube-app-secret");
	if (secretHeader) {
		const appId = (c as any).get("appId") as string | undefined;
		if (appId) {
			try {
				const stored = await getClientSecretHash(appId);
				if (stored.hash && stored.isActive && presentedSecretMatches(secretHeader, stored)) {
					(c as any).set("trustedBackend", true);
					log.debug({ appId }, "Trusted backend authenticated via app secret");
				}
			} catch (error) {
				// Non-fatal — request proceeds without trustedBackend privileges
				log.warn(
					{ err: error instanceof Error ? error.message : String(error), appId },
					"App secret validation error",
				);
			}
		}
	}
	return next();
});

// CORS — supports both hardcoded gateway origins and per-app origins stored in the DB.
// Per-app lookup requires the app_id to be resolved by appResolverMiddleware first
// (query param ?app=<id> or X-App-ID header). The NubeAuth client passes ?app= on
// /v1/auth/token so the OPTIONS preflight (which has no body) is also resolved correctly.
app.use("*", async (c, next) => {
	const origin = c.req.header("origin");

	// Same-origin requests have no Origin header — allow them through.
	if (!origin) return next();

	const setHeaders = (allowedOrigin: string) => {
		c.header("Access-Control-Allow-Origin", allowedOrigin);
		c.header("Access-Control-Allow-Credentials", "true");
		c.header("Access-Control-Allow-Methods", CORS_ALLOW_METHODS);
		c.header("Access-Control-Allow-Headers", CORS_ALLOW_HEADERS);
		c.header("Access-Control-Expose-Headers", "Set-Cookie");
		c.header("Access-Control-Max-Age", "86400");
	};

	// Fast path: hardcoded + gateway-subdomain origins.
	const fastAllowed = getAllowedOriginOrNull(origin);
	if (fastAllowed) {
		setHeaders(fastAllowed);
		if (c.req.method === "OPTIONS") return c.body(null, 204);
		return next();
	}

	// Slow path: look up the app's CORS origins.
	// appResolverMiddleware must have already run and set appId in context.
	// An app's origins never apply to the admin API, which only the dashboards call.
	const appId = (c as any).get("appId") as string | undefined;
	if (appId && !c.req.path.startsWith("/v1/admin")) {
		try {
			const settings = await getAppSecuritySettings(appId);
			const corsOrigins = settings?.corsOrigins ?? [];
			if (corsOrigins.some((p) => originMatchesPattern(origin, p))) {
				setHeaders(origin);
				if (c.req.method === "OPTIONS") return c.body(null, 204);
				return next();
			}
		} catch (error) {
			log.error({ err: error, appId }, "CORS: failed to look up app origins");
		}
	}

	// Origin not allowed — reject preflight silently, let POST through without
	// CORS headers so the browser blocks it on its end (standard behavior).
	if (c.req.method === "OPTIONS") return c.body(null, 204);
	return next();
});

// Allowed Hosts — server-side enforcement of per-app allowedHosts on auth/me routes.
// Complements CORS by validating the caller's hostname even for non-browser clients.
// Skipped when app has no allowedHosts configured (opt-in).
app.use("*", allowedHostsMiddleware);

// HTTP request logging
app.use("*", httpLogger(log));

// Auth middleware (applies to protected routes)
app.use("*", authMiddleware);

// CSRF Protection for admin routes (state-changing operations)
// This validates the CSRF token from cookie matches the header
app.use("/v1/admin/*", csrfProtection);

// Rate limiting
// Apply generous rate limiting to status check (read-only, frequently called)
app.use("/v1/auth/status", rateLimitPresets.public);

// Apply strict rate limiting to the other auth endpoints. The wildcard also matches status.
app.use("/v1/auth/*", (c, next) => (c.req.path === "/v1/auth/status" ? next() : rateLimitPresets.auth(c, next)));

// Apply standard rate limiting to API endpoints
app.use("/v1/admin/*", rateLimitPresets.api);
app.use("/v1/me/*", rateLimitPresets.api);
app.use("/v1/payment/*", rateLimitPresets.api);
app.use("/v1/license/*", rateLimitPresets.api);
app.use("/v1/app/*", rateLimitPresets.api);
app.use("/v1/email/*", rateLimitPresets.auth);

// Routes
app.route("/v1/auth", authRoutes);
app.route("/v1/email", emailRoutes);
app.route("/v1/me", meRoutes);
app.route("/v1/admin", adminRoutes);
app.route("/v1/app", appCatalogRoutes);
app.route("/v1/payment", paymentsRoutes);
app.route("/v1/license", licenseRoutes);
// S2S routes — protected by X-Nube-Service-Token header
app.use("/v1/s2s/*", s2sAuthMiddleware);
app.route("/v1/s2s", s2sRoutes);

// Core runs in-process, so the only dependency to check is D1.
async function databaseReady(): Promise<boolean> {
	try {
		await getDb().run(sql`select 1`);
		return true;
	} catch (error) {
		log.warn({ err: serializeError(error as Error) }, "Database check failed");
		return false;
	}
}

async function dependencySnapshot() {
	const databaseOk = await databaseReady();
	return {
		ready: databaseOk,
		body: {
			service: "gateway",
			database: databaseOk ? "ok" : "unreachable",
			timestamp: new Date().toISOString(),
		},
	};
}

app.get("/live", (c) => c.json({ service: "gateway", status: "live", timestamp: new Date().toISOString() }));
app.get("/ready", async (c) => {
	const snapshot = await dependencySnapshot();
	return c.json({ ...snapshot.body, status: snapshot.ready ? "ok" : "starting" }, snapshot.ready ? 200 : 503);
});
app.get("/health", async (c) => {
	const snapshot = await dependencySnapshot();
	return c.json({ ...snapshot.body, status: snapshot.ready ? "ok" : "starting" });
});

// 404
app.notFound((c) => {
	log.warn({ path: c.req.path, method: c.req.method }, "Route not found");
	return c.json({ error: "Not found" }, 404);
});

// Error handler with production sanitization
app.onError((err, c) => {
	const isProduction = env.NODE_ENV === "production";

	// Log the full error internally
	log.error(
		{
			err: serializeError(err),
			path: c.req.path,
			method: c.req.method,
		},
		"Unhandled error",
	);

	// Sanitize error message for production
	const errorMessage = isProduction ? "Internal server error" : err.message || "Internal server error";

	return c.json({ error: errorMessage }, 500);
});

export const gatewayApp = app;
export { log };
