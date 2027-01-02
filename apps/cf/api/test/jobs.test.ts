import { claimById, claimDue, enqueue, LEASE_MS, processDue } from "@nube-auth/api/runtime/cloudflare/jobs.ts";
import { jobs } from "@nube-auth/api/runtime/cloudflare/schema.ts";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { db } from "../../../packages/api/test/helpers.ts";

beforeEach(async () => {
	await db().delete(jobs);
});

const add = (type: string, extra: Partial<Parameters<typeof enqueue>[1]> = {}) =>
	enqueue(db(), { type, payload: {}, runAt: 1_000, ...extra }, 1_000);

describe("jobs table", () => {
	it("never gives the same job to two runners", async () => {
		for (let i = 0; i < 20; i++) await add("noop");
		const claims = await Promise.all([1, 2, 3, 4].map(() => claimDue(db(), 2_000, 10)));
		const ids = claims.flat().map((j) => j.id);
		expect(ids).toHaveLength(20);
		expect(new Set(ids).size).toBe(20);
	});

	it("backs off after failures and gives up after max_attempts", async () => {
		await add("always-fails", { maxAttempts: 3 });
		const failing = { "always-fails": async () => Promise.reject(new Error("boom")) };

		let now = 1_000;
		const seen: { status: string; attempts: number; delay: number }[] = [];
		for (let i = 0; i < 3; i++) {
			await processDue(db(), failing, now);
			const [job] = await db().select().from(jobs);
			if (!job) throw new Error("job missing");
			seen.push({ status: job.status, attempts: job.attempts, delay: job.run_at.getTime() - now });
			now = job.run_at.getTime();
		}
		expect(seen.map((s) => [s.status, s.attempts])).toEqual([
			["pending", 1],
			["pending", 2],
			["dead", 3],
		]);
		// 30 s after the first failure, then 60 s (measured from when the failure was recorded).
		expect(seen[0]?.delay).toBeGreaterThanOrEqual(30_000);
		expect(seen[1]?.delay).toBeGreaterThanOrEqual(60_000);
		const [dead] = await db().select().from(jobs);
		expect(dead?.last_error).toBe("boom");
	});

	it("reclaims a job whose runner died, once the lease expires", async () => {
		const [row] = await add("noop");
		const first = await claimById(db(), row?.id ?? -1, 2_000);
		expect(first?.status).toBe("running");
		expect(await claimDue(db(), 2_000 + LEASE_MS - 1)).toHaveLength(0);
		const retaken = await claimDue(db(), 2_000 + LEASE_MS);
		expect(retaken.map((j) => j.attempts)).toEqual([2]);
	});

	it("ignores a second enqueue with the same idempotency key", async () => {
		const first = await add("noop", { idempotencyKey: "stripe:evt_1" });
		const second = await add("noop", { idempotencyKey: "stripe:evt_1" });
		expect(first).toHaveLength(1);
		expect(second).toHaveLength(0);
		expect(await db().select().from(jobs)).toHaveLength(1);
	});

	it("claims only what it runs at once, so slow jobs are not taken over while they wait", async () => {
		for (let i = 0; i < 12; i++) await add("slow");
		const reserved: number[] = [];
		const ran: number[] = [];
		const slow = async (job: { payload: unknown }) => {
			ran.push((job as unknown as { id: number }).id);
			reserved.push((await db().select().from(jobs).where(eq(jobs.status, "running"))).length);
			return undefined;
		};
		expect(await processDue(db(), { slow }, 2_000)).toEqual({ claimed: 12, done: 12, failed: 0 });
		expect(new Set(ran).size).toBe(12);
		expect(Math.max(...reserved)).toBeLessThanOrEqual(5);
	});

	it("rolls back a whole db.batch when one statement fails", async () => {
		const d = db();
		const row = { type: "noop", payload: {}, run_at: new Date(1) };
		// The second insert reuses the primary key, so the batch must fail and keep nothing.
		await expect(
			d.batch([d.insert(jobs).values({ id: 42, ...row }), d.insert(jobs).values({ id: 42, ...row })]),
		).rejects.toThrow(/UNIQUE constraint failed: jobs\.id/);
		expect(await d.select().from(jobs)).toHaveLength(0);
	});
});
