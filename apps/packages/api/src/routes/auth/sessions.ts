import { parseSessionCookie } from "@nube-auth/auth";
import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { findLiveSession } from "../../middleware/auth.ts";
import { sessionHandle, sessionStore } from "../../platform/app-sessions.ts";
import { createLogger } from "../../platform/logger.ts";
import { ADMIN_SESSION_COOKIE, USER_SESSION_COOKIE } from "../../utils/cookieNames.ts";
import { inferAudience } from "./shared.ts";

const log = createLogger("session-routes");

export const sessionRoutes = new Hono();

/** The live session in a cookie, or null. */
async function cookieSession(c: Context, name: string) {
	const token = parseSessionCookie(getCookie(c, name) ?? "");
	if (!token) return null;
	const found = await findLiveSession(token);
	return typeof found === "string" ? null : { token, ...found };
}

/**
 * GET /v1/auth/status
 * Whether the browser is signed in to the dashboard it asks for. Only that dashboard's cookie counts:
 * being signed in to one says nothing about the other.
 */
sessionRoutes.get("/status", async (c: Context) => {
	const signedOut = () => c.json({ error: "Unauthorized", loggedIn: false }, 401);
	try {
		const audience = inferAudience(c);
		const found = await cookieSession(c, audience === "admin" ? ADMIN_SESSION_COOKIE : USER_SESSION_COOKIE);
		if (!found) return signedOut();

		const sessionType = found.session.metadata?.["sessionType"];
		if (sessionType && sessionType !== audience) {
			log.warn({ audience, sessionType }, "Session type mismatch with audience");
			return signedOut();
		}
		const { user } = found;
		return c.json({
			loggedIn: true,
			user: { id: user.public_id, email: user.primary_email, name: user.name },
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Status check error");
		return signedOut();
	}
});

/** Whoever is signed in to either dashboard. */
const anySession = async (c: Context) =>
	(await cookieSession(c, ADMIN_SESSION_COOKIE)) ?? (await cookieSession(c, USER_SESSION_COOKIE));

const hasCookie = (c: Context) => Boolean(getCookie(c, ADMIN_SESSION_COOKIE) || getCookie(c, USER_SESSION_COOKIE));

/**
 * GET /v1/auth/sessions
 * The user's active sessions. Each `id` is an opaque handle that DELETE accepts; it cannot be used as
 * a session token.
 */
sessionRoutes.get("/sessions", async (c: Context) => {
	try {
		if (!hasCookie(c)) return c.json({ error: "Not authenticated" }, 401);
		const current = await anySession(c);
		if (!current) return c.json({ error: "Invalid session" }, 401);

		const userSessions = await sessionStore.getUserSessions(current.user.public_id);
		const currentToken = parseSessionCookie(
			getCookie(c, USER_SESSION_COOKIE) || getCookie(c, ADMIN_SESSION_COOKIE) || "",
		);
		const currentHandle = currentToken ? sessionHandle(currentToken) : undefined;

		return c.json({
			sessions: userSessions
				.map(({ id, sessionData }) => {
					const metadata = sessionData.metadata ?? {};
					return {
						id,
						appId: sessionData.appId,
						createdAt: (metadata["createdAt"] as number) || Date.now(),
						lastActivity: sessionData.lastSeenAt.getTime(),
						isCurrentSession: id === currentHandle,
						ipAddress: (metadata["ipAddress"] as string) || null,
						userAgent: (metadata["userAgent"] as string) || null,
					};
				})
				.sort((a, b) => b.lastActivity - a.lastActivity),
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Sessions list error");
		return c.json({ error: "Failed to list sessions" }, 500);
	}
});

/** DELETE /v1/auth/sessions/:sessionId — ends one of the user's own sessions, by its handle */
sessionRoutes.delete("/sessions/:sessionId", async (c: Context) => {
	try {
		const handle = c.req.param("sessionId");
		if (!handle) return c.json({ error: "Session not found" }, 404);
		if (!hasCookie(c)) return c.json({ error: "Not authenticated" }, 401);
		const current = await anySession(c);
		if (!current) return c.json({ error: "Invalid session" }, 401);

		const target = await sessionStore.getAppSessionByHandle(handle);
		if (!target) return c.json({ error: "Session not found" }, 404);
		if (target.userId !== current.user.public_id) {
			return c.json({ error: "Cannot revoke other users' sessions" }, 403);
		}
		if (handle === sessionHandle(current.token)) {
			return c.json({ error: "Use /logout endpoint to revoke current session" }, 400);
		}

		await sessionStore.revokeAppSessionByHandle(handle);
		return c.json({ message: "Session revoked successfully" });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Session revocation error");
		return c.json({ error: "Failed to revoke session" }, 500);
	}
});
