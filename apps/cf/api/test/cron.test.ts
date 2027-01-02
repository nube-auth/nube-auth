import { createScheduledController, env } from "cloudflare:test";
import { sessionHandle, sessionStore } from "@nube-auth/api/platform/app-sessions.ts";
import { putOneTimeCode } from "@nube-auth/api/platform/one-time-codes.ts";
import { createDb } from "@nube-auth/api/runtime/cloudflare/db.ts";
import { app_sessions, one_time_codes, rate_limits, users } from "@nube-auth/api/runtime/cloudflare/schema.ts";
import { createId } from "@nube-auth/shared";
import { eq } from "drizzle-orm";
import { expect, it } from "vite-plus/test";
import worker from "../src/index.ts";

const db = () => createDb(env.DB);

it("the cron deletes expired sessions, codes and rate-limit windows", async () => {
	const [user] = await db()
		.insert(users)
		.values({ public_id: createId("user") })
		.returning();
	await sessionStore.setAppSession("cron-expired", user!.public_id, "user-dashboard", -1);
	await sessionStore.setAppSession("cron-live", user!.public_id, "user-dashboard", 3600);
	await putOneTimeCode("exchange", "cron-expired-code", {}, -1);
	await db()
		.insert(rate_limits)
		.values({ key: "cron-test", count: 1, reset_at: new Date(Date.now() - 1000) });

	await worker.scheduled(createScheduledController({ scheduledTime: Date.now() }), env);

	const handles = (await db().select({ h: app_sessions.token_hash }).from(app_sessions)).map((r) => r.h);
	expect(handles).not.toContain(sessionHandle("cron-expired"));
	expect(handles).toContain(sessionHandle("cron-live"));
	const codes = await db().select().from(one_time_codes);
	expect(codes.filter((code) => code.expires_at.getTime() <= Date.now())).toEqual([]);
	expect(await db().select().from(rate_limits).where(eq(rate_limits.key, "cron-test"))).toHaveLength(0);
});
