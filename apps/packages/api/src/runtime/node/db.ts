// Postgres: the database client, and the few helpers whose SQL differs from D1.
// runtime/cloudflare/db.ts exports the same names.

import { type SQLWrapper, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

/** count() and sum() are 64-bit, which the driver hands over as text. Ours fit in a number. */
const INT8 = 20;
const types: pg.CustomTypesConfig = {
	getTypeParser: ((oid: number, format?: "text" | "binary") =>
		oid === INT8 ? Number : pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
};

export function createDb(connectionString: string) {
	const client = new pg.Pool({
		connectionString,
		max: Number(process.env["DATABASE_POOL_SIZE"] ?? 20),
		connectionTimeoutMillis: 5_000,
		types,
	});
	// Without a listener, a connection that drops while idle would end the process.
	client.on("error", (error) =>
		console.error(JSON.stringify({ msg: "idle database connection", error: error.message })),
	);
	return drizzle({ client, schema });
}

export type Db = Omit<ReturnType<typeof createDb>, "$client">;

let cached: ReturnType<typeof createDb> | undefined;

export function getDb(): Db {
	if (!cached) {
		const url = process.env["DATABASE_URL"];
		if (!url) throw new Error("Missing required environment variable: DATABASE_URL");
		cached = createDb(url);
	}
	return cached;
}

export async function closeDb(): Promise<void> {
	await cached?.$client.end();
	cached = undefined;
}

export async function pingDb(): Promise<void> {
	await getDb().execute(sql`select 1`);
}

/**
 * Runs the statements together: all of them happen, or none. A statement cannot use an earlier one's
 * result except through a subquery, because D1 cannot either.
 */
export async function atomic<T extends [PromiseLike<unknown>, ...PromiseLike<unknown>[]]>(
	db: Db,
	build: (tx: Db) => T,
): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
	return db.transaction(async (tx) => {
		const results: unknown[] = [];
		for (const statement of build(tx as unknown as Db)) results.push(await statement);
		return results as { [K in keyof T]: Awaited<T[K]> };
	});
}

/** The ids as a subquery with one bound parameter, however many there are. */
export const idList = (ids: readonly number[]) => sql`SELECT unnest(${sql.param([...ids])}::int[])`;

/** `column IN (ids)` for a list of any length. */
export const inIds = (column: SQLWrapper, ids: readonly number[]) => sql`${column} IN (${idList(ids)})`;

/** The driver's error, which Drizzle wraps in one of its own. */
function driverError(error: unknown): { code?: string; table?: string } | undefined {
	let current: unknown = error;
	for (let depth = 0; current instanceof Error && depth < 5; depth++) {
		if ("code" in current) return current as { code?: string; table?: string };
		current = current.cause;
	}
	return undefined;
}

/** A row with this unique value is already there. With `table`, only for that table. */
export function isUniqueViolation(error: unknown, table?: string): boolean {
	const found = driverError(error);
	return found?.code === "23505" && (table === undefined || found.table === table);
}

export function isForeignKeyViolation(error: unknown): boolean {
	return driverError(error)?.code === "23503";
}
