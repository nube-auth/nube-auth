import { fileURLToPath } from "node:url";
import { handlers } from "@nube-auth/api/handlers.ts";
import { closeDb, createDb } from "@nube-auth/api/runtime/node/db.ts";
import { closeQueues, startWorkers } from "@nube-auth/api/runtime/node/jobs.ts";
import { closeRedis, getRedis } from "@nube-auth/api/runtime/node/redis.ts";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll } from "vite-plus/test";

const url = process.env["DATABASE_URL"] ?? "";
if (!new URL(url).pathname.endsWith("_test")) {
	throw new Error("These tests empty the database, so its name must end in _test");
}

const db = createDb(url);
await migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });
const { rows } = await db.execute<{ name: string }>(
	sql`select quote_ident(tablename) as name from pg_tables where schemaname = 'public'`,
);
await db.execute(sql.raw(`truncate ${rows.map((row) => row.name).join(", ")} restart identity cascade`));
await db.$client.end();
await getRedis().flushdb();

const workers = startWorkers(handlers);

afterAll(async () => {
	await workers.close();
	await closeQueues();
	await closeRedis();
	await closeDb();
});
