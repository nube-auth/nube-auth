import { parseSessionCookie } from "@nube-auth/auth";
import { type SessionEntitlements, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { ADMIN_INACTIVITY_TIMEOUT, ADMIN_SESSION_TTL, SESSION_TTL } from "../config/constants.ts";
import { env } from "../config/env.ts";
import { getDb, sessionQueries } from "../db/index.ts";
import { type SignedIn, sessionStore, TOUCH_INTERVAL_MS } from "../platform/app-sessions.ts";
import { createLogger } from "../platform/logger.ts";
import { ADMIN_SESSION_COOKIE, USER_SESSION_COOKIE } from "../utils/cookieNames.ts";

const log = createLogger("auth");

/** Who is calling. Only the middleware below sets it, from a session it has checked. */
export interface AuthContext {
	/** The user's row: handlers need no second lookup. */
	user: SignedIn["user"];
	/** The user's public id. */
	userId: string;
	email: string;
	name: string;
	/** The session token the request carried. */
	sessionId: string;
	/** The app the session is for, or 'admin-dashboard' / 'user-dashboard'. */
	appId: string;
	/** Public id of the sign-in behind the session: an identifier, never a credential. */
	coreSessionId: string;
	csrfToken: string | undefined;
	/** When this session last gave a good two-factor code. */
	twoFactorAt: number | undefined;
	/** When an admin session ends, however much it is used. */
	endsAt?: number;
	entitlements: SessionEntitlements;
}

declare module "hono" {
	interface ContextVariableMap {
		auth?: AuthContext;
	}
}

/** Paths that answer without a session, or check their own credentials. */
const isPublic = (path: string) =>
	["/health", "/live", "/ready", "/v1/payment/validate-promo", "/v1/payment/checkout-guest"].includes(path) ||
	["/v1/auth", "/v1/email", "/v1/payment/webhooks/", "/v1/app/", "/v1/s2s/"].some((prefix) =>
		path.startsWith(prefix),
	);

/**
 * The session behind a token, if it and the sign-in it rests on are still good. A sign-in that has
 * not been used for a while is extended, so an active user stays signed in.
 */
export async function findLiveSession(token: string): Promise<SignedIn | "unknown" | "ended"> {
	const found = await sessionStore.findSignedIn(token);
	if (!found) return "unknown";
	const { core } = found;
	const now = new Date();
	if (core.revoked_at || core.expires_at < now) return "ended";

	if (now.getTime() - core.last_seen_at.getTime() > env.SESSION_REFRESH_THRESHOLD_SECONDS * 1000) {
		const ttlSeconds = found.sessionTtlDays ? found.sessionTtlDays * 24 * 60 * 60 : env.CORE_SESSION_TTL_SECONDS;
		await sessionQueries.updateLastSeenAndExpiry(
			getDb(),
			core.id,
			now,
			new Date(now.getTime() + ttlSeconds * 1000),
		);
	}
	return found;
}

function authContext(token: string, { user, core, session }: SignedIn): AuthContext {
	return {
		user,
		userId: user.public_id,
		email: user.primary_email ?? "",
		name: user.name ?? "",
		sessionId: token,
		appId: session.appId,
		coreSessionId: core.public_id,
		csrfToken: session.metadata?.["csrfToken"] as string | undefined,
		twoFactorAt: session.metadata?.["twoFactorAt"] as number | undefined,
		entitlements: session.entitlements ?? {},
	};
}

/**
 * Two ways in:
 *  1. Bearer token, used by app clients (macOS app, CLI, browser extensions): the sessionToken from
 *     POST /v1/auth/token. It is the session token itself; only its hash is stored.
 *  2. Session cookie, used by the dashboards: the same token, signed, under a user or admin name.
 */
export const authMiddleware = createMiddleware(async (c: Context, next) => {
	const path = c.req.path;
	if (isPublic(path)) return next();

	const isAdminRoute = path.startsWith("/v1/admin");
	const authHeader = c.req.header("authorization");
	const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;

	// App tokens never reach admin routes: those need a browser session (SameSite, CSRF-protected).
	if (bearerToken && isAdminRoute) {
		return c.json({ error: "Admin routes require browser session authentication" }, 401);
	}

	let token = bearerToken;
	if (!token) {
		const cookie = getCookie(c, isAdminRoute ? ADMIN_SESSION_COOKIE : USER_SESSION_COOKIE);
		if (!cookie) return c.json({ error: "Unauthorized" }, 401);
		token = parseSessionCookie(cookie);
		if (!token) return c.json({ error: "Invalid session" }, 401);
	}

	try {
		const found = await findLiveSession(token);
		if (found === "unknown") return c.json({ error: bearerToken ? "Unauthorized" : "Session not found" }, 401);
		if (found === "ended") return c.json({ error: "Invalid session" }, 401);

		const { session } = found;
		const now = Date.now();
		const auth = authContext(token, found);
		const stale = now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS;

		if (isAdminRoute) {
			// Only these end after two hours, or an hour without use.
			if (session.appId !== "admin-dashboard") return c.json({ error: "Session not found" }, 401);
			const createdAt = session.metadata?.["createdAt"];
			const deadline = typeof createdAt === "number" ? createdAt + ADMIN_SESSION_TTL * 1000 : 0;
			if (now >= deadline) {
				return c.json({ error: "Admin session expired", code: "ADMIN_SESSION_EXPIRED" }, 401);
			}
			if (now >= session.lastSeenAt.getTime() + ADMIN_INACTIVITY_TIMEOUT * 1000) {
				return c.json(
					{ error: "Admin session expired due to inactivity", code: "ADMIN_INACTIVITY_TIMEOUT" },
					401,
				);
			}
			if (stale && !(await sessionStore.touchAdminSession(token, deadline, ADMIN_INACTIVITY_TIMEOUT))) {
				return c.json({ error: "Session not found" }, 401);
			}
			auth.endsAt = deadline;
		} else if (stale) {
			await sessionStore.touch(token, SESSION_TTL);
		}

		c.set("auth", auth);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Session check failed");
		// To the admin dashboard a 401 means signed out, and a failed check says nothing about that.
		if (isAdminRoute) return c.json({ error: "Could not check your session. Try again." }, 503);
		return c.json({ error: "Unauthorized" }, 401);
	}
	return next();
});

/** The caller, on a route that authMiddleware guards. */
export function getAuth(c: Context): AuthContext {
	const auth = c.get("auth");
	if (!auth) throw new Error("Auth context not found");
	return auth;
}
