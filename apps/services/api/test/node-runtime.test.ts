// What only the Node runtime does: Redis counters, BullMQ jobs, and trusting the caller's address.

import { backgroundSettled, clientIp, waitUntil } from "@nube-auth/api/runtime/node/context.ts";
import { getDb } from "@nube-auth/api/runtime/node/db.ts";
import { enqueueNow, queueFor, startSchedule } from "@nube-auth/api/runtime/node/jobs.ts";
import { hitCounter, withinMinuteLimit } from "@nube-auth/api/runtime/node/rate-limit.ts";
import { getRedis } from "@nube-auth/api/runtime/node/redis.ts";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vite-plus/test";

describe("rate limits in Redis", () => {
	it("count every hit, even at once, and start again after the window", async () => {
		const hits = await Promise.all(Array.from({ length: 20 }, () => hitCounter("burst", 1)));
		expect(hits.map((hit) => hit.count).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
		expect(Math.max(...hits.map((hit) => hit.resetAt))).toBeLessThanOrEqual(Date.now() + 1000);
		await new Promise((resolve) => setTimeout(resolve, 1100));
		expect((await hitCounter("burst", 1)).count).toBe(1);
	});

	it("never leave a counter that does not expire", async () => {
		await hitCounter("expiring", 60);
		expect(await getRedis().pttl("rl:expiring")).toBeGreaterThan(0);
	});

	it("refuse the request after the last allowed one", async () => {
		const answers: boolean[] = [];
		for (let i = 0; i < 101; i++) answers.push(await withinMinuteLimit("api", "caller"));
		expect(answers.filter(Boolean)).toHaveLength(100);
		expect(answers.at(-1)).toBe(false);
	});
});

describe("jobs in BullMQ", () => {
	it("ignore a second job with the same key", async () => {
		const job = { type: "test.keyed", payload: { n: 1 }, idempotencyKey: "a:b:1" };
		await enqueueNow(job);
		await enqueueNow({ ...job, payload: { n: 2 } });
		const jobs = await queueFor("test.keyed").getJobs();
		expect(jobs.map((queued) => queued.data)).toEqual([{ n: 1 }]);
	});

	it("run a schedule once, however many workers start it", async () => {
		const task = vi.fn(async () => undefined);
		const schedules = await Promise.all([1, 2, 3].map(() => startSchedule("test.schedule", 60_000, task)));
		await vi.waitFor(() => expect(task).toHaveBeenCalled(), { timeout: 3000 });
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(task).toHaveBeenCalledTimes(1);
		await Promise.all(schedules.map((schedule) => schedule.close()));
	});
});

describe("Postgres", () => {
	it("gives counts, sums and divisions as numbers", async () => {
		const [row] = (
			await getDb().execute(
				sql`select count(*) as n, sum(n) as total, sum(n) / 100.0 as amount from (values (999), (1)) v(n)`,
			)
		).rows;
		expect(row).toEqual({ n: 2, total: 1000, amount: 10 });
	});
});

describe("the request context", () => {
	it("waits for background work, and outlives its failures", async () => {
		const done = vi.fn();
		waitUntil(new Promise((resolve) => setTimeout(resolve, 20)).then(done));
		waitUntil(Promise.reject(new Error("boom")));
		await backgroundSettled();
		expect(done).toHaveBeenCalled();
	});

	it("takes the caller's address only from the header the proxy sets", async () => {
		const app = new Hono().get("/", (c) => c.text(clientIp(c) ?? "none"));
		const headers = { "x-forwarded-for": "6.6.6.6", "x-real-ip": "7.7.7.7" };
		expect(await (await app.request("/", { headers })).text()).toBe("none");
		expect(await (await app.request("/", { headers: { ...headers, "cf-connecting-ip": "8.8.8.8" } })).text()).toBe(
			"8.8.8.8",
		);
	});
});
