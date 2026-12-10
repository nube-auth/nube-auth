import { createSessionCookie } from "@nube-auth/auth";
import { createId } from "@nube-auth/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";
import { app_users, apps, audit_logs, licenses, plans, sessions, users } from "../src/db/schema.ts";
import { sessionStore } from "../src/platform/app-sessions.ts";
import { APP_SECRET, client, uniqueIp } from "./gateway-helpers.ts";
import { db, uniqueEmail } from "./helpers.ts";

let n = 0;

/** A signed-in admin dashboard user: a core session, a gateway admin session and its CSRF token. */
async function adminUser() {
	const d = db();
	const email = uniqueEmail("admin");
	const [user] = await d
		.insert(users)
		.values({ public_id: createId("user"), primary_email: email })
		.returning();
	const [session] = await d
		.insert(sessions)
		.values({ public_id: createId("session"), user_id: user!.id, expires_at: new Date(Date.now() + 3_600_000) })
		.returning();
	const token = `admin-token-${++n}-${Date.now()}`;
	const csrf = `csrf-${n}-${Date.now()}`;
	await sessionStore.setAppSession(
		token,
		user!.public_id,
		"admin-dashboard",
		3600,
		{
			coreSessionId: session!.public_id,
			csrfToken: csrf,
			sessionType: "admin",
			createdAt: Date.now(),
			lastActivityAt: Date.now(),
		},
		{},
	);
	const ip = uniqueIp();
	const http = client(ip);
	const cookie = `nube_admin_session=${createSessionCookie(token).value}; nube_csrf_token=${csrf}`;
	const read = (path: string) => http.get(path, { cookie });
	const write = (method: string, path: string, json?: unknown, csrfHeader = csrf) =>
		http.send(path, {
			method,
			headers: { cookie, "x-nube-csrf-token": csrfHeader, "content-type": "application/json" },
			...(json === undefined ? {} : { body: JSON.stringify(json) }),
		});
	return { user: user!, email, token, cookie, csrf, read, write, http };
}

async function createProject(admin: Awaited<ReturnType<typeof adminUser>>) {
	const response = await admin.write("POST", "/v1/admin/projects", { name: `Project ${++n}` });
	expect(response.status).toBe(201);
	return ((await response.json()) as { id: string }).id;
}

async function createApp(admin: Awaited<ReturnType<typeof adminUser>>, projectId: string) {
	const response = await admin.write("POST", `/v1/admin/projects/${projectId}/apps`, {
		name: `App ${++n}`,
		redirectUris: ["https://app.example.test/callback"],
	});
	expect(response.status).toBe(201);
	return (await response.json()) as { id: string; clientSecret?: string; credentials?: { clientSecret?: string } };
}

