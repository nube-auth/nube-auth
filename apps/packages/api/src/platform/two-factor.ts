// Six-digit codes from an authenticator app (RFC 6238). They are not part of signing in: the admin
// dashboard asks for one before it shows a secret, sends money back or changes where either goes.

import { createHmac, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { hitCounter } from "#runtime/rate-limit.ts";
import {
	and,
	digestSecret,
	eq,
	getDb,
	lt,
	openSecret,
	sealSecret,
	secretsEqual,
	two_factor,
	type users,
} from "../db/index.ts";
import { getAuth } from "../middleware/auth.ts";
import { sessionStore } from "./app-sessions.ts";

type User = Pick<typeof users.$inferSelect, "id" | "primary_email">;

const STEP_SECONDS = 30;
/** After a good code, the session is not asked again for this long. */
const GOOD_FOR_MS = 10 * 60_000;
const TRIES = 5;
const TRIES_WINDOW_SECONDS = 5 * 60;
const RECOVERY_CODES = 8;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Authenticator apps take the key in base32. 20 bytes need no padding. */
export function base32(bytes: Buffer): string {
	const bits = [...bytes].map((byte) => byte.toString(2).padStart(8, "0")).join("");
	return (bits.match(/.{5}/g) ?? []).map((five) => BASE32[Number.parseInt(five, 2)]).join("");
}

/** The code for one 30-second step. */
export function codeAt(key: Buffer, step: number): string {
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(step));
	const hmac = createHmac("sha1", key).update(counter).digest();
	const number = hmac.readUInt32BE((hmac.at(-1) as number) & 15) & 0x7fffffff;
	return String(number % 1_000_000).padStart(6, "0");
}

async function find(userId: number) {
	const [row] = await getDb().select().from(two_factor).where(eq(two_factor.user_id, userId));
	return row;
}

export async function isTwoFactorOn(userId: number): Promise<boolean> {
	return !!(await find(userId))?.confirmed_at;
}

/** A new key, not in use until confirmTwoFactor sees a code made with it. Null when codes are already on. */
export async function startTwoFactor(user: User): Promise<{ secret: string; uri: string } | null> {
	if (await isTwoFactorOn(user.id)) return null;
	const key = randomBytes(20);
	const values = { secret_enc: sealSecret(key.toString("hex")), last_step: 0, created_at: new Date() };
	await getDb()
		.insert(two_factor)
		.values({ user_id: user.id, ...values })
		.onConflictDoUpdate({ target: two_factor.user_id, set: values });
	const secret = base32(key);
	const account = encodeURIComponent(user.primary_email ?? "");
	return { secret, uri: `otpauth://totp/Nube%20Auth:${account}?secret=${secret}&issuer=Nube%20Auth` };
}

/** Whether this code is right now. Each one works once, also when two requests carry it together. */
async function takeCode(row: typeof two_factor.$inferSelect, code: string): Promise<boolean> {
	const key = Buffer.from(openSecret(row.secret_enc), "hex");
	const now = Math.floor(Date.now() / 1000 / STEP_SECONDS);
	// One step either way, for a phone whose clock is a little off.
	const step = [now, now - 1, now + 1].find((candidate) => secretsEqual(codeAt(key, candidate), code));
	if (step === undefined) return false;
	const taken = await getDb()
		.update(two_factor)
		.set({ last_step: step })
		.where(and(eq(two_factor.user_id, row.user_id), lt(two_factor.last_step, step)))
		.returning({ user_id: two_factor.user_id });
	return taken.length > 0;
}

export type CodeResult = "ok" | "wrong" | "too_many";

async function overLimit(userId: number): Promise<boolean> {
	return (await hitCounter(`two-factor:${userId}`, TRIES_WINDOW_SECONDS)).count > TRIES;
}

/** Turns the codes on, and returns the recovery codes. This is the only time they can be read. */
export async function confirmTwoFactor(userId: number, code: string): Promise<string[] | "wrong" | "too_many"> {
	if (await overLimit(userId)) return "too_many";
	const row = await find(userId);
	if (!row || row.confirmed_at || !(await takeCode(row, code))) return "wrong";
	const codes = Array.from({ length: RECOVERY_CODES }, () => {
		const text = base32(randomBytes(10)).toLowerCase();
		return `${text.slice(0, 8)}-${text.slice(8)}`;
	});
	await getDb()
		.update(two_factor)
		.set({ confirmed_at: new Date(), recovery_hashes: codes.map(digestSecret) })
		.where(eq(two_factor.user_id, userId));
	return codes;
}

/** Checks a code from the app, or uses up a recovery code. */
export async function checkTwoFactor(userId: number, code: string): Promise<CodeResult> {
	if (await overLimit(userId)) return "too_many";
	const row = await find(userId);
	if (!row?.confirmed_at) return "wrong";
	if (/^\d{6}$/.test(code)) return (await takeCode(row, code)) ? "ok" : "wrong";
	const hash = digestSecret(code.toLowerCase());
	if (!row.recovery_hashes.includes(hash)) return "wrong";
	await getDb()
		.update(two_factor)
		.set({ recovery_hashes: row.recovery_hashes.filter((other) => other !== hash) })
		.where(eq(two_factor.user_id, userId));
	return "ok";
}

export async function stopTwoFactor(userId: number): Promise<void> {
	await getDb().delete(two_factor).where(eq(two_factor.user_id, userId));
}

/** Remembers on the session that a good code was given just now. */
export const passTwoFactor = (c: Context) =>
	sessionStore.addMetadata(getAuth(c).sessionId, { twoFactorAt: Date.now() });

/** The answer that makes the dashboard ask for a code, or null when this session gave one lately. */
export async function askTwoFactor(c: Context): Promise<Response | null> {
	const { user, twoFactorAt } = getAuth(c);
	if (twoFactorAt !== undefined && Date.now() - twoFactorAt < GOOD_FOR_MS) return null;
	return (await isTwoFactorOn(user.id))
		? c.json({ error: "This needs a code from your authenticator app", code: "TWO_FACTOR_CODE" }, 403)
		: c.json({ error: "Turn on two-factor codes first", code: "TWO_FACTOR_SETUP" }, 403);
}

/** Guards a route that shows a secret, moves money or changes where either goes. */
export const requireTwoFactor = createMiddleware(async (c, next): Promise<Response | undefined> => {
	const ask = await askTwoFactor(c);
	if (ask) return ask;
	await next();
	return;
});
