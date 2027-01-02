// D1 (SQLite): the database client, and the few helpers whose SQL differs from Postgres.
// runtime/node/db.ts exports the same names.

import { env } from "cloudflare:workers";
import { type SQLWrapper, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema.ts";

export function createDb(d1: D1Database) {
	return drizzle(d1, { schema });
}

export type Db = ReturnType<typeof createDb>;

let cached: Db | undefined;

/** The binding is the same object for every request in an isolate, so one client serves them all. */
export function getDb(): Db {
	cached ??= createDb(env.DB);
	return cached;
}

export async function pingDb(): Promise<void> {
	await getDb().run(sql`select 1`);
}

/**
 * Runs the statements together: all of them happen, or none. D1 has no interactive transactions, so
 * a statement cannot use an earlier one's result, except through a subquery.
 */
export async function atomic<T extends [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]>(
	db: Db,
	build: (tx: Db) => T,
): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
	return (await db.batch(build(db))) as { [K in keyof T]: Awaited<T[K]> };
}

/** The ids as a subquery with one bound parameter: D1 accepts at most 100 per statement. */
export const idList = (ids: readonly number[]) => sql`SELECT value FROM json_each(${JSON.stringify(ids)})`;

/** `column IN (ids)` for a list of any length. */
export const inIds = (column: SQLWrapper, ids: readonly number[]) => sql`${column} IN (${idList(ids)})`;

// D1 reports constraint failures only as message text, and Drizzle wraps the D1 error in a
// DrizzleQueryError whose own message is the failed SQL. These helpers look through the wrapper.

function messages(error: unknown): string[] {
	const out: string[] = [];
	let current: unknown = error;
	for (let depth = 0; current instanceof Error && depth < 5; depth++) {
		out.push(current.message);
		current = current.cause;
	}
	return out;
}

/** "UNIQUE constraint failed: <table>.<col>, ..." anywhere in the cause chain. With `table`, only for that table. */
export function isUniqueViolation(error: unknown, table?: string): boolean {
	return messages(error).some(
		(m) => m.includes("UNIQUE constraint failed") && (table === undefined || m.includes(` ${table}.`)),
	);
}

export function isForeignKeyViolation(error: unknown): boolean {
	return messages(error).some((m) => m.includes("FOREIGN KEY constraint failed"));
}
