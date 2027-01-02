import { env } from "cloudflare:test";
import { isForeignKeyViolation, isUniqueViolation } from "@nube-auth/api/runtime/cloudflare/db.ts";
import * as d1 from "@nube-auth/api/runtime/cloudflare/schema.ts";
import { eq as d1Eq, is } from "drizzle-orm";
import { PgTable, getTableConfig as pgTableConfig } from "drizzle-orm/pg-core";
import { SQLiteTable, getTableConfig as sqliteTableConfig } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vite-plus/test";
import * as pg from "../../../packages/db/src/schema.ts";
import { db } from "./helpers.ts";

const pgTables = Object.values(pg)
	.filter((value) => is(value, PgTable))
	.map((table) => pgTableConfig(table as PgTable));
const d1Tables = new Map(
	Object.values(d1)
		.filter((value) => is(value, SQLiteTable))
		.map((table) => {
			const config = sqliteTableConfig(table as SQLiteTable);
			return [config.name, { table: table as SQLiteTable, config }] as const;
		}),
);

const NEW_TABLES = ["app_sessions", "one_time_codes", "rate_limits", "jobs"];

function d1Table(name: string) {
	const entry = d1Tables.get(name);
	if (!entry) throw new Error(`D1 schema has no table ${name}`);
	return entry;
}

/** "table(col, col)" for every unique constraint, unique index and unique column. */
function uniqueKeys(name: string, columns: { name: string; isUnique: boolean }[], groups: string[][]): string[] {
	return [...columns.filter((c) => c.isUnique).map((c) => [c.name]), ...groups].map(
		(cols) => `${name}(${cols.join(",")})`,
	);
}

function pgUniques(config: ReturnType<typeof pgTableConfig>) {
	return uniqueKeys(config.name, config.columns, [
		...config.uniqueConstraints.map((u) => u.columns.map((c) => c.name)),
		...config.indexes
			.filter((i) => i.config.unique)
			.map((i) => i.config.columns.map((c) => (c as { name: string }).name)),
	]);
}

function d1Uniques(config: ReturnType<typeof sqliteTableConfig>) {
	return uniqueKeys(config.name, config.columns, [
		...config.uniqueConstraints.map((u) => u.columns.map((c) => c.name)),
		...config.indexes
			.filter((i) => i.config.unique)
			.map((i) => i.config.columns.map((c) => (c as { name: string }).name)),
	]);
}

describe("D1 schema matches the Postgres schema", () => {
	it("has every table, with the same columns, nullability and defaults", () => {
		expect(pgTables).toHaveLength(33);
		expect(d1Tables.size).toBe(33 + NEW_TABLES.length);
		for (const pgTable of pgTables) {
			const { config } = d1Table(pgTable.name);
			const shape = (columns: typeof pgTable.columns | typeof config.columns) =>
				Object.fromEntries(
					columns.map((c) => [c.name, { notNull: c.notNull, hasDefault: c.primary ? "pk" : c.hasDefault }]),
				);
			expect({ table: pgTable.name, columns: shape(config.columns) }).toEqual({
				table: pgTable.name,
				columns: shape(pgTable.columns),
			});
		}
	});

	it("keeps every foreign key, with the same ON DELETE action", () => {
		const signature = (
			table: string,
			fk: {
				reference(): { columns: { name: string }[]; foreignColumns: { name: string }[]; foreignTable: unknown };
			},
			onDelete: string | undefined,
			tableName: (t: unknown) => string,
		) => {
			const ref = fk.reference();
			return `${table}(${ref.columns.map((c) => c.name)}) -> ${tableName(ref.foreignTable)}(${ref.foreignColumns.map((c) => c.name)}) on delete ${onDelete ?? "no action"}`;
		};
		for (const pgTable of pgTables) {
			const { config } = d1Table(pgTable.name);
			const expected = pgTable.foreignKeys
				.map((fk) => signature(pgTable.name, fk, fk.onDelete, (t) => pgTableConfig(t as PgTable).name))
				.sort();
			const actual = config.foreignKeys
				.map((fk) => signature(config.name, fk, fk.onDelete, (t) => sqliteTableConfig(t as SQLiteTable).name))
				.sort();
			expect(actual).toEqual(expected);
		}
	});

	it("keeps every unique constraint, and adds only the one-row-per-email rule", () => {
		for (const pgTable of pgTables) {
			const { config } = d1Table(pgTable.name);
			const added = d1Uniques(config).filter((u) => !pgUniques(pgTable).includes(u));
			expect(pgUniques(pgTable).filter((u) => !d1Uniques(config).includes(u))).toEqual([]);
			expect(added).toEqual(pgTable.name === "email_verifications" ? ["email_verifications(email)"] : []);
		}
	});

	it("only leaves out indexes whose columns lead another index or unique constraint", () => {
		for (const pgTable of pgTables) {
			const { config } = d1Table(pgTable.name);
			const d1IndexNames = new Set(config.indexes.map((i) => i.config.name));
			const d1Leads = [
				...d1Uniques(config).map((u) => u.slice(config.name.length + 1, -1).split(",")),
				...config.indexes.map((i) => i.config.columns.map((c) => (c as { name: string }).name)),
			];
			for (const index of pgTable.indexes) {
				if (d1IndexNames.has(index.config.name ?? "")) continue;
				const cols = index.config.columns.map((c) => (c as { name: string }).name);
				const covered = d1Leads.some(
					(lead) =>
						lead.length >= cols.length && cols.every((col, i) => lead[i] === col) && lead.join() !== "",
				);
				expect({ index: index.config.name, covered }).toEqual({ index: index.config.name, covered: true });
			}
		}
	});
});

