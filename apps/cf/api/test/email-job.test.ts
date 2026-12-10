import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { jobs } from "../src/db/schema.ts";
import { handlers } from "../src/handlers.ts";
import { enqueue, processDue, runNow } from "../src/jobs.ts";
import { db, mockEmailApi, uniqueEmail } from "./helpers.ts";

let restore = () => {};
afterEach(() => restore());

async function queueEmail(to: string) {
	const [row] = await enqueue(db(), {
		type: "email.send",
		payload: { to, templateSlug: "email-verify", variables: { code: "123456" } },
	});
	if (!row) throw new Error("not queued");
	return row.id;
}

describe("email.send job", () => {
	it("sends through the Email API, then keeps only who and which template", async () => {
		const api = mockEmailApi();
		restore = api.restore;
		const to = uniqueEmail("sent");
		const jobId = await queueEmail(to);

		expect(await runNow(env, db(), handlers, jobId)).toBe("done");
		expect(api.sent).toHaveLength(1);
		expect(api.sent[0]?.url).toBe("https://email.test/v1/send");
		expect(api.sent[0]?.authorization).toBe("Bearer test-email-key");
		expect(api.sent[0]?.body).toMatchObject({ to, templateSlug: "email-verify", variables: { code: "123456" } });

		const [job] = await db().select().from(jobs).where(eq(jobs.id, jobId));
		expect(job?.status).toBe("done");
		expect(job?.payload).toEqual({ to, templateSlug: "email-verify" });
	});

	it("is retried by the cron when the Email API fails", async () => {
		let status = 503;
		const api = mockEmailApi(() => status);
		restore = api.restore;
		const jobId = await queueEmail(uniqueEmail("retry"));

		expect(await runNow(env, db(), handlers, jobId)).toBe("failed");
		const [failed] = await db().select().from(jobs).where(eq(jobs.id, jobId));
		expect(failed?.status).toBe("pending");
		expect(failed?.last_error).toMatch(/503/);

		status = 200;
		const result = await processDue(env, db(), handlers, (failed?.run_at.getTime() ?? 0) + 1);
		expect(result.done).toBeGreaterThanOrEqual(1);
		const [retried] = await db().select().from(jobs).where(eq(jobs.id, jobId));
		expect(retried?.status).toBe("done");
		expect(api.sent).toHaveLength(2);
	});
});
