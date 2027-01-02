import { handlers } from "@nube-auth/api/handlers.ts";
import { enqueue, processDue, purgeOldJobs, runNow } from "@nube-auth/api/runtime/cloudflare/jobs.ts";
import { jobs } from "@nube-auth/api/runtime/cloudflare/schema.ts";
import { eq, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { db, mockEmailApi, uniqueEmail } from "../../../packages/api/test/helpers.ts";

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

		expect(await runNow(db(), handlers, jobId)).toBe("done");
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

		expect(await runNow(db(), handlers, jobId)).toBe("failed");
		const [failed] = await db().select().from(jobs).where(eq(jobs.id, jobId));
		expect(failed?.status).toBe("pending");
		expect(failed?.last_error).toMatch(/503/);

		status = 200;
		const result = await processDue(db(), handlers, (failed?.run_at.getTime() ?? 0) + 1);
		expect(result.done).toBeGreaterThanOrEqual(1);
		const [retried] = await db().select().from(jobs).where(eq(jobs.id, jobId));
		expect(retried?.status).toBe("done");
		expect(api.sent).toHaveLength(2);
	});

	it("drops the code once an email has failed for good", async () => {
		const api = mockEmailApi(() => 503);
		restore = api.restore;
		const to = uniqueEmail("dead");
		const [row] = await enqueue(db(), {
			type: "email.send",
			payload: { to, templateSlug: "email-verify", variables: { code: "123456" } },
			maxAttempts: 1,
		});
		expect(await runNow(db(), handlers, row!.id)).toBe("failed");
		const [job] = await db().select().from(jobs).where(eq(jobs.id, row!.id));
		expect(job?.status).toBe("dead");
		expect(job?.payload).toEqual({ to, templateSlug: "email-verify" });
	});

	it("purges finished jobs after a week and failed ones after a month, never waiting ones", async () => {
		const now = new Date();
		const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
		const add = async (status: "done" | "dead" | "pending", days: number) => {
			const [row] = await db()
				.insert(jobs)
				.values({ type: "purge.test", payload: {}, status, run_at: ago(days) })
				.returning();
			return row!.id;
		};
		const old = [await add("done", 8), await add("dead", 31)];
		const kept = [await add("done", 6), await add("dead", 29), await add("pending", 60)];
		await purgeOldJobs(db(), now);
		const left = await db()
			.select({ id: jobs.id })
			.from(jobs)
			.where(inArray(jobs.id, [...old, ...kept]));
		expect(left.map((job) => job.id).sort((a, b) => a - b)).toEqual(kept);
		await db().delete(jobs).where(inArray(jobs.id, kept));
	});
});
