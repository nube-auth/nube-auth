import { createId, ProjectOverviewResponseSchema } from "@nube-auth/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vite-plus/test";
import { app_users, apps, audit_logs, licenses, plans, sessions } from "#runtime/schema.ts";
import { adminUser, createApp, createProject, next } from "./admin-helpers.ts";
import { APP_SECRET, client } from "./gateway-helpers.ts";
import { db, mockEmailApi, uniqueEmail } from "./helpers.ts";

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

	it("loads an empty project overview", async () => {
		const admin = await adminUser();
		const projectId = await createProject(admin);
		const response = await admin.read(`/v1/admin/projects/${projectId}/overview`);
		expect(response.status).toBe(200);
		const overview = ProjectOverviewResponseSchema.parse(await response.json());
		expect(overview.project.id).toBe(projectId);
		expect(overview.apps).toEqual([]);
		expect(overview.members).toMatchObject([{ userId: admin.user.public_id, name: null, role: "owner" }]);
		expect(overview.stats).toEqual({
			totalApps: 0,
			totalUsers: 0,
			totalLicenses: 0,
			activeLicenses: 0,
			totalRevenue: 0,
			revenueByCurrency: {},
			testRevenueByCurrency: {},
		});
	});

	it("aggregates overview stats across apps while excluding test data", async () => {
		const admin = await adminUser();
		const projectId = await createProject(admin);
		const [first, second, testApp] = await Promise.all([
			createApp(admin, projectId),
			createApp(admin, projectId),
			createApp(admin, projectId),
		]);
		const database = db();
		const getApp = async (id: string) => (await database.select().from(apps).where(eq(apps.public_id, id)))[0]!;
		const [firstRow, secondRow, testRow] = await Promise.all([
			getApp(first.id),
			getApp(second.id),
			getApp(testApp.id),
		]);
		const testUser = await adminUser();
		await database.update(apps).set({ is_test: true }).where(eq(apps.id, testRow.id));
		await database.insert(app_users).values([
			{ app_id: firstRow.id, user_id: admin.user.id },
			{ app_id: secondRow.id, user_id: admin.user.id },
			{ app_id: testRow.id, user_id: testUser.user.id },
		]);
		const [plan] = await database
			.insert(plans)
			.values({ public_id: createId("plan"), app_id: firstRow.id, name: "Pro", slug: `pro-${next()}` })
			.returning();
		const license = { plan_id: plan!.id, user_id: admin.user.id, app_id: firstRow.id };
		await database.insert(licenses).values([
			{ ...license, public_id: createId("license"), source_ref: "trial", status: "trialing" },
			{ ...license, public_id: createId("license"), source_ref: "expired", status: "expired" },
			{ ...license, public_id: createId("license"), source_ref: "test", status: "active", is_test: true },
		]);

		const response = await admin.read(`/v1/admin/projects/${projectId}/overview`);
		expect(response.status).toBe(200);
		const overview = ProjectOverviewResponseSchema.parse(await response.json());
		expect(overview.stats).toEqual({
			totalApps: 2,
			totalUsers: 1,
			totalLicenses: 2,
			activeLicenses: 1,
			totalRevenue: 0,
			revenueByCurrency: {},
			testRevenueByCurrency: {},
		});
		expect(overview.apps).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: first.id,
					stats: { users: 1, licenses: 2, revenue: 0, revenueByCurrency: {}, testRevenueByCurrency: {} },
				}),
				expect.objectContaining({
					id: second.id,
					stats: { users: 1, licenses: 0, revenue: 0, revenueByCurrency: {}, testRevenueByCurrency: {} },
				}),
				expect.objectContaining({ id: testApp.id, stats: null }),
			]),
		);
	});

	it("counts new users per week once per person, and licenses in use per plan", async () => {
		const admin = await adminUser();
		const projectId = await createProject(admin);
		const [first, second] = [await createApp(admin, projectId), await createApp(admin, projectId)];
		const database = db();
		const appRow = async (id: string) => (await database.select().from(apps).where(eq(apps.public_id, id)))[0]!;
		const [one, two] = [await appRow(first.id), await appRow(second.id)];
		const people = [await adminUser(), await adminUser(), await adminUser()];
		const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
		await database.insert(app_users).values([
			{ app_id: one.id, user_id: people[0]!.user.id, created_at: daysAgo(10) },
			// The same person in a second app is not new again.
			{ app_id: two.id, user_id: people[0]!.user.id, created_at: daysAgo(1) },
			{ app_id: one.id, user_id: people[1]!.user.id, created_at: daysAgo(2) },
			{ app_id: one.id, user_id: people[2]!.user.id, created_at: daysAgo(200) },
		]);
		const [plan] = await database
			.insert(plans)
			.values({ public_id: createId("plan"), app_id: one.id, name: "Pro", slug: `pro-${next()}` })
			.returning();
		const license = { plan_id: plan!.id, app_id: one.id };
		await database.insert(licenses).values([
			{ ...license, user_id: people[0]!.user.id, public_id: createId("license"), status: "active" },
			{ ...license, user_id: people[1]!.user.id, public_id: createId("license"), status: "expired" },
		]);

		const stats = (await (await admin.read(`/v1/admin/projects/${projectId}/stats`)).json()) as {
			newUsersByWeek: number[];
			licensesInUseByPlan: unknown[];
		};
		expect(stats.newUsersByWeek).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
		expect(stats.licensesInUseByPlan).toEqual([{ plan: "Pro", app: one.name, count: 1 }]);
		const ofApp = await (await admin.read(`/v1/admin/projects/${projectId}/apps/${two.public_id}/stats`)).json();
		expect(ofApp).toMatchObject({ newUsersByWeek: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], licensesInUseByPlan: [] });
	});

	it("lists every license a user has, and names the app and the customer in the list of all licenses", async () => {
		const admin = await adminUser();
		const projectId = await createProject(admin);
		const app = await createApp(admin, projectId);
		const database = db();
		const row = (await database.select().from(apps).where(eq(apps.public_id, app.id)))[0]!;
		const customer = await adminUser();
		await database.insert(app_users).values({ app_id: row.id, user_id: customer.user.id });
		const [plan] = await database
			.insert(plans)
			.values({ public_id: createId("plan"), app_id: row.id, name: "Pro", slug: `pro-${next()}` })
			.returning();
		const license = { plan_id: plan!.id, app_id: row.id, user_id: customer.user.id };
		await database.insert(licenses).values([
			{ ...license, public_id: createId("license"), source_ref: "a", status: "active" },
			{ ...license, public_id: createId("license"), source_ref: "b", status: "suspended" },
		]);
		const { users } = (await (await admin.read(`/v1/admin/projects/${projectId}/apps/${app.id}/users`)).json()) as {
			users: { licenses: { plan: string; status: string }[] }[];
		};
		expect(users[0]!.licenses.map((owned) => `${owned.plan} ${owned.status}`).sort()).toEqual([
			"Pro active",
			"Pro suspended",
		]);
		const all = (await (await admin.read("/v1/admin/licenses")).json()) as { licenses: unknown[] };
		expect(all.licenses).toHaveLength(2);
		expect(all.licenses[0]).toMatchObject({ appName: row.name, projectId, userEmail: customer.email });
	});

	it("needs a session cookie, and refuses app bearer tokens", async () => {
		const admin = await adminUser();
		expect((await client().get("/v1/admin/projects")).status).toBe(401);
		const bearer = await admin.http.get("/v1/admin/projects", { authorization: `Bearer ${admin.token}` });
		expect(bearer.status).toBe(401);
	});

	it("an admin can change their own name", async () => {
		const admin = await adminUser();
		expect((await admin.write("PATCH", "/v1/admin/me", { name: " Ada " })).status).toBe(200);
		expect(await (await admin.read("/v1/admin/me")).json()).toMatchObject({ name: "Ada" });
		expect((await admin.write("PATCH", "/v1/admin/me", { name: " " })).status).toBe(400);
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
		expect((await stranger.read(`/v1/admin/projects/${projectId}/overview`)).status).toBe(403);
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
		expect(added.status).toBe(201);
		const { id } = (await added.json()) as { id: string };
		// Invited is not yet in.
		expect((await member.read(`/v1/admin/projects/${projectId}`)).status).toBe(403);
		expect((await member.write("POST", `/v1/admin/me/invitations/${id}/accept`)).status).toBe(200);

		expect((await member.read(`/v1/admin/projects/${projectId}`)).status).toBe(200);
		expect((await member.read(`/v1/admin/projects/${projectId}/overview`)).status).toBe(200);
		expect((await member.write("PATCH", `/v1/admin/projects/${projectId}`, { name: "Renamed" })).status).toBe(403);
		expect((await member.write("POST", `/v1/admin/projects/${projectId}/apps`, { name: "Nope" })).status).toBe(403);
	});

	it("no longer lists an invitation that was canceled", async () => {
		mockEmailApi();
		const owner = await adminUser();
		const projectId = await createProject(owner);
		const path = `/v1/admin/projects/${projectId}`;
		await owner.write("POST", `${path}/members`, { email: uniqueEmail("invited") });
		const listed = async () =>
			((await (await owner.read(`${path}/invitations`)).json()) as { invitations: { id: string }[] }).invitations;
		const [invitation] = await listed();
		expect(invitation).toBeDefined();
		expect((await owner.write("DELETE", `${path}/invitations/${invitation!.id}`)).status).toBe(200);
		expect(await listed()).toEqual([]);
	});

	it("emails a new teammate a link that carries their invitation", async () => {
		const owner = await adminUser();
		const projectId = await createProject(owner);
		const email = uniqueEmail("invited");
		const api = mockEmailApi();
		try {
			const invited = await owner.write("POST", `/v1/admin/projects/${projectId}/members`, {
				email,
				role: "admin",
			});
			expect(invited.status).toBe(201);
			const { id } = (await invited.json()) as { id: string };

			await vi.waitFor(() => expect(api.sent.some((mail) => mail.body.to === email)).toBe(true), 5000);
			const { body } = api.sent.find((mail) => mail.body.to === email)!;
			expect(body.templateSlug).toBe("team-invite");
			expect(body.variables).toMatchObject({ appName: "Nube Auth", role: "admin", expiresIn: "7 days" });
			expect(body.variables["teamName"]).toBeTruthy();
			const link = new URL(body.variables["actionUrl"]!);
			expect(link.pathname).toBe("/login");
			expect(link.searchParams.get("invite")).toBe(id);
		} finally {
			api.restore();
		}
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
			.values({ public_id: createId("plan"), app_id: app!.id, name: "Pro", slug: `pro-${next()}` })
			.returning();
		for (let i = 0; i < 2; i++) {
			await db()
				.insert(licenses)
				.values({
					public_id: createId("license"),
					plan_id: plan!.id,
					user_id: member.user.id,
					app_id: app!.id,
					source_ref: `ref-${next()}`,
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