describe("D1 migration", () => {
	it("creates exactly the tables and columns of the schema", async () => {
		const { results: tables } = await env.DB.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations' ORDER BY name",
		).all<{ name: string }>();
		expect(tables.map((t) => t.name)).toEqual([...d1Tables.keys()].sort());

		for (const [name, { config }] of d1Tables) {
			const { results } = await env.DB.prepare(`PRAGMA table_info(${name})`).all<{
				name: string;
				notnull: number;
			}>();
			const actual = Object.fromEntries(results.map((c) => [c.name, c.notnull === 1]));
			const expected = Object.fromEntries(config.columns.map((c) => [c.name, c.notNull]));
			expect({ table: name, columns: actual }).toEqual({ table: name, columns: expected });
		}
	});
});

// ── Behaviour ─────────────────────────────────────────────────────────────────

let seq = 0;
const unique = (prefix: string) => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

async function makeUser(email = `${unique("u")}@example.com`) {
	const [user] = await db()
		.insert(d1.users)
		.values({ public_id: unique("USR0"), primary_email: email })
		.returning();
	if (!user) throw new Error("no user");
	return user;
}

async function makeApp() {
	const owner = await makeUser();
	const [project] = await db()
		.insert(d1.projects)
		.values({ public_id: unique("PRJ0"), name: "Project", slug: unique("p-"), owner_user_id: owner.id })
		.returning();
	if (!project) throw new Error("no project");
	const [app] = await db()
		.insert(d1.apps)
		.values({
			public_id: unique("APP0"),
			project_id: project.id,
			name: "App",
			slug: "app",
			client_secret_hash: "hash",
			client_secret_enc: "enc1:x",
		})
		.returning();
	if (!app) throw new Error("no app");
	return { owner, project, app };
}

