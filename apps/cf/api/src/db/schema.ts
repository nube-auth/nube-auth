import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/** Epoch milliseconds, the timestamp convention for the D1 schema. */
const ms = (name: string) => integer(name, { mode: "number" });
const nowMs = sql`(unixepoch('subsec') * 1000)`;

/** One pending OTP per email. Mirrors core's email_verifications, minus Postgres types. */
export const emailVerifications = sqliteTable("email_verifications", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	email: text("email").notNull().unique(),
	otpHash: text("otp_hash").notNull(),
	expiresAt: ms("expires_at").notNull(),
	attempts: integer("attempts").notNull().default(0),
	lockedUntil: ms("locked_until"),
	createdAt: ms("created_at").notNull().default(nowMs),
	updatedAt: ms("updated_at").notNull().default(nowMs),
});

/** Sessions store a SHA-256 of the token, never the token itself. */
export const sessions = sqliteTable(
	"sessions",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		tokenHash: text("token_hash").notNull().unique(),
		email: text("email").notNull(),
		expiresAt: ms("expires_at").notNull(),
		createdAt: ms("created_at").notNull().default(nowMs),
	},
	(t) => [index("sessions_email_idx").on(t.email)],
);

export const JOB_STATUS = ["pending", "running", "done", "dead"] as const;
export type JobStatus = (typeof JOB_STATUS)[number];

/** Background work. Replaces BullMQ: written in the same batch as the change that causes it. */
export const jobs = sqliteTable(
	"jobs",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		type: text("type").notNull(),
		payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
		status: text("status", { enum: JOB_STATUS }).notNull().default("pending"),
		attempts: integer("attempts").notNull().default(0),
		maxAttempts: integer("max_attempts").notNull().default(8),
		runAt: ms("run_at").notNull(),
		lockedUntil: ms("locked_until"),
		lastError: text("last_error"),
		idempotencyKey: text("idempotency_key"),
		createdAt: ms("created_at").notNull().default(nowMs),
		updatedAt: ms("updated_at").notNull().default(nowMs),
	},
	(t) => [index("jobs_due_idx").on(t.status, t.runAt), uniqueIndex("jobs_idempotency_key_uq").on(t.idempotencyKey)],
);

/** Verified provider webhooks, de-duplicated by (provider, event id). */
export const webhookEvents = sqliteTable(
	"webhook_events",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		provider: text("provider").notNull(),
		eventId: text("event_id").notNull(),
		type: text("type").notNull(),
		payload: text("payload", { mode: "json" }).$type<unknown>().notNull(),
		receivedAt: ms("received_at").notNull().default(nowMs),
	},
	(t) => [uniqueIndex("webhook_events_provider_event_uq").on(t.provider, t.eventId)],
);
