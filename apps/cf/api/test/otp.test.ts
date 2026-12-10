import { createScheduledController, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { sha256Hex } from "../src/crypto.ts";
import { emailVerifications, jobs, sessions } from "../src/db/schema.ts";
import worker from "../src/index.ts";
import { call, db, mockEmailApi, uniqueEmail } from "./helpers.ts";

let restore = () => {};
afterEach(() => restore());

async function requestCode(email: string) {
	const api = mockEmailApi();
	restore = api.restore;
	const response = await call("/v1/email/otp/request", { json: { email } });
	expect(response.status).toBe(200);
	const mail = api.sent.find((m) => m.body.to === email);
	if (!mail) throw new Error("no email was sent");
	return { code: mail.body.variables.code as string, mail };
}

describe("email OTP", () => {
	it("sends the code right away and signs in with it", async () => {
		const email = uniqueEmail("happy");
		const { code, mail } = await requestCode(email);

		expect(mail.url).toBe("https://email.test/v1/send");
		expect(mail.authorization).toBe("Bearer test-email-key");
		expect(mail.body.templateSlug).toBe("email-verify");
		expect(code).toMatch(/^\d{6}$/);

		// The job finished during the request, and its stored payload no longer holds the code.
		const [job] = await db().select().from(jobs).where(eq(jobs.type, "email.send")).orderBy(jobs.id);
		expect(job).toBeDefined();
		const mine = (await db().select().from(jobs)).find((j) => j.payload.to === email);
		expect(mine?.status).toBe("done");
		expect(JSON.stringify(mine?.payload)).not.toContain(code);

		// The stored hash is a keyed HMAC, not the code.
		const row = await db().query.emailVerifications.findFirst({ where: eq(emailVerifications.email, email) });
		expect(row?.otpHash).toMatch(/^[0-9a-f]{64}$/);
		expect(row?.otpHash).not.toContain(code);

		const verified = await call("/v1/email/otp/verify", { json: { email, otp: code } });
		expect(verified.status).toBe(200);
		const cookie = verified.headers.get("set-cookie") ?? "";
		expect(cookie).toMatch(/^nube_session=/);
		expect(cookie).toContain("HttpOnly");
		expect(cookie).toContain("Secure");

		// Only a hash of the session token is stored.
		const token = cookie.split(";")[0]?.split("=")[1] ?? "";
		const stored = await db().select().from(sessions).where(eq(sessions.email, email));
		expect(stored).toHaveLength(1);
		expect(stored[0]?.tokenHash).toBe(await sha256Hex(token));

		// The code is single-use.
		const again = await call("/v1/email/otp/verify", { json: { email, otp: code } });
		expect(again.status).toBe(400);
	});

	it("locks the email after three wrong codes, even for the right code", async () => {
		const email = uniqueEmail("lockout");
		const { code } = await requestCode(email);
		const wrong = code === "000000" ? "111111" : "000000";

		expect((await call("/v1/email/otp/verify", { json: { email, otp: wrong } })).status).toBe(400);
		expect((await call("/v1/email/otp/verify", { json: { email, otp: wrong } })).status).toBe(400);
		expect((await call("/v1/email/otp/verify", { json: { email, otp: wrong } })).status).toBe(429);
		expect((await call("/v1/email/otp/verify", { json: { email, otp: code } })).status).toBe(429);
		expect((await call("/v1/email/otp/request", { json: { email } })).status).toBe(429);
	});

	it("lets only one of two concurrent requests use a code", async () => {
		const email = uniqueEmail("race");
		const { code } = await requestCode(email);
		const results = await Promise.all([
			call("/v1/email/otp/verify", { json: { email, otp: code } }),
			call("/v1/email/otp/verify", { json: { email, otp: code } }),
		]);
		expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
		expect(await db().select().from(sessions).where(eq(sessions.email, email))).toHaveLength(1);
	});

	it("rejects an expired code", async () => {
		const email = uniqueEmail("expired");
		const { code } = await requestCode(email);
		await db()
			.update(emailVerifications)
			.set({ expiresAt: Date.now() - 1 })
			.where(eq(emailVerifications.email, email));
		expect((await call("/v1/email/otp/verify", { json: { email, otp: code } })).status).toBe(400);
	});

	it("rejects bad input", async () => {
		expect((await call("/v1/email/otp/request", { json: { email: "not-an-email" } })).status).toBe(400);
		expect((await call("/v1/email/otp/verify", { json: { email: "a@b.co", otp: "12ab56" } })).status).toBe(400);
	});

	it("retries through the cron when the Email API is down", async () => {
		const email = uniqueEmail("retry");
		let up = false;
		const api = mockEmailApi(() => (up ? 200 : 503));
		restore = api.restore;

		expect((await call("/v1/email/otp/request", { json: { email } })).status).toBe(200);
		const failed = (await db().select().from(jobs)).find((j) => j.payload.to === email);
		expect(failed?.status).toBe("pending");
		expect(failed?.attempts).toBe(1);
		expect(failed?.lastError).toContain("503");
		expect(failed?.runAt).toBeGreaterThan(Date.now());

		// Next cron tick after the backoff delivers it.
		up = true;
		await worker.scheduled(
			createScheduledController({ scheduledTime: (failed?.runAt ?? 0) + 1, cron: "* * * * *" }),
			env,
		);
		const delivered = (await db().select().from(jobs)).find((j) => j.id === failed?.id);
		expect(delivered?.status).toBe("done");
		expect(api.sent.filter((m) => m.body.to === email)).toHaveLength(2);
	});
});
