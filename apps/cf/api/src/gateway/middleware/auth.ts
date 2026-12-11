import { parseSessionCookie } from "@nube-auth/auth";
import type { SessionEntitlements } from "@nube-auth/shared";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { sessionStore } from "../../platform/app-sessions.ts";
import { ADMIN_INACTIVITY_TIMEOUT, ADMIN_SESSION_TTL, SESSION_TTL } from "../config/constants";
import { coreClient } from "../lib/core-client";
import { ADMIN_SESSION_COOKIE, USER_SESSION_COOKIE } from "../utils/cookieNames";
import { loggers, serializeError } from "../utils/logger";

/**
 * Auth context with user and session info
 */
export interface AuthContext {
	userId: string;
	email: string;
	name: string;
	sessionId: string;
	appSessionId?: string;
	appId?: string;
	coreSessionId: string;
	entitlements: SessionEntitlements;
}

/**
 * Middleware to extract and validate session cookie OR Bearer token.
 *
 * Two auth paths:
 *  1. Bearer token  — used by app clients (macOS app, CLI, browser extensions).
 *     The sessionToken from POST /v1/auth/token is sent as:
 *       Authorization: Bearer <sessionToken>
 *     It is the session token itself (app_sessions stores its hash), no cookie signing needed.
 *
 *  2. Session cookie — used by browser-based user/admin sessions.
 *     Cookie name: env-scoped user/admin session cookies.
 */
