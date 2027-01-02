// Single-use codes on the one_time_codes table. Replaces the Redis keys exchange:<code>,
// magic:<token> and oauth:state:<state>.

import { createHash } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import { type OneTimeCodeKind, one_time_codes } from "#runtime/schema.ts";
import { getDb } from "../db/index.ts";

function codeHash(kind: OneTimeCodeKind, code: string): string {
	// The kind is part of the hash, so a code of one kind can never be taken as another.
	return createHash("sha256").update(`${kind}:${code}`).digest("hex");
}

/** Stores a code for ttlSeconds. Replaces `cache.set(key, payload, ttl)`. */
export async function putOneTimeCode(
	kind: OneTimeCodeKind,
	code: string,
	payload: Record<string, unknown>,
	ttlSeconds: number,
): Promise<void> {
	const expires_at = new Date(Date.now() + ttlSeconds * 1000);
	await getDb()
		.insert(one_time_codes)
		.values({ code_hash: codeHash(kind, code), kind, payload, expires_at })
		.onConflictDoUpdate({ target: one_time_codes.code_hash, set: { payload, expires_at } });
}

/**
 * Uses the code up and returns its payload, or null when it is unknown, expired or already
 * used. One DELETE ... RETURNING, so of two requests with the same code only one gets it.
 * Replaces `cache.getAndDelete(key)`.
 */
export async function takeOneTimeCode<T>(kind: OneTimeCodeKind, code: string): Promise<T | null> {
	const [row] = await getDb()
		.delete(one_time_codes)
		.where(
			and(
				eq(one_time_codes.code_hash, codeHash(kind, code)),
				eq(one_time_codes.kind, kind),
				gt(one_time_codes.expires_at, new Date()),
			),
		)
		.returning({ payload: one_time_codes.payload });
	return row ? (row.payload as T) : null;
}

/** Deletes expired codes. Called from the cron; expired codes are never accepted meanwhile. */
export async function purgeExpiredCodes(now = new Date()): Promise<number> {
	const removed = await getDb()
		.delete(one_time_codes)
		.where(lte(one_time_codes.expires_at, now))
		.returning({ code_hash: one_time_codes.code_hash });
	return removed.length;
}
