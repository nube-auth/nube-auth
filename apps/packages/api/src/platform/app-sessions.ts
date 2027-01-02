// Signed-in sessions, on the app_sessions table.
//
// - Only a SHA-256 of the token is stored, so a copy of the database holds no usable tokens.
// - Sessions are found per user through an index.
// - Session lists identify a session by an opaque handle (the token's hash), not by its token.
// - Sliding expiry writes at most once a minute per session, not on every request.

import { createHash } from "node:crypto";
import type { SessionEntitlements } from "@nube-auth/shared";
import { and, eq, gt, isNull, lt, lte, sql } from "drizzle-orm";
import { app_sessions, apps, sessions, users } from "#runtime/schema.ts";
import { getDb } from "../db/index.ts";

export interface AppSession {
	userId: string;
	appId: string;
	metadata?: Record<string, unknown>;
	entitlements?: SessionEntitlements;
}

/** A stored session, with when it was last used. */
export interface StoredAppSession extends AppSession {
	lastSeenAt: Date;
}

/** How stale last_seen_at may get before a request writes it again. */
export const TOUCH_INTERVAL_MS = 60_000;

/** The opaque handle of a session: hex SHA-256 of its token. */
export function sessionHandle(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

const live = (now: Date) => gt(app_sessions.expires_at, now);

/** Deletes sessions past their expiry (the cron runs it). Returns how many. */
export async function purgeExpiredSessions(now = new Date()): Promise<number> {
	const removed = await getDb()
		.delete(app_sessions)
		.where(lte(app_sessions.expires_at, now))
		.returning({ id: app_sessions.id });
	return removed.length;
}

/** A request's session with the sign-in it rests on and the user it belongs to. */
export interface SignedIn {
	session: StoredAppSession;
	core: Pick<typeof sessions.$inferSelect, "id" | "public_id" | "last_seen_at" | "expires_at" | "revoked_at">;
	user: typeof users.$inferSelect;
	/** The app the user signed in to, if any: how long it lets a sign-in live. */
	sessionTtlDays: number | null;
}

export const sessionStore = {
	/** Same arguments as the Redis store. userId is the user's public id. */
	async setAppSession(
		sessionId: string,
		userId: string,
		appId: string,
		ttlSeconds: number,
		metadata?: Record<string, unknown>,
		entitlements?: SessionEntitlements,
	): Promise<void> {
		const now = new Date();
		const coreSessionId = metadata?.["coreSessionId"];
		const value: AppSession = {
			userId,
			appId,
			...(metadata ? { metadata } : {}),
			...(entitlements ? { entitlements } : {}),
		};
		const row = {
			user_id: sql<number>`(SELECT ${users.id} FROM ${users} WHERE ${users.public_id} = ${userId})`,
			app_ref: appId,
			core_session_id:
				typeof coreSessionId === "string"
					? sql<number>`(SELECT ${sessions.id} FROM ${sessions} WHERE ${sessions.public_id} = ${coreSessionId})`
					: null,
			data: value as unknown as Record<string, unknown>,
			ip_address: typeof metadata?.["ipAddress"] === "string" ? (metadata["ipAddress"] as string) : null,
			user_agent: typeof metadata?.["userAgent"] === "string" ? (metadata["userAgent"] as string) : null,
			last_seen_at: now,
			expires_at: new Date(now.getTime() + ttlSeconds * 1000),
		};
		// SETEX replaced the whole value, so a second set for the same token does too.
		await getDb()
			.insert(app_sessions)
			.values({ token_hash: sessionHandle(sessionId), ...row })
			.onConflictDoUpdate({ target: app_sessions.token_hash, set: row });
	},

	async getAppSession(sessionId: string): Promise<StoredAppSession | null> {
		return this.getAppSessionByHandle(sessionHandle(sessionId));
	},

	async getAppSessionByHandle(handle: string): Promise<StoredAppSession | null> {
		const [row] = await getDb()
			.select({ data: app_sessions.data, lastSeenAt: app_sessions.last_seen_at })
			.from(app_sessions)
			.where(and(eq(app_sessions.token_hash, handle), live(new Date())));
		return row ? { ...(row.data as unknown as AppSession), lastSeenAt: row.lastSeenAt } : null;
	},

	/**
	 * Everything a signed-in request needs, in one query: each trip to the database counts when it is
	 * far away. Null when the token is unknown or has expired. The caller checks the sign-in itself.
	 */
	async findSignedIn(sessionId: string): Promise<SignedIn | null> {
		const [row] = await getDb()
			.select({
				data: app_sessions.data,
				lastSeenAt: app_sessions.last_seen_at,
				core: {
					id: sessions.id,
					public_id: sessions.public_id,
					last_seen_at: sessions.last_seen_at,
					expires_at: sessions.expires_at,
					revoked_at: sessions.revoked_at,
				},
				user: users,
				sessionTtlDays: apps.session_ttl_days,
			})
			.from(app_sessions)
			.innerJoin(sessions, eq(sessions.id, app_sessions.core_session_id))
			.innerJoin(users, eq(users.id, sessions.user_id))
			.leftJoin(apps, and(eq(apps.id, sessions.app_id), isNull(apps.deleted_at)))
			.where(and(eq(app_sessions.token_hash, sessionHandle(sessionId)), live(new Date())));
		if (!row) return null;
		const { data, lastSeenAt, ...rest } = row;
		return { ...rest, session: { ...(data as unknown as AppSession), lastSeenAt } };
	},

	async revokeAppSession(sessionId: string): Promise<void> {
		await this.revokeAppSessionByHandle(sessionHandle(sessionId));
	},

	async revokeAppSessionByHandle(handle: string): Promise<void> {
		await getDb().delete(app_sessions).where(eq(app_sessions.token_hash, handle));
	},

	/** Notes something on a session that is under way. How long it lives does not change. */
	async addMetadata(sessionId: string, metadata: Record<string, unknown>): Promise<void> {
		const session = await this.getAppSession(sessionId);
		if (!session) return;
		const { lastSeenAt: _, ...data } = session;
		await getDb()
			.update(app_sessions)
			.set({ data: { ...data, metadata: { ...data.metadata, ...metadata } } })
			.where(eq(app_sessions.token_hash, sessionHandle(sessionId)));
	},

	/**
	 * The session now ends ttlSeconds from now. Writes only when the last write is over a minute old, so a busy session costs at most
	 * one write a minute; its expiry can therefore be up to a minute early.
	 */
	async touch(sessionId: string, ttlSeconds: number): Promise<void> {
		const now = new Date();
		await getDb()
			.update(app_sessions)
			.set({ last_seen_at: now, expires_at: new Date(now.getTime() + ttlSeconds * 1000) })
			.where(
				and(
					eq(app_sessions.token_hash, sessionHandle(sessionId)),
					live(now),
					lt(app_sessions.last_seen_at, new Date(now.getTime() - TOUCH_INTERVAL_MS)),
				),
			);
	},

	/** Extend a live admin session up to its absolute deadline without recreating a revoked row. */
	async touchAdminSession(sessionId: string, absoluteExpiry: number, idleSeconds: number): Promise<boolean> {
		const now = new Date();
		if (now.getTime() >= absoluteExpiry) return false;

		const [updated] = await getDb()
			.update(app_sessions)
			.set({
				last_seen_at: now,
				expires_at: new Date(Math.min(absoluteExpiry, now.getTime() + idleSeconds * 1000)),
			})
			.where(and(eq(app_sessions.token_hash, sessionHandle(sessionId)), live(now)))
			.returning({ id: app_sessions.id });
		return Boolean(updated);
	},

	/** The user's live sessions. `id` is the session's handle, not its token. */
	async getUserSessions(userId: string): Promise<Array<{ id: string; sessionData: StoredAppSession }>> {
		const rows = await getDb()
			.select({ handle: app_sessions.token_hash, data: app_sessions.data, lastSeenAt: app_sessions.last_seen_at })
			.from(app_sessions)
			.innerJoin(users, eq(users.id, app_sessions.user_id))
			.where(and(eq(users.public_id, userId), live(new Date())));
		return rows.map((row) => ({
			id: row.handle,
			sessionData: { ...(row.data as unknown as AppSession), lastSeenAt: row.lastSeenAt },
		}));
	},

	/**
	 * Ends the user's gateway sessions; with coreSessionId, only those that rest on that core
	 * session. Replaces the scan over every session:app:* key. Returns how many ended.
	 */
	async revokeUserSessions(userId: string, coreSessionId?: string): Promise<number> {
		const db = getDb();
		const conditions = [
			eq(app_sessions.user_id, sql`(SELECT ${users.id} FROM ${users} WHERE ${users.public_id} = ${userId})`),
		];
		if (coreSessionId) {
			conditions.push(
				eq(
					app_sessions.core_session_id,
					sql`(SELECT ${sessions.id} FROM ${sessions} WHERE ${sessions.public_id} = ${coreSessionId})`,
				),
			);
		}
		const removed = await db
			.delete(app_sessions)
			.where(and(...conditions))
			.returning({ id: app_sessions.id });
		return removed.length;
	},
};
