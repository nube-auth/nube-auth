import { timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { createLogger } from "../platform/logger.ts";
import { CSRF_TOKEN_COOKIE } from "../utils/cookieNames.ts";

const log = createLogger("csrf");

function sameToken(left: string, right: string): boolean {
	const a = Buffer.from(left);
	const b = Buffer.from(right);
	return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Requests that change something must carry the session's CSRF token in a header as well as in its
 * cookie: another site can make the browser send cookies, but not read them. Runs after auth.
 */
export const csrfProtection = createMiddleware(async (c: Context, next) => {
	if (["GET", "HEAD", "OPTIONS"].includes(c.req.method)) return next();

	const header = c.req.header("X-Nube-CSRF-Token");
	if (!header) return c.json({ error: "CSRF token required" }, 403);
	const cookie = getCookie(c, CSRF_TOKEN_COOKIE);
	if (!cookie) return c.json({ error: "CSRF token invalid" }, 403);
	if (!sameToken(header, cookie)) return c.json({ error: "CSRF token mismatch" }, 403);

	const auth = c.get("auth");
	if (!auth) return c.json({ error: "Unauthorized" }, 401);
	if (!auth.csrfToken || !sameToken(header, auth.csrfToken)) {
		log.warn({ path: c.req.path, hasStoredToken: !!auth.csrfToken }, "CSRF token does not match session");
		return c.json({ error: "CSRF token invalid" }, 403);
	}
	return next();
});
