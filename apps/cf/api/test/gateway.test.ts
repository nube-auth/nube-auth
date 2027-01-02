import { createScheduledController, env } from "cloudflare:test";
import { ADMIN_INACTIVITY_TIMEOUT, ADMIN_SESSION_TTL } from "@nube-auth/api/config/constants.ts";
import { sessionHandle, sessionStore } from "@nube-auth/api/platform/app-sessions.ts";
import { putOneTimeCode, takeOneTimeCode } from "@nube-auth/api/platform/one-time-codes.ts";
import {
	app_sessions,
	one_time_codes,
	rate_limits,
	sessions,
	users,
} from "@nube-auth/api/runtime/cloudflare/schema.ts";
import { createId } from "@nube-auth/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";
import worker from "../src/index.ts";
import { adminUser } from "./admin-helpers.ts";
import { APP_SECRET, client, seedApp } from "./gateway-helpers.ts";
import { db, uniqueEmail } from "./helpers.ts";

/** A user with a live core session, as sign-in leaves them. */
async function seedCoreSession() {
	const d = db();
	const [user] = await d
		.insert(users)
		.values({ public_id: createId("user"), primary_email: uniqueEmail("core") })
		.returning();
	const [session] = await d
		.insert(sessions)
		.values({
			public_id: createId("session"),
			user_id: user!.id,
			expires_at: new Date(Date.now() + 3_600_000),
		})
		.returning();
	return { user: user!, session: session! };
}

it.each(["/v1/admin/me", "/v1/me"])("answers an unsigned dashboard request to %s with 401", async (path) => {
	const response = await client().get(path);
	expect(response.status).toBe(401);
	expect(await response.json()).toEqual({ error: "Unauthorized" });
});

describe("core is not reachable from outside", () => {
	it("answers 404 for core's paths, even when signed in and sending the headers core trusts", async () => {
		const { user, session } = await seedCoreSession();
		const app = await seedApp();
		const caller = client();
		await sessionStore.setAppSession("core-probe-token", user.public_id, app.public_id, 3600, {
			coreSessionId: session.public_id,
		});
		const trusted = {
			authorization: "Bearer core-probe-token",
			"x-nube-user-id": user.public_id,
			"x-nube-session-id": session.public_id,
		};
		expect((await caller.get("/v1/me", trusted)).status).toBe(200);

		for (const path of [
			`/v1/edge/users/${user.public_id}`,
			`/v1/edge/apps/${app.public_id}/client-secret-hash`,
			`/v1/edge/apps/${app.public_id}/security-settings`,
		]) {
			expect((await caller.get(path, trusted)).status, path).toBe(404);
		}
		const exchange = await caller.post("/v1/auth/exchange", { sessionId: session.public_id }, trusted);
		expect(exchange.status).toBe(404);
		expect(await exchange.text()).not.toContain(user.public_id);
	});
});

describe("rate limits", () => {
	it("allows 10 auth requests per address and path in 5 minutes (D1 counter)", async () => {
		const caller = client();
		const statuses: number[] = [];
		for (let i = 0; i < 11; i++) {
			const response = await caller.post("/v1/auth/token", { code: "nope", app_id: "nope" });
			statuses.push(response.status);
			if (i === 0) {
				expect(response.headers.get("x-nube-ratelimit-limit")).toBe("10");
				expect(response.headers.get("x-nube-ratelimit-remaining")).toBe("9");
			}
			if (i === 10) expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
		}
		expect(statuses).toEqual([...Array(10).fill(400), 429]);

		// Another address has its own allowance.
		expect((await client().post("/v1/auth/token", { code: "nope", app_id: "nope" })).status).toBe(400);
	});

	it("does not count trusted app backends", async () => {
		const app = await seedApp();
		const caller = client();
		const statuses: number[] = [];
		for (let i = 0; i < 12; i++) {
			const response = await caller.post(
				`/v1/auth/token?app=${app.public_id}`,
				{ code: "nope", app_id: app.public_id },
				{ "x-nube-app-secret": APP_SECRET },
			);
			statuses.push(response.status);
		}
		expect(statuses.every((s) => s === 400)).toBe(true);

		// A wrong secret is not trusted.
		const wrong = client();
		for (let i = 0; i < 10; i++) {
			await wrong.post(`/v1/auth/token?app=${app.public_id}`, {}, { "x-nube-app-secret": "wrong" });
		}
		const limited = await wrong.post(`/v1/auth/token?app=${app.public_id}`, {}, { "x-nube-app-secret": "wrong" });
		expect(limited.status).toBe(429);
	});

	it("applies the per-minute binding to signed-in /v1/me routes", async () => {
		const { user, session } = await seedCoreSession();
		await sessionStore.setAppSession("busy-token", user.public_id, "user-dashboard", 3600, {
			coreSessionId: session.public_id,
		});
		const caller = client();
		const statuses: number[] = [];
		for (let i = 0; i < 101; i++) {
			const response = await caller.get("/v1/me/sessions", { authorization: "Bearer busy-token" });
			statuses.push(response.status);
		}
		expect(statuses.slice(0, 100).every((s) => s === 200)).toBe(true);
		expect(statuses[100]).toBe(429);
	});
});

