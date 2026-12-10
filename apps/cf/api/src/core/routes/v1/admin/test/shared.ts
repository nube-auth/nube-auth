/**
 * Payment Testing Playground Routes
 * Admin-only endpoints for testing payment flows without manual setup
 */

import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { type getDb, projectMemberQueries, userQueries } from "../../../../../db/index.ts";
import { createLogger } from "../../../../../platform/logger.ts";
import { hitCounter } from "../../../../../platform/rate-limit.ts";
import { env } from "../../../../config/env.js";

export const log = createLogger("admin-test-routes");
// 10 playground requests per hour per admin, counted in D1 (the window is longer than the Workers
// rate-limit binding allows).
const TEST_LIMIT = 10;
const TEST_WINDOW_SECONDS = 3600;

export const testRateLimit = createMiddleware(async (c: Context, next) => {
	const adminId = c.req.header("X-Nube-User-Id") || "anonymous";
	try {
		const { count, resetAt } = await hitCounter(`rate-limit:admin-test:${adminId}`, TEST_WINDOW_SECONDS);
		if (count > TEST_LIMIT) {
			const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
			c.header("Retry-After", String(retryAfter));
			return c.json({ error: "Too many requests", retryAfter }, 429);
		}
	} catch (error) {
		log.error({ err: error }, "Playground rate limit store failure, allowing request");
	}
	await next();
	return;
});

/**
 * Validate test mode credentials
 * CRITICAL: Only allow sandbox/test credentials in playground
 */
export async function validateTestModeCredentials(provider: string, mode: string): Promise<boolean> {
	// In simulate mode, no real credentials are needed — we mock the payment flow
	if (mode === "simulate") {
		return true;
	}

	// Live test mode: verify provider has test/sandbox credentials configured
	if (provider === "stripe") {
		const apiKey = env.STRIPE_SECRET_KEY;
		return apiKey?.startsWith("sk_test_") || false;
	}

	// Lemon Squeezy and Dodo do not expose a reliable test-key prefix.
	// Playground calls in those providers are limited to simulate mode.
	return false;
}

export async function assertProjectAdmin(
	db: ReturnType<typeof getDb>,
	userPublicId: string,
	projectInternalId: number,
) {
	const user = await userQueries.findByPublicId(db, userPublicId);
	if (!user) return false;
	const memberships = await projectMemberQueries.findByProjectAndUser(db, projectInternalId, user.id);
	const member = memberships.find((row) => row.deleted_at == null);
	return member?.role === "owner" || member?.role === "admin";
}
