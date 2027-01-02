// Brings the database up to date. Run it once per release, before the API starts.

import { fileURLToPath } from "node:url";
import { closeDb, createDb } from "@nube-auth/api/runtime/node/db.ts";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const url = process.env["DATABASE_URL"];
if (!url) throw new Error("Missing required environment variable: DATABASE_URL");
const migrationsFolder = process.env["MIGRATIONS_DIR"] ?? fileURLToPath(new URL("../migrations", import.meta.url));

/** Any number, the same everywhere: two releases starting together take turns. */
const LOCK = 7_301_946;
const db = createDb(url);
const client = await db.$client.connect();
try {
	await client.query("select pg_advisory_lock($1)", [LOCK]);
	await migrate(db, { migrationsFolder });
	const [{ count } = { count: 0 }] = (await db.execute(sql`select count(*) from drizzle.__drizzle_migrations`))
		.rows as { count: number }[];
	console.log(JSON.stringify({ msg: "database up to date", migrations: count }));
} finally {
	await client.query("select pg_advisory_unlock($1)", [LOCK]);
	client.release();
	await db.$client.end();
	await closeDb();
}