describe("per-app CORS and allowed hosts", () => {
	it("answers a preflight from an origin the app allows", async () => {
		const app = await seedApp({ cors_origins: ["*.customer.test"] });
		const allowed = await client().send(`/v1/auth/token?app=${app.public_id}`, {
			method: "OPTIONS",
			headers: { origin: "https://shop.customer.test" },
		});
		expect(allowed.status).toBe(204);
		expect(allowed.headers.get("access-control-allow-origin")).toBe("https://shop.customer.test");
		expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");

		const other = await client().send(`/v1/auth/token?app=${app.public_id}`, {
			method: "OPTIONS",
			headers: { origin: "https://evil.test" },
		});
		expect(other.headers.get("access-control-allow-origin")).toBeNull();
	});

	it("refuses localhost origins outside development", async () => {
		const response = await client().send("/v1/auth/status", {
			method: "OPTIONS",
			headers: { origin: "http://localhost:5173" },
		});
		expect(response.headers.get("access-control-allow-origin")).toBeNull();
	});

	it("refuses auth requests from hosts the app has not allowed", async () => {
		const app = await seedApp({ allowed_hosts: ["app.customer.test"] });
		const blocked = await client().get(`/v1/auth/status?app=${app.public_id}`, { origin: "https://evil.test" });
		expect(blocked.status).toBe(403);
		const fine = await client().get(`/v1/auth/status?app=${app.public_id}`, {
			origin: "https://app.customer.test",
		});
		expect(fine.status).toBe(401); // allowed through; no session
	});
});

describe("health", () => {
	it("reports the database", async () => {
		const response = await client().get("/health");
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ service: "gateway", database: "ok", status: "ok" });
		expect((await client().get("/ready")).status).toBe(200);
		expect((await client().get("/live")).status).toBe(200);
	});
});

describe("expiry", () => {
	it("caps an active admin session at its original deadline", async () => {
		const admin = await adminUser();
		const deadline = Date.now() + 60_000;
		const createdAt = deadline - ADMIN_SESSION_TTL * 1000;
		const session = (await sessionStore.getAppSession(admin.token))!;
		const token = eq(app_sessions.token_hash, sessionHandle(admin.token));
		await db()
			.update(app_sessions)
			.set({
				data: { ...session, metadata: { ...session.metadata, createdAt } },
				// A session is written again only when its last write is over a minute old.
				last_seen_at: new Date(Date.now() - 2 * 60_000),
			})
			.where(token);

		expect((await admin.read("/v1/admin/me")).status).toBe(200);
		const [updated] = await db().select().from(app_sessions).where(token);
		expect(updated!.expires_at.getTime()).toBe(deadline);
	});

	it.each([
		["createdAt", ADMIN_SESSION_TTL, "ADMIN_SESSION_EXPIRED"],
		["last_seen_at", ADMIN_INACTIVITY_TIMEOUT, "ADMIN_INACTIVITY_TIMEOUT"],
	])("ends a stored admin session when %s reaches its limit", async (field, limit, code) => {
		const admin = await adminUser();
		const { lastSeenAt: _, ...session } = (await sessionStore.getAppSession(admin.token))!;
		const past = Date.now() - limit * 1000;
		await db()
			.update(app_sessions)
			.set(
				field === "createdAt"
					? { data: { ...session, metadata: { ...session.metadata, createdAt: past } } }
					: { last_seen_at: new Date(past) },
			)
			.where(eq(app_sessions.token_hash, sessionHandle(admin.token)));

		const response = await admin.read("/v1/admin/me");
		expect(response.status).toBe(401);
		expect(await response.json()).toMatchObject({ code });
	});

	it("an expired single-use code cannot be taken", async () => {
		await putOneTimeCode("exchange", "expired-code", { sessionToken: "x" }, -1);
		expect(await takeOneTimeCode("exchange", "expired-code")).toBeNull();
	});

	it("a code of one kind cannot be taken as another", async () => {
		await putOneTimeCode("magic_link", "same-value", { email: "a@b.test" }, 60);
		expect(await takeOneTimeCode("exchange", "same-value")).toBeNull();
		expect(await takeOneTimeCode("magic_link", "same-value")).toEqual({ email: "a@b.test" });
	});

	it("an expired session is not returned", async () => {
		const { user } = await seedCoreSession();
		await sessionStore.setAppSession("expired-token", user.public_id, "user-dashboard", -1);
		expect(await sessionStore.getAppSession("expired-token")).toBeNull();
	});

	it("the cron deletes expired sessions, codes and rate-limit windows", async () => {
		const { user } = await seedCoreSession();
		await sessionStore.setAppSession("cron-expired", user.public_id, "user-dashboard", -1);
		await sessionStore.setAppSession("cron-live", user.public_id, "user-dashboard", 3600);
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
});
