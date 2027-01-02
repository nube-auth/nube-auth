import { createHash } from "node:crypto";
import { parseSessionCookie } from "@nube-auth/auth";
import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { env } from "../../config/env.ts";
import { getDb, sessionQueries } from "../../db/index.ts";
import { sessionStore } from "../../platform/app-sessions.ts";
import { createLogger } from "../../platform/logger.ts";
import { takeOneTimeCode } from "../../platform/one-time-codes.ts";
import {
	ADMIN_SESSION_COOKIE,
	CSRF_TOKEN_COOKIE,
	LEGACY_SESSION_COOKIE,
	USER_SESSION_COOKIE,
} from "../../utils/cookieNames.ts";
import type { ExchangeCode } from "./app-session.ts";
import { inferAudience } from "./shared.ts";

const log = createLogger("login-routes");

export const loginRoutes = new Hono();

/** A cookie only goes away when it is cleared with the attributes it was set with, so try each form. */
function clearCookie(c: Context, name: string, httpOnly: boolean) {
	const base = { httpOnly, sameSite: "Lax", path: "/", maxAge: 0 } as const;
	if (env.COOKIE_DOMAIN) setCookie(c, name, "", { ...base, secure: true, domain: env.COOKIE_DOMAIN });
	setCookie(c, name, "", { ...base, secure: true });
	setCookie(c, name, "", { ...base, secure: false });
}

/** POST /v1/auth/logout — ends the session and the sign-in behind it */
loginRoutes.post("/logout", async (c: Context) => {
	try {
		const audience = inferAudience(c);
		const adminCookie = getCookie(c, ADMIN_SESSION_COOKIE);
		const userCookie = getCookie(c, USER_SESSION_COOKIE);
		const isAdmin = adminCookie ? true : userCookie ? false : audience === "admin";

		const token = parseSessionCookie(adminCookie || userCookie || "");
		if (token) {
			const found = await sessionStore.findSignedIn(token);
			await sessionStore.revokeAppSession(token);
			if (found && !found.core.revoked_at) await sessionQueries.revoke(getDb(), found.core.id);
		}

		clearCookie(c, isAdmin ? ADMIN_SESSION_COOKIE : USER_SESSION_COOKIE, true);
		clearCookie(c, CSRF_TOKEN_COOKIE, false);
		if (audience === "user") clearCookie(c, LEGACY_SESSION_COOKIE, true);
		return c.json({ message: "Logged out successfully" });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Logout error");
		return c.json({ error: "Failed to logout" }, 500);
	}
});

/**
 * POST /v1/auth/token
 *
 * Exchange the short-lived one-time code (delivered via ?code= in the OAuth
 * callback redirect) for the real session token.
 *
 * The code is single-use: the first successful exchange deletes it, so replaying
 * the same code always returns 400.
 *
 * Body:  { code: string, app_id: string }
 * Returns: { sessionToken: string, userId: string, appId: string }
 */
loginRoutes.post("/token", async (c: Context) => {
	try {
		const body = await c.req.json<{ code?: string; app_id?: string; code_verifier?: string }>();
		const { code, app_id, code_verifier } = body;

		if (!code || !app_id) {
			return c.json({ error: "code and app_id are required" }, 400);
		}

		// One DELETE ... RETURNING: prevents replay even under concurrent requests
		const exchangeData = await takeOneTimeCode<ExchangeCode>("exchange", code);

		if (!exchangeData) {
			return c.json({ error: "invalid_or_expired_code" }, 400);
		}

		if (exchangeData.appId !== app_id) {
			log.warn({ claimed_app_id: app_id, actual_app_id: exchangeData.appId }, "Token exchange app_id mismatch");
			return c.json({ error: "invalid_or_expired_code" }, 400);
		}

		// A sign-in started with a challenge can only be finished by whoever holds its verifier.
		if (exchangeData.codeChallenge) {
			if (!code_verifier) return c.json({ error: "code_verifier_required" }, 400);
			if (createHash("sha256").update(code_verifier).digest("base64url") !== exchangeData.codeChallenge) {
				log.warn({ appId: app_id }, "code_verifier does not match the challenge");
				return c.json({ error: "invalid_code_verifier" }, 400);
			}
		}

		// Resolve the userId from the stored session.
		const session = await sessionStore.getAppSession(exchangeData.sessionToken);
		if (!session) {
			log.error(
				{ sessionToken: `${exchangeData.sessionToken.substring(0, 8)}...` },
				"Session not found after code exchange",
			);
			return c.json({ error: "session_not_found" }, 500);
		}

		log.info({ userId: session.userId, appId: exchangeData.appId }, "Token exchange successful");
		return c.json({
			sessionToken: exchangeData.sessionToken,
			userId: session.userId,
			appId: exchangeData.appId,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Token exchange error");
		return c.json({ error: "internal_error" }, 500);
	}
});