describe("D1 behaviour", () => {
	it("fills the same defaults Postgres did, as JS types", async () => {
		const before = Date.now();
		const { app } = await makeApp();
		expect(app.enabled_providers).toEqual(["google"]);
		expect(app.redirect_uris).toEqual([]);
		expect(app.is_active).toBe(true);
		expect(app.is_test).toBe(false);
		expect(app.session_ttl_days).toBe(28);
		expect(app.created_at).toBeInstanceOf(Date);
		expect(app.created_at.getTime()).toBeGreaterThanOrEqual(before - 1000);
		expect(app.created_at.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
	});

	it("enforces foreign keys", async () => {
		const error = await db()
			.insert(d1.identities)
			.values({ public_id: unique("IDN0"), user_id: 999_999_999, provider: "email", provider_user_id: "x" })
			.catch((e: unknown) => e);
		expect(isForeignKeyViolation(error)).toBe(true);
	});

	it("cascades deletes where Postgres did", async () => {
		const { app, project } = await makeApp();
		const [config] = await db()
			.insert(d1.payment_provider_configs)
			.values({
				public_id: unique("CFG0"),
				project_id: project.id,
				provider: "stripe",
				environment: "test",
				credentials: "enc1:x",
			})
			.returning();
		const [hook] = await db()
			.insert(d1.app_webhooks)
			.values({
				public_id: unique("WHK0"),
				app_id: app.id,
				url: "https://example.com/hook",
				secret_enc: "enc1:x",
			})
			.returning();
		await db()
			.insert(d1.outbound_webhook_logs)
			.values({
				public_id: unique("OWL0"),
				webhook_id: hook?.id ?? 0,
				app_id: app.id,
				event: "user.registered",
				payload: {},
			});
		await db()
			.insert(d1.payment_routing_rules)
			.values({ public_id: unique("RUL0"), app_id: app.id, provider_config_id: config?.id ?? 0 });

		await db().delete(d1.apps).where(d1Eq(d1.apps.id, app.id));
		expect(await countWhere("app_webhooks", "app_id", app.id)).toBe(0);
		expect(await countWhere("outbound_webhook_logs", "app_id", app.id)).toBe(0);
		expect(await countWhere("payment_routing_rules", "app_id", app.id)).toBe(0);
	});

	it("removes a user's gateway sessions with the user", async () => {
		const user = await makeUser();
		await db()
			.insert(d1.app_sessions)
			.values({
				token_hash: unique("h"),
				user_id: user.id,
				app_ref: "user-dashboard",
				expires_at: new Date(Date.now() + 60_000),
			});
		await db().delete(d1.users).where(d1Eq(d1.users.id, user.id));
		expect(await countWhere("app_sessions", "user_id", user.id)).toBe(0);
	});

	it("stores arrays and JSON as JSON that SQL can search", async () => {
		const { app } = await makeApp();
		await db()
			.update(d1.apps)
			.set({
				redirect_uris: ["https://a.example/cb", "https://b.example/cb"],
				cors_origins: ["https://a.example"],
			})
			.where(d1Eq(d1.apps.id, app.id));
		const { results } = await env.DB.prepare(
			"SELECT id FROM apps WHERE id = ? AND EXISTS (SELECT 1 FROM json_each(apps.redirect_uris) WHERE value = ?)",
		)
			.bind(app.id, "https://b.example/cb")
			.all();
		expect(results).toHaveLength(1);
		const [row] = await db().select().from(d1.apps).where(d1Eq(d1.apps.id, app.id));
		expect(row?.redirect_uris).toEqual(["https://a.example/cb", "https://b.example/cb"]);
	});

	it("allows many webhook logs without an event id, but one per provider event", async () => {
		const log = () => ({ public_id: unique("WHL0"), provider: "stripe", event_type: "x", request_body: {} });
		await db().insert(d1.webhook_logs).values([log(), log()]);
		const eventId = unique("evt_");
		await db()
			.insert(d1.webhook_logs)
			.values({ ...log(), event_id: eventId });
		const error = await db()
			.insert(d1.webhook_logs)
			.values({ ...log(), event_id: eventId })
			.catch((e: unknown) => e);
		expect(isUniqueViolation(error, "webhook_logs")).toBe(true);
		expect(isUniqueViolation(error, "licenses")).toBe(false);
	});

	it("hands out a one-time code once, even to concurrent requests", async () => {
		const codeHash = unique("code");
		await db()
			.insert(d1.one_time_codes)
			.values({
				code_hash: codeHash,
				kind: "exchange",
				payload: { sessionToken: "t" },
				expires_at: new Date(Date.now() + 60_000),
			});
		const take = () =>
			env.DB.prepare(
				"DELETE FROM one_time_codes WHERE code_hash = ? AND kind = ? AND expires_at > ? RETURNING payload",
			)
				.bind(codeHash, "exchange", Date.now())
				.all();
		const results = await Promise.all([take(), take(), take()]);
		expect(results.map((r) => r.results.length).sort()).toEqual([0, 0, 1]);
	});
});

async function countWhere(table: string, column: string, value: number): Promise<number> {
	const row = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`)
		.bind(value)
		.first<{ n: number }>();
	return row?.n ?? -1;
}
