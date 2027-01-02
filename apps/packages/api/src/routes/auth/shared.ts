import type { Context } from "hono";
import { env } from "../../config/env.ts";

function safeParseUrl(value: string | undefined): URL | null {
	if (!value) return null;
	try {
		return new URL(value);
	} catch {
		return null;
	}
}

export function inferAudience(c: Context): "user" | "admin" {
	const audience = c.req.query("audience");
	if (audience === "admin") return "admin";
	if (audience === "user") return "user";

	const originOrReferer = c.req.header("origin") || c.req.header("referer") || "";
	const requestHost = safeParseUrl(originOrReferer)?.host || "";

	const adminHost = safeParseUrl(env.ADMIN_DASHBOARD_URL)?.host || "";
	const userHost = safeParseUrl(env.USER_DASHBOARD_URL)?.host || "";

	if (adminHost && requestHost === adminHost) return "admin";
	if (userHost && requestHost === userHost) return "user";

	// Fallback heuristics for hosted environments
	if (
		requestHost.startsWith("manage.") ||
		requestHost.startsWith("s-manage.") ||
		requestHost.includes("manage.nubeauth.") ||
		requestHost.includes("manage.nube-auth.") ||
		requestHost.includes("admin.nube-auth.")
	) {
		return "admin";
	}
	return "user";
}