describe("admin routes through the gateway", () => {
	it("an admin creates a project and an app, lists them and sees themselves as owner", async () => {
		const admin = await adminUser();
		const projectId = await createProject(admin);
		const app = await createApp(admin, projectId);

		const projects = await admin.read("/v1/admin/projects");
		expect(projects.status).toBe(200);
		expect(JSON.stringify(await projects.json())).toContain(projectId);

		const apps = await admin.read(`/v1/admin/projects/${projectId}/apps`);
		expect(JSON.stringify(await apps.json())).toContain(app.id);

		const one = await admin.read(`/v1/admin/projects/${projectId}/apps/${app.id}`);
		expect(one.status).toBe(200);

		const stats = await admin.read(`/v1/admin/projects/${projectId}/stats`);
		expect(stats.status).toBe(200);
	});

	it("needs a session cookie, and refuses app bearer tokens", async () => {
		const admin = await adminUser();
		expect((await client().get("/v1/admin/projects")).status).toBe(401);
		const bearer = await admin.http.get("/v1/admin/projects", { authorization: `Bearer ${admin.token}` });
		expect(bearer.status).toBe(401);
	});

	it("needs the CSRF token on writes", async () => {
		const admin = await adminUser();
		const missing = await admin.http.send("/v1/admin/projects", {
			method: "POST",
			headers: { cookie: admin.cookie, "content-type": "application/json" },
			body: JSON.stringify({ name: "No CSRF" }),
		});
		expect(missing.status).toBe(403);
		const wrong = await admin.write("POST", "/v1/admin/projects", { name: "Wrong CSRF" }, "not-the-token");
		expect(wrong.status).toBe(403);
	});

	it("keeps one team's projects from another's", async () => {
		const owner = await adminUser();
		const stranger = await adminUser();
		const projectId = await createProject(owner);
		const app = await createApp(owner, projectId);

		expect((await stranger.read(`/v1/admin/projects/${projectId}`)).status).toBe(403);
		expect((await stranger.read(`/v1/admin/projects/${projectId}/apps/${app.id}`)).status).toBe(403);
		expect((await stranger.write("PATCH", `/v1/admin/projects/${projectId}`, { name: "Mine now" })).status).toBe(
			403,
		);
		expect((await stranger.write("DELETE", `/v1/admin/projects/${projectId}`)).status).toBe(403);
		expect(JSON.stringify(await (await stranger.read("/v1/admin/projects")).json())).not.toContain(projectId);
	});

	it("lets a plain member read but not change a project", async () => {
		const owner = await adminUser();
		const member = await adminUser();
		const projectId = await createProject(owner);
		const added = await owner.write("POST", `/v1/admin/projects/${projectId}/members`, {
			email: member.email,
			role: "member",
		});
		expect(added.status).toBeLessThan(300);

		expect((await member.read(`/v1/admin/projects/${projectId}`)).status).toBe(200);
		expect((await member.write("PATCH", `/v1/admin/projects/${projectId}`, { name: "Renamed" })).status).toBe(403);
		expect((await member.write("POST", `/v1/admin/projects/${projectId}/apps`, { name: "Nope" })).status).toBe(403);
	});

	it("a regenerated app secret replaces the old one at once", async () => {
		const admin = await adminUser();
		const projectId = await createProject(admin);
		const app = await createApp(admin, projectId);
		const first = await admin.write("POST", `/v1/admin/projects/${projectId}/apps/${app.id}/regenerate-secret`);
		expect(first.status).toBe(200);
		const secret = ((await first.json()) as { clientSecret: string }).clientSecret;
		expect(secret).toBeTruthy();

		const trusted = (s: string) => client().post(`/v1/auth/token?app=${app.id}`, {}, { "x-nube-app-secret": s });
		// A trusted backend is not rate limited: 12 calls from one address all get through.
		const caller = client();
		const answers: number[] = [];
		for (let i = 0; i < 12; i++) {
			answers.push(
				(await caller.post(`/v1/auth/token?app=${app.id}`, {}, { "x-nube-app-secret": secret })).status,
			);
		}
		expect(answers.every((s) => s === 400)).toBe(true);

		const second = await admin.write("POST", `/v1/admin/projects/${projectId}/apps/${app.id}/regenerate-secret`);
		const newSecret = ((await second.json()) as { clientSecret: string }).clientSecret;
		expect(newSecret).not.toBe(secret);
		const old = client();
		for (let i = 0; i < 10; i++)
			await old.post(`/v1/auth/token?app=${app.id}`, {}, { "x-nube-app-secret": secret });
		expect((await old.post(`/v1/auth/token?app=${app.id}`, {}, { "x-nube-app-secret": secret })).status).toBe(429);
		expect((await trusted(newSecret)).status).toBe(400);
		void APP_SECRET;
	});

	it("records the caller's address from the connection, not from forwarding headers", async () => {
		const admin = await adminUser();
		const projectId = await createProject(admin);
		const app = await createApp(admin, projectId);
		const response = await admin.http.send(`/v1/admin/projects/${projectId}/apps/${app.id}/regenerate-secret`, {
			method: "POST",
			headers: { cookie: admin.cookie, "x-nube-csrf-token": admin.csrf, "x-forwarded-for": "203.0.113.9" },
		});
		expect(response.status).toBe(200);
		const rows = await db().select().from(audit_logs).where(eq(audit_logs.action, "app.secret.regenerated"));
		const mine = rows.filter((row) => row.entity_id === app.id);
		expect(mine.map((row) => row.ip_address)).toEqual([admin.http.ip]);
	});

	it("removing a user from an app ends their sessions and every license they hold there", async () => {
		const admin = await adminUser();
		const projectId = await createProject(admin);
		const created = await createApp(admin, projectId);
		const [app] = await db().select().from(apps).where(eq(apps.public_id, created.id));
		const member = await adminUser();
		await db().insert(app_users).values({ app_id: app!.id, user_id: member.user.id });
		const [plan] = await db()
			.insert(plans)
			.values({ public_id: createId("plan"), app_id: app!.id, name: "Pro", slug: `pro-${++n}` })
			.returning();
		for (let i = 0; i < 2; i++) {
			await db()
				.insert(licenses)
				.values({
					public_id: createId("license"),
					plan_id: plan!.id,
					user_id: member.user.id,
					app_id: app!.id,
					source_ref: `ref-${++n}`,
				});
		}
		await db()
			.insert(sessions)
			.values({
				public_id: createId("session"),
				user_id: member.user.id,
				app_id: app!.id,
				expires_at: new Date(Date.now() + 3_600_000),
			});

		const response = await admin.write(
			"POST",
			`/v1/admin/projects/${projectId}/apps/${created.id}/users/${member.user.public_id}`,
		);
		expect(response.status).toBe(200);
		expect(((await response.json()) as { cleanup: Record<string, unknown> }).cleanup).toEqual({
			revokedSessions: 1,
			endedSubscriptions: 0,
			deactivatedActivations: 0,
			licenseRemoved: true,
			licensesRemoved: 2,
			removedAppMembership: true,
		});
		const left = await db().select().from(licenses).where(eq(licenses.user_id, member.user.id));
		expect(left.every((row) => row.deleted_at !== null)).toBe(true);
		expect(await db().select().from(app_users).where(eq(app_users.user_id, member.user.id))).toHaveLength(0);
	});

	it("is not reachable on core's own path without the gateway", async () => {
		const admin = await adminUser();
		// The gateway's /v1/admin route is the only way in, and it needs a session.
		expect((await client().get("/v1/admin/me", { "x-nube-user-id": admin.user.public_id })).status).toBe(401);
	});
});
