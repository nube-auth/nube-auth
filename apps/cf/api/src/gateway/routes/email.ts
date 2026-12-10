import crypto from "node:crypto";
import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { sessionStore } from "../../platform/app-sessions.ts";
import { corePingpong } from "../../platform/core-bridge.ts";
import { createLogger } from "../../platform/logger.ts";
import { putOneTimeCode } from "../../platform/one-time-codes.ts";
import { EXCHANGE_CODE_TTL, SESSION_ID_BYTES, SESSION_TTL } from "../config/constants";
import { env } from "../config/env";
import { clientHeaders, clientIp as getClientIp } from "../lib/client-info";

const log = createLogger("email-routes");

export const emailRoutes = new Hono();

/**
 * POST /v1/email/start
 * Request OTP + magic link via email
 */
emailRoutes.post("/start", async (c: Context) => {
	try {
		const body = await c.req.json<{
			email?: string;
			name?: string;
			appId?: string;
			redirectUrl?: string;
		}>();

		if (!body.appId) {
			return c.json({ error: "appId is required" }, 400);
		}

		const response = await corePingpong("/v1/email/start", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-Nube-Gateway-Url": env.GATEWAY_PUBLIC_URL,
				...clientHeaders(c),
			},
			body,
		});

		return c.json(response.data, response.status as ContentfulStatusCode);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Email start proxy error");
		return c.json({ error: "Email service unavailable" }, 502);
	}
});

/**
 * POST /v1/email/verify
 * Verify OTP, create app session and exchange code
 */
emailRoutes.post("/verify", async (c: Context) => {
	try {
		const body = await c.req.json<{
			email?: string;
			otp?: string;
			appId?: string;
			name?: string;
		}>();

		if (!body.appId) {
			return c.json({ error: "appId is required" }, 400);
		}

		const response = await corePingpong("/v1/email/verify", {
			method: "POST",
			headers: { "Content-Type": "application/json", ...clientHeaders(c) },
			body,
		});

		if (!response.ok()) {
			return c.json(response.data, response.status as ContentfulStatusCode);
		}

		const data = response.data as {
			sessionId: string;
			userId: string;
			email: string;
		};

		const targetAppId = body.appId;
		const ipAddress = getClientIp(c);
		const userAgent = c.req.header("user-agent") || "unknown";

		// Create Gateway App Session
		const appSessionToken = crypto.randomBytes(SESSION_ID_BYTES).toString("hex");
		await sessionStore.setAppSession(appSessionToken, data.userId, targetAppId, SESSION_TTL, {
			coreSessionId: data.sessionId,
			sessionType: "app",
			createdAt: Date.now(),
			lastActivityAt: Date.now(),
			ipAddress,
			userAgent,
		});

		// Create single-use exchange code
		const exchangeCode = crypto.randomBytes(SESSION_ID_BYTES).toString("hex");
		await putOneTimeCode(
			"exchange",
			exchangeCode,
			{ sessionToken: appSessionToken, appId: targetAppId },
			EXCHANGE_CODE_TTL,
		);

		return c.json({
			sessionToken: appSessionToken,
			exchangeCode,
			userId: data.userId,
			email: data.email,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Email verify proxy error");
		return c.json({ error: "Verification service unavailable" }, 502);
	}
});

/**
 * GET /v1/email/magic
 * Handle magic link click: verify token, create app session, and redirect with code
 */
emailRoutes.get("/magic", async (c: Context) => {
	// The link carries only the token. Where the code goes is the redirectUrl Core stored and
	// checked against the app's registered URIs; a redirectUrl in the query is never used, or
	// anyone could add one to a genuine link and receive the code.
	const token = c.req.query("token");

	if (!token) {
		return c.json({ error: "Missing token" }, 400);
	}

	try {
		const response = await corePingpong("/v1/email/verify-magic", {
			method: "POST",
			headers: { "Content-Type": "application/json", ...clientHeaders(c) },
			body: { token },
		});

		if (!response.ok()) {
			const fallbackRedirect = env.FRONTEND_URL;
			if (fallbackRedirect) {
				const delim = fallbackRedirect.includes("?") ? "&" : "?";
				return c.redirect(`${fallbackRedirect}${delim}error=invalid_magic_link`);
			}
			return c.json(response.data, response.status as ContentfulStatusCode);
		}

		const data = response.data as {
			sessionId: string;
			userId: string;
			email: string;
			appId: string;
			redirectUrl?: string;
		};

		if (!data.appId) {
			return c.json({ error: "Missing appId in session" }, 400);
		}

		const targetAppId = data.appId;
		const ipAddress = getClientIp(c);
		const userAgent = c.req.header("user-agent") || "unknown";

		// Create Gateway App Session
		const appSessionToken = crypto.randomBytes(SESSION_ID_BYTES).toString("hex");
		await sessionStore.setAppSession(appSessionToken, data.userId, targetAppId, SESSION_TTL, {
			coreSessionId: data.sessionId,
			sessionType: "app",
			createdAt: Date.now(),
			lastActivityAt: Date.now(),
			ipAddress,
			userAgent,
		});

		// Create single-use exchange code
		const exchangeCode = crypto.randomBytes(SESSION_ID_BYTES).toString("hex");
		await putOneTimeCode(
			"exchange",
			exchangeCode,
			{ sessionToken: appSessionToken, appId: targetAppId },
			EXCHANGE_CODE_TTL,
		);

		const targetRedirect = data.redirectUrl || env.FRONTEND_URL;
		const delim = targetRedirect.includes("?") ? "&" : "?";
		return c.redirect(`${targetRedirect}${delim}code=${exchangeCode}`);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Magic link handler error");
		return c.json({ error: "Magic link service unavailable" }, 502);
	}
});
