// Column helpers that map the Postgres types of @nube-auth/db onto SQLite.
//
//   serial PK      -> INTEGER PRIMARY KEY AUTOINCREMENT (ids are never reused)
//   varchar/text   -> TEXT (SQLite does not enforce lengths: validate input instead)
//   timestamp      -> INTEGER epoch milliseconds, read and written as Date
//   boolean        -> INTEGER 0/1, read and written as boolean
//   jsonb, text[]  -> TEXT holding JSON, read and written as objects and arrays

import { sql } from "drizzle-orm";
import { integer, text } from "drizzle-orm/sqlite-core";

/** Current time in epoch milliseconds, as a SQL default. */
export const NOW_MS = sql`(cast(unixepoch('subsec') * 1000 as integer))`;

export const id = () => integer("id").primaryKey({ autoIncrement: true });

export const publicId = () => text("public_id").notNull().unique();

export const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

export const createdAt = () => timestamp("created_at").notNull().default(NOW_MS);

export const updatedAt = () => timestamp("updated_at").notNull().default(NOW_MS);

export const bool = (name: string) => integer(name, { mode: "boolean" });

export const json = <T = Record<string, unknown>>(name: string) => text(name, { mode: "json" }).$type<T>();

/** Replaces a Postgres text[] column. */
export const stringArray = (name: string) => text(name, { mode: "json" }).$type<string[]>();
