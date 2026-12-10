// Ported from apps/services/gateway/src/routes/me.ts. The /subscription routes arrive with the
// billing port, together with the core endpoints they call.

import { idPatterns, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { sessionStore } from "../../platform/app-sessions.ts";
import { createLogger } from "../../platform/logger.ts";
import { coreClient } from "../lib/core-client";
import { getAuth } from "../middleware/auth";

const log = createLogger("me-routes");

export const meRoutes = new Hono();

/**
 * Ends the user's gateway sessions; with targetCoreSessionId, only those on that core session.
 * One indexed DELETE, where Redis needed a SCAN over every session key.
 */
async function revokeGatewaySessions(userPublicId: string, targetCoreSessionId?: string): Promise<void> {
	await sessionStore.revokeUserSessions(userPublicId, targetCoreSessionId);
}

/**
 * GET /v1/me
 * Get current user profile
 */
meRoutes.get("/", async (c: Context) => {
	try {
		const auth = getAuth(c);
		const profile = await coreClient.edge<{ createdAt: string | null }>(
			"GET",
			`/v1/edge/users/${encodeURIComponent(auth.userId)}`,
		);
		if (profile.status !== 200) return c.json({ error: "Failed to get profile" }, 500);

		return c.json({
			id: auth.userId,
			email: auth.email,
			name: auth.name,
			createdAt: profile.data.createdAt,
			entitlements: auth.entitlements,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get me error:");
		return c.json({ error: "Failed to get profile" }, 500);
	}
});

/**
 * PATCH /v1/me
 * Update current user profile
 */
meRoutes.patch("/", async (c: Context) => {
	try {
		const auth = getAuth(c);
		const { name, picture } = (await c.req.json()) as { name?: string; picture?: string };

		const updated = await coreClient.edge<{
			id: string;
			email: string;
			name: string | null;
			createdAt: string | null;
			error?: string;
		}>("PATCH", `/v1/edge/users/${encodeURIComponent(auth.userId)}`, {
			...(name !== undefined ? { name } : {}),
			...(picture !== undefined ? { picture } : {}),
		});
		if (updated.status !== 200) {
			return c.json(
				{ error: updated.data.error ?? "Failed to update profile" },
				updated.status as ContentfulStatusCode,
			);
		}

		return c.json({
			id: updated.data.id,
			email: updated.data.email,
			name: updated.data.name,
			createdAt: updated.data.createdAt,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Update profile error:");
		return c.json({ error: "Failed to update profile" }, 500);
	}
});

/**
 * DELETE /v1/me/sessions
 * Logout from all sessions
 */
meRoutes.delete("/sessions", async (c: Context) => {
	try {
		const auth = getAuth(c);
		const revoked = await coreClient.edge<{ revoked: number; error?: string }>(
			"DELETE",
			`/v1/edge/users/${encodeURIComponent(auth.userId)}/sessions`,
		);
		if (revoked.status !== 200) {
			return c.json({ error: revoked.data.error ?? "Failed to logout" }, revoked.status as ContentfulStatusCode);
		}

		await revokeGatewaySessions(auth.userId);

		return c.json({ message: "All sessions revoked", revoked: revoked.data.revoked });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Logout error:");
		return c.json({ error: "Failed to logout" }, 500);
	}
});

/**
 * GET /v1/me/sessions
 * Get all active sessions for user
 */
meRoutes.get("/sessions", async (c: Context) => {
	try {
		const auth = getAuth(c);
		const current = auth.coreSessionId ? `?current=${encodeURIComponent(auth.coreSessionId)}` : "";
		const sessions = await coreClient.edge<{ sessions: unknown[]; error?: string }>(
			"GET",
			`/v1/edge/users/${encodeURIComponent(auth.userId)}/sessions${current}`,
		);
		if (sessions.status !== 200) {
			return c.json(
				{ error: sessions.data.error ?? "Failed to get sessions" },
				sessions.status as ContentfulStatusCode,
			);
		}
		return c.json({ sessions: sessions.data.sessions });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get sessions error:");
		return c.json({ error: "Failed to get sessions" }, 500);
	}
});

/**
 * DELETE /v1/me/sessions/:sessionId
 * Revoke a specific session
 */
meRoutes.delete("/sessions/:sessionId", async (c: Context) => {
	try {
		const auth = getAuth(c);
		const sessionId = c.req.param("sessionId");
		if (!sessionId || !idPatterns.session.test(sessionId)) {
			return c.json({ error: "Invalid session id" }, 400);
		}

		const revoked = await coreClient.edge<{ publicId: string; error?: string }>(
			"DELETE",
			`/v1/edge/users/${encodeURIComponent(auth.userId)}/sessions/${encodeURIComponent(sessionId)}`,
		);
		if (revoked.status !== 200) {
			return c.json(
				{ error: revoked.data.error ?? "Failed to revoke session" },
				revoked.status as ContentfulStatusCode,
			);
		}

		await revokeGatewaySessions(auth.userId, revoked.data.publicId);

		return c.json({
			message: "Session revoked",
			currentSessionRevoked: revoked.data.publicId === auth.coreSessionId,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Revoke session error:");
		return c.json({ error: "Failed to revoke session" }, 500);
	}
});
