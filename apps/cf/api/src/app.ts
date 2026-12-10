import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { z } from "zod";
import { generateOtp, generateToken, hashOtp, otpMatches, sha256Hex } from "./crypto.ts";
import { createDb } from "./db/client.ts";
import { emailVerifications, webhookEvents } from "./db/schema.ts";
import { handlers } from "./handlers.ts";
import { enqueue, runNow } from "./jobs.ts";
import { verifyStripeEvent } from "./stripe.ts";

// Same rules as core today (packages/shared constants).
export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_ATTEMPTS = 3;
export const OTP_LOCKOUT_MS = 30 * 60_000;
export const SESSION_TTL_MS = 365 * 24 * 60 * 60_000;
export const SESSION_COOKIE = "nube_session";

const emailBody = z.object({ email: z.string().trim().toLowerCase().pipe(z.email()) });
const verifyBody = emailBody.extend({ otp: z.string().regex(/^\d{6}$/) });

export const app = new Hono<{ Bindings: Env }>();

app.get("/health", async (c) => {
	const row = await c.env.DB.prepare("select 1 as ok").first<{ ok: number }>();
	return c.json({ ok: row?.ok === 1 });
});

app.post("/v1/email/otp/request", async (c) => {
	const parsed = emailBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "A valid email is required" }, 400);
	const { email } = parsed.data;

	const { success } = await c.env.AUTH_RATE_LIMIT.limit({ key: `otp-request:${email}` });
	if (!success) return c.json({ error: "Too many requests" }, 429);

	const db = createDb(c.env.DB);
	const now = Date.now();
	const existing = await db.query.emailVerifications.findFirst({ where: eq(emailVerifications.email, email) });
	if (existing?.lockedUntil && existing.lockedUntil > now) {
		return c.json({ error: "Too many attempts. Try again later." }, 429);
	}

	const otp = generateOtp();
	const otpHash = await hashOtp(c.env.OTP_PEPPER, email, otp);
	const expiresAt = now + OTP_TTL_MS;
	// The code and the email job are written together: either both exist or neither does.
	const [, queued] = await db.batch([
		db
			.insert(emailVerifications)
			.values({ email, otpHash, expiresAt, attempts: 0, lockedUntil: null, updatedAt: now })
			.onConflictDoUpdate({
				target: emailVerifications.email,
				set: { otpHash, expiresAt, attempts: 0, lockedUntil: null, updatedAt: now },
			}),
		enqueue(
			db,
			{
				type: "email.send",
				payload: {
					to: email,
					templateSlug: "email-verify",
					variables: { name: email.split("@")[0], appName: "Nube Auth", code: otp, expiresIn: "10 minutes" },
				},
			},
			now,
		),
	]);

	const jobId = queued[0]?.id;
	if (jobId !== undefined) c.executionCtx.waitUntil(runNow(c.env, db, handlers, jobId));
	return c.json({ message: "Verification email sent", expiresIn: OTP_TTL_MS / 1000 });
});

app.post("/v1/email/otp/verify", async (c) => {
	const parsed = verifyBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Email and a 6-digit code are required" }, 400);
	const { email, otp } = parsed.data;

	const { success } = await c.env.AUTH_RATE_LIMIT.limit({ key: `otp-verify:${email}` });
	if (!success) return c.json({ error: "Too many requests" }, 429);

	const db = createDb(c.env.DB);
	const now = Date.now();
	const row = await db.query.emailVerifications.findFirst({ where: eq(emailVerifications.email, email) });
	if (!row) return c.json({ error: "Invalid or expired code" }, 400);
	if (row.lockedUntil && row.lockedUntil > now) return c.json({ error: "Too many attempts. Try again later." }, 429);
	if (row.expiresAt <= now) return c.json({ error: "Invalid or expired code" }, 400);

	if (!(await otpMatches(c.env.OTP_PEPPER, email, otp, row.otpHash))) {
		// One atomic statement: count the miss and lock on the last allowed attempt.
		const [after] = await db
			.update(emailVerifications)
			.set({
				attempts: sql`${emailVerifications.attempts} + 1`,
				lockedUntil: sql`CASE WHEN ${emailVerifications.attempts} + 1 >= ${OTP_MAX_ATTEMPTS} THEN ${now + OTP_LOCKOUT_MS} ELSE ${emailVerifications.lockedUntil} END`,
				updatedAt: now,
			})
			.where(eq(emailVerifications.id, row.id))
			.returning({ lockedUntil: emailVerifications.lockedUntil });
		if (after?.lockedUntil && after.lockedUntil > now) {
			return c.json({ error: "Too many attempts. Try again later." }, 429);
		}
		return c.json({ error: "Invalid or expired code" }, 400);
	}

	// Consume the code and open the session in one batch. The session row is only written if the
	// delete removed the code (changes() > 0), so two concurrent requests can't both use it.
	// Drizzle can't put raw SQL in a D1 batch, so this batch uses D1's own API.
	const token = generateToken();
	const tokenHash = await sha256Hex(token);
	const [consumed] = await c.env.DB.batch([
		c.env.DB.prepare("DELETE FROM email_verifications WHERE id = ? AND otp_hash = ? RETURNING id").bind(
			row.id,
			row.otpHash,
		),
		c.env.DB.prepare(
			"INSERT INTO sessions (token_hash, email, expires_at) SELECT ?, ?, ? WHERE changes() > 0",
		).bind(tokenHash, email, now + SESSION_TTL_MS),
	]);
	if (!consumed?.results.length) return c.json({ error: "Invalid or expired code" }, 400);

	setCookie(c, SESSION_COOKIE, token, {
		httpOnly: true,
		secure: true,
		sameSite: "Lax",
		path: "/",
		maxAge: SESSION_TTL_MS / 1000,
	});
	return c.json({ authenticated: true, email });
});

app.post("/v1/webhooks/stripe", async (c) => {
	const signature = c.req.header("stripe-signature");
	if (!signature) return c.json({ error: "Missing signature" }, 400);
	const event = await verifyStripeEvent(c.env, await c.req.text(), signature);
	if (!event) return c.json({ error: "Invalid signature" }, 400);

	const db = createDb(c.env.DB);
	// Stored event and processing job are written together; a redelivered event changes nothing.
	const [stored, queued] = await db.batch([
		db
			.insert(webhookEvents)
			.values({ provider: "stripe", eventId: event.id, type: event.type, payload: event })
			.onConflictDoNothing()
			.returning({ id: webhookEvents.id }),
		enqueue(db, {
			type: "stripe.event",
			payload: { eventId: event.id, type: event.type },
			idempotencyKey: `stripe:${event.id}`,
		}),
	]);

	const jobId = queued[0]?.id;
	if (jobId !== undefined) c.executionCtx.waitUntil(runNow(c.env, db, handlers, jobId));
	return c.json({ received: true, duplicate: stored.length === 0 });
});