export const authMiddleware = createMiddleware(async (c: Context, next) => {
	// Skip auth for public routes
	const publicRoutes = ["/health", "/live", "/ready", "/v1/auth/login", "/v1/auth/logout", "/v1/debug"];
	if (
		publicRoutes.includes(c.req.path) ||
		c.req.path.startsWith("/v1/auth") ||
		c.req.path.startsWith("/v1/debug") ||
		c.req.path.startsWith("/v1/email") ||
		c.req.path.startsWith("/v1/payment/webhooks/") ||
		c.req.path === "/v1/payment/validate-promo" ||
		c.req.path === "/v1/payment/checkout-guest" ||
		c.req.path.startsWith("/v1/app/") ||
		c.req.path.startsWith("/v1/s2s/")
	) {
		return next();
	}

	const isAdminRoute = c.req.path.startsWith("/v1/admin");

	// --- Bearer token path (audience=app sessions) ---
	const authHeader = c.req.header("authorization");
	const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;

	// audience=app Bearer tokens must never access admin routes.
	// Admin operations require a browser-based session cookie (SameSite, CSRF-protected).
	if (bearerToken && isAdminRoute) {
		return c.json({ error: "Admin routes require browser session authentication" }, 401);
	}

	if (bearerToken) {
		try {
			const appSession = await sessionStore.getAppSession(bearerToken);

			if (!appSession) {
				return c.json({ error: "Unauthorized" }, 401);
			}

			const coreSessionId = appSession.metadata?.["coreSessionId"] as string | undefined;
			if (!coreSessionId) {
				return c.json({ error: "Invalid session" }, 401);
			}

			// Rolling TTL refresh
			await sessionStore.touch(bearerToken, SESSION_TTL);

			const coreSession = await coreClient.exchangeSession(coreSessionId);
			if (!coreSession) {
				return c.json({ error: "Invalid session" }, 401);
			}

			const auth: AuthContext = {
				userId: coreSession.userId,
				email: coreSession.email,
				name: coreSession.name,
				sessionId: bearerToken,
				appSessionId: bearerToken,
				appId: appSession.appId,
				coreSessionId,
				entitlements: appSession.entitlements ?? {},
			};

			c.set("auth", auth);
			return next();
		} catch (error) {
			loggers.auth.error({ err: serializeError(error as Error) }, "Bearer token auth error");
			return c.json({ error: "Unauthorized" }, 401);
		}
	}

	// --- Cookie path (browser user/admin sessions) ---
	const cookieName = isAdminRoute ? ADMIN_SESSION_COOKIE : USER_SESSION_COOKIE;
	const cookieValue = getCookie(c, cookieName);

	if (!cookieValue) {
		loggers.auth.warn(
			{
				path: c.req.path,
				cookieName,
				hasCookieHeader: Boolean(c.req.header("cookie")),
				isAdminRoute,
			},
			"No cookie found - returning 401",
		);
		return c.json({ error: "Unauthorized" }, 401);
	}

	try {
		// Parse and verify signed session cookie
		const sessionId = parseSessionCookie(cookieValue);

		if (!sessionId) {
			loggers.auth.error(
				{
					cookieLength: cookieValue?.length,
				},
				"Failed to parse session cookie - returning 401",
			);
			return c.json({ error: "Invalid session" }, 401);
		}

		// Check that the app session exists and has not expired
		const appSession = await sessionStore.getAppSession(sessionId);

		if (!appSession) {
			loggers.auth.error(
				{
					sessionId: `${sessionId.substring(0, 8)}...`,
					message: "Session exists in cookie but not in app_sessions - may be expired or invalid",
				},
				"App session not found - returning 401",
			);
			return c.json({ error: "Session not found" }, 401);
		}

		// Get session metadata
		const coreSessionId = appSession.metadata?.["coreSessionId"] as string | undefined;

		if (!coreSessionId) {
			loggers.auth.error(
				{
					sessionId: `${sessionId.substring(0, 8)}...`,
					metadata: appSession.metadata,
					message: "Core session ID missing from metadata",
				},
				"Core session ID not found in metadata - returning 401",
			);
			return c.json({ error: "Core session not found" }, 401);
		}

		// Get user info from Core using Core session ID
		const coreSession = await coreClient.exchangeSession(coreSessionId);

		if (!coreSession) {
			loggers.auth.error(
				{
					coreSessionId: `${coreSessionId.substring(0, 8)}...`,
					message: "Core session exchange returned null",
				},
				"Core session invalid - returning 401",
			);
			return c.json({ error: "Invalid session" }, 401);
		}

		if (isAdminRoute && appSession.appId === "admin-dashboard") {
			const createdAt = appSession.metadata?.["createdAt"];
			const lastActivityAt = appSession.metadata?.["lastActivityAt"];
			const now = Date.now();
			const absoluteExpiry = typeof createdAt === "number" ? createdAt + ADMIN_SESSION_TTL * 1000 : 0;
			if (now >= absoluteExpiry) {
				return c.json({ error: "Admin session expired", code: "ADMIN_SESSION_EXPIRED" }, 401);
			}
			if (typeof lastActivityAt === "number" && now >= lastActivityAt + ADMIN_INACTIVITY_TIMEOUT * 1000) {
				return c.json(
					{ error: "Admin session expired due to inactivity", code: "ADMIN_INACTIVITY_TIMEOUT" },
					401,
				);
			}

			if (!(await sessionStore.touchAdminSession(sessionId, absoluteExpiry, ADMIN_INACTIVITY_TIMEOUT))) {
				return c.json({ error: "Session not found" }, 401);
			}
		} else {
			await sessionStore.touch(sessionId, SESSION_TTL);
		}

		// Store auth context in Hono context
		const auth: AuthContext = {
			userId: coreSession.userId,
			email: coreSession.email,
			name: coreSession.name,
			sessionId,
			appSessionId: sessionId,
			appId: appSession.appId,
			coreSessionId,
			entitlements: appSession.entitlements ?? {},
		};

		c.set("auth", auth);
		return next();
	} catch (error) {
		loggers.auth.error({ err: serializeError(error as Error) }, "Auth middleware error");
		return c.json({ error: "Unauthorized" }, 401);
	}
});

/**
 * Get auth context from request
 */
export function getAuth(c: Context): AuthContext {
	const auth = c.get("auth");
	if (!auth) {
		throw new Error("Auth context not found");
	}
	return auth as AuthContext;
}
