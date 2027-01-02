// Regression tests for the attacks found in the cf-workers security review.

import { createSessionCookie } from "@nube-auth/auth";
import { createId } from "@nube-auth/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { app_users, project_invitations, project_members, projects, sessions, users } from "#runtime/schema.ts";
import { setHits } from "#test/harness.ts";
import { appQueries } from "../src/db/queries.ts";
import { digestSecret } from "../src/db/secret-box.ts";
import { sessionStore } from "../src/platform/app-sessions.ts";
import { adminUser, createApp, createProject, next } from "./admin-helpers.ts";
import { APP_SECRET, bearer, client, lastEmailTo, seedApp } from "./gateway-helpers.ts";
import { db, mockEmailApi, uniqueEmail } from "./helpers.ts";

afterEach(() => vi.restoreAllMocks());

/** A user signed in to an app, as the app's client holds it: a Bearer token on a core session. */
async function signedIn(appPublicId: string, email = uniqueEmail("signed-in")) {
	const [user] = await db()
		.insert(users)
		.values({ public_id: createId("user"), primary_email: email, name: "Victim Name" })
		.returning();
	const [session] = await db()
		.insert(sessions)
		.values({ public_id: createId("session"), user_id: user!.id, expires_at: new Date(Date.now() + 3_600_000) })
		.returning();
	const token = `security-token-${next()}-${Date.now()}`;
	await sessionStore.setAppSession(token, user!.public_id, appPublicId, 3600, {
		coreSessionId: session!.public_id,
		sessionType: "app",
	});
	return { user: user!, session: session!, token };
}

const encodeState = (state: Record<string, string>) =>
	btoa(JSON.stringify(state)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ".");

/** Fakes GitHub for an account whose public profile shows no email. */
function mockGitHub(login: string, emails: Array<{ email: string; primary: boolean; verified: boolean }>) {
	const original = globalThis.fetch;
	const id = 900_000 + next();
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new Request(input as RequestInfo, init).url;
		if (url === "https://github.com/login/oauth/access_token") {
			return Response.json({ access_token: "gho_test", token_type: "bearer", scope: "user:email" });
		}
		if (url === "https://api.github.com/user") return Response.json({ id, login, name: null, email: null });
		if (url === "https://api.github.com/user/emails") return Response.json(emails);
		if (url.startsWith("https://email.test/")) return new Response(null, { status: 200 });
		return original(input as RequestInfo, init);
	});
}

/** Starts a GitHub sign-in. `finish` is the provider sending the browser back. */
async function startGitHub(user: ReturnType<typeof client>, audience = "user", query = "") {
	const start = await user.get(`/v1/auth/start?provider=github&audience=${audience}${query}`);
	const state = new URL(start.headers.get("location")!).searchParams.get("state");
	const nonce = /nube_oauth_nonce=([^;]+)/.exec(start.headers.get("set-cookie") ?? "")![1]!;
	const finish = (answer = `code=gh-code&state=${state}`) =>
		user.get(`/v1/auth/callback/github?${answer}`, { cookie: `nube_oauth_nonce=${nonce}` });
	return { state, finish };
}

describe("the payment proxy reaches only the billing routes meant for users", () => {
	it.each([
		["encoded backslashes", (path: string) => `/v1/payment/x%5C..%5C..%5C${path.replaceAll("/", "%5C")}`],
		["tabs the URL parser drops", (path: string) => `/v1/payment/.%09./${path}`],
		["encoded newlines", (path: string) => `/v1/payment/.%0A./${path}`],
	])("does not climb into core's internal routes with %s", async (_name, attack) => {
		const app = await seedApp();
		const attacker = await signedIn(app.public_id);
		const victimApp = await seedApp();
		const response = await client().get(
			attack(`edge/apps/${victimApp.public_id}/client-secret-hash`),
			bearer(attacker.token),
		);
		expect(await response.text()).not.toContain(victimApp.client_secret_hash!);
		expect(response.status).toBe(404);
	});

	it("does not offer guest checkout, which needs a service token, to a signed-in user", async () => {
		const app = await seedApp();
		const { token } = await signedIn(app.public_id);
		const email = uniqueEmail("planted");
		const response = await client().post(
			"/v1/payment/checkout/checkout-guest",
			{
				email,
				name: "Planted",
				appId: app.public_id,
				priceId: "PRC0aaaaaaaaa",
				successUrl: "https://a.example.test",
				cancelUrl: "https://a.example.test",
			},
			bearer(token),
		);
		expect(response.status).toBe(404);
		expect(await db().select().from(users).where(eq(users.primary_email, email))).toHaveLength(0);
	});
});

describe("a core session id is an identifier, not a credential", () => {
	it.each(["user", "admin"])("does not sign anyone in as %s", async (audience) => {
		const app = await seedApp();
		// App owners receive this id in session.created webhooks, and GET /v1/me/sessions lists it.
		const { session } = await signedIn(app.public_id);
		const login = await client().post("/v1/auth/login", { coreSessionId: session.public_id, audience });
		expect(login.ok).toBe(false);
		expect(login.headers.get("set-cookie") ?? "").not.toContain("_session=");

		// Nor does it work as the state of a sign-in.
		const { finish } = await startGitHub(client(), audience);
		const callback = await finish(`code=x&state=${session.public_id}`);
		expect(callback.status).toBe(400);
		expect(callback.headers.get("set-cookie") ?? "").not.toMatch(/nube_(user|admin)_session=[^;]/);
	});

	it("a finished sign-in cannot be finished again", async () => {
		mockGitHub("handoff", [{ email: uniqueEmail("handoff"), primary: true, verified: true }]);
		const { finish } = await startGitHub(client());
		expect((await finish()).headers.get("set-cookie")).toMatch(/nube_user_session=[^;]/);
		const again = await finish();
		expect(again.status).toBe(400);
		expect(again.headers.get("set-cookie") ?? "").not.toMatch(/nube_user_session=[^;]/);
	});
});

describe("who is calling comes from the session, never from a header", () => {
	it("ignores the identity headers the gateway once sent to core", async () => {
		const victim = await adminUser();
		const project = await createProject(victim);
		const attacker = await adminUser();
		const forged = { "x-nube-user-id": victim.user.public_id, "x-nube-session-id": "SES0aaaaaaaaa" };
		const me = await attacker.http.get("/v1/admin/me", { cookie: attacker.cookie, ...forged });
		expect(await me.json()).toMatchObject({ id: attacker.user.public_id });
		const read = await attacker.http.get(`/v1/admin/projects/${project}`, { cookie: attacker.cookie, ...forged });
		expect(read.status).toBe(403);
		expect((await client().get("/v1/admin/me", forged)).status).toBe(401);
		expect((await client().get("/v1/me", forged)).status).toBe(401);
	});

	it("a magic link always points at this API, whatever address the request names", async () => {
		const api = mockEmailApi();
		const app = await seedApp();
		const email = uniqueEmail("magic-host");
		const evil = { "x-nube-gateway-url": "https://evil.example.test", "x-forwarded-host": "evil.example.test" };
		expect((await client().post("/v1/email/start", { email, appId: app.public_id }, evil)).status).toBe(200);
		expect((await lastEmailTo(email, api.sent)).verifyUrl).toMatch(
			/^http:\/\/localhost:8787\/v1\/email\/magic\?token=/,
		);
	});
});

describe("the OAuth callback trusts only state this browser started with", () => {
	it.each([
		["without a nonce", {}],
		["with a made-up nonce", { csrfNonce: "made-up" }],
	])("never redirects to a returnTo from state %s", async (_name, extra) => {
		const state = encodeState({ audience: "app", appId: "x", returnTo: "https://evil.example.test/", ...extra });
		for (const query of [`error=access_denied&state=${state}`, `code=x&state=${state}`, `state=${state}`]) {
			const response = await client().get(`/v1/auth/callback/github?${query}`);
			expect(response.headers.get("location") ?? "", query).not.toContain("evil.example.test");
		}
	});
});

describe("GitHub sign-in", () => {
	it("refuses an account whose email GitHub has not verified", async () => {
		const email = uniqueEmail("unverified");
		mockGitHub("squatter", [{ email, primary: true, verified: false }]);
		const { finish } = await startGitHub(client());
		expect((await finish()).headers.get("location")).toMatch(/\/login\?error=auth_failed$/);
		expect(await db().select().from(users).where(eq(users.primary_email, email))).toHaveLength(0);
	});
});

describe("project invitations", () => {
	it("an admin cannot make someone an owner by inviting them", async () => {
		const owner = await adminUser();
		const projectId = await createProject(owner);
		const admin = await adminUser();
		const [project] = await db().select().from(projects).where(eq(projects.public_id, projectId));
		await db()
			.insert(project_members)
			.values({
				public_id: createId("projectMember"),
				project_id: project!.id,
				user_id: admin.user.id,
				role: "admin",
			});
		const accomplice = await adminUser();
		const response = await admin.write("POST", `/v1/admin/projects/${projectId}/members`, {
			email: accomplice.email,
			role: "owner",
		});
		expect(response.status).toBe(400);
	});

	it("always waits for the person's own yes", async () => {
		mockEmailApi();
		const owner = await adminUser();
		const [invited, stranger] = [await adminUser(), await adminUser()];
		const path = `/v1/admin/projects/${await createProject(owner)}`;
		const invite = (email: string) => owner.write("POST", `${path}/members`, { email, role: "admin" });
		const first = await invite(invited.email.toUpperCase());
		expect(first.status).toBe(201);
		// Nothing about the account behind the address.
		expect(Object.keys((await first.json()) as object).sort()).toEqual(
			["createdAt", "email", "expiresAt", "id", "role", "status"].sort(),
		);
		expect((await invite(invited.email)).status).toBe(409);

		const waiting = async (who: typeof invited) =>
			((await (await who.read("/v1/admin/me/invitations")).json()) as { invitations: { id: string }[] })
				.invitations;
		const [invitation] = await waiting(invited);
		expect(await waiting(stranger)).toEqual([]);
		const answer = (who: typeof invited, what: string) =>
			who.write("POST", `/v1/admin/me/invitations/${invitation!.id}/${what}`);
		expect((await answer(stranger, "accept")).status).toBe(404);
		expect((await answer(invited, "decline")).status).toBe(200);
		expect((await answer(invited, "accept")).status).toBe(404);
		expect((await invited.read(path)).status).toBe(403);

		// Someone who was removed can come back.
		expect((await invite(invited.email)).status).toBe(201);
		const accept = async () =>
			(await invited.write("POST", `/v1/admin/me/invitations/${(await waiting(invited))[0]!.id}/accept`)).status;
		expect(await accept()).toBe(200);
		const { members } = (await (await owner.read(`${path}/members`)).json()) as {
			members: { id: string; email: string; role: string }[];
		};
		const member = members.find((one) => one.email === invited.email);
		expect(member).toMatchObject({ role: "admin" });
		expect((await invite(invited.email)).status).toBe(409);
		expect((await owner.write("DELETE", `${path}/members/${member!.id}`)).status).toBe(200);
		expect((await invite(invited.email)).status).toBe(201);
		expect(await accept()).toBe(200);
		expect((await invited.read(path)).status).toBe(200);
	});

	it.each(["not an email", "", undefined, 7])("does not go to %s", async (email) => {
		const owner = await adminUser();
		const projectId = await createProject(owner);
		expect((await owner.write("POST", `/v1/admin/projects/${projectId}/members`, { email })).status).toBe(400);
	});

	it.each(["with its code", "by email"])("an expired invitation no longer adds a member (%s)", async (how) => {
		const owner = await adminUser();
		const projectId = await createProject(owner);
		const [project] = await db().select().from(projects).where(eq(projects.public_id, projectId));
		const email = uniqueEmail("late");
		const [invitation] = await db()
			.insert(project_invitations)
			.values({
				public_id: createId("invitation"),
				project_id: project!.id,
				email,
				role: "admin",
				invited_by_user_id: owner.user.id,
				expires_at: new Date(Date.now() - 1000),
			})
			.returning();
		mockGitHub("late", [{ email, primary: true, verified: true }]);
		const invite = how === "with its code" ? `&invite=${invitation!.public_id}` : "";
		await (await startGitHub(client(), "user", invite)).finish();
		const [user] = await db().select().from(users).where(eq(users.primary_email, email));
		expect(user).toBeDefined();
		expect(await db().select().from(project_members).where(eq(project_members.user_id, user!.id))).toHaveLength(0);
	});
});

describe("app backends", () => {
	it("read only the profiles of their own users", async () => {
		const mine = await seedApp();
		const theirs = await seedApp();
		const { user } = await signedIn(theirs.public_id);
		const read = () => client().get(`/v1/app/${mine.public_id}/users/${user.public_id}`, bearer(APP_SECRET));
		const refused = await read();
		expect(refused.status).toBe(404);
		expect(await refused.text()).not.toContain(user.primary_email!);

		await db().insert(app_users).values({ app_id: mine.id, user_id: user.id });
		expect(await (await read()).json()).toMatchObject({ email: user.primary_email });
	});

	it("do not learn a person's name from their address", async () => {
		const app = await seedApp({ service_token_hash: digestSecret("lookup-token") });
		const elsewhere = await seedApp();
		const { user } = await signedIn(elsewhere.public_id);
		await db().update(users).set({ primary_email_verified: true }).where(eq(users.id, user.id));
		const provisioned = await client().post(
			"/v1/s2s/users/provision",
			{ email: user.primary_email },
			{ "x-nube-service-token": "lookup-token" },
		);
		expect(provisioned.status).toBe(200);
		const read = async () =>
			(await client().get(`/v1/app/${app.public_id}/users/${user.public_id}`, bearer(APP_SECRET))).json();
		expect(await read()).toMatchObject({ email: user.primary_email, name: null, avatarUrl: null });

		await db()
			.insert(sessions)
			.values({
				public_id: createId("session"),
				user_id: user.id,
				app_id: app.id,
				expires_at: new Date(Date.now() + 1000),
			});
		expect(await read()).toMatchObject({ name: "Victim Name" });
	});

	it("cannot open the admin API to their own CORS origins", async () => {
		const app = await seedApp({ cors_origins: ["*"] });
		const origin = "https://anything.example.test";
		const cors = async (path: string) =>
			(await client().get(`${path}?app=${app.public_id}`, { origin })).headers.get("access-control-allow-origin");
		expect(await cors("/v1/me")).toBe(origin);
		expect(await cors("/v1/admin/me")).toBeNull();
	});
});

describe("limits and trust", () => {
	it("an app's own backend gets a higher limit, not an unlimited one", async () => {
		const app = await seedApp();
		const path = "/v1/auth/token";
		const secret = { "x-nube-app-secret": APP_SECRET };
		const first = await client().post(`${path}?app=${app.public_id}`, {}, secret);
		expect(first.headers.get("x-nube-ratelimit-limit")).toBe("1000");
		expect(first.headers.get("x-nube-ratelimit-remaining")).toBe("999");

		// Counted for the app, whichever address the call comes from.
		await setHits(`rate-limit:auth:app:${app.public_id}:${path}`, 1000);
		expect((await client().post(`${path}?app=${app.public_id}`, {}, secret)).status).toBe(429);
		expect((await client().post(`${path}?app=${app.public_id}`, {})).status).not.toBe(429);
	});

	it("an app can add a user, but only the user can verify the email", async () => {
		const app = await seedApp({ service_token_hash: digestSecret("provision-token") });
		const email = uniqueEmail("provisioned");
		const response = await client().post(
			"/v1/s2s/users/provision",
			{ email },
			{ "x-nube-service-token": "provision-token" },
		);
		expect(response.status).toBe(201);
		const verified = async () =>
			(await db().select().from(users).where(eq(users.primary_email, email)))[0]!.primary_email_verified;
		expect(await verified()).toBe(false);

		const api = mockEmailApi();
		const user = client();
		await user.post("/v1/email/start", { email, appId: app.public_id });
		const { code } = await lastEmailTo(email, api.sent);
		expect((await user.post("/v1/email/verify", { email, otp: code, appId: app.public_id })).status).toBe(200);
		api.restore();
		expect(await verified()).toBe(true);
	});

	it("refuses an oversized webhook without a declared length", async () => {
		const response = await client().send("/v1/payment/webhooks/stripe", {
			method: "POST",
			headers: { "stripe-signature": "t=1,v1=x" },
			body: new Blob(["x".repeat(300 * 1024)]).stream(),
			duplex: "half",
		} as RequestInit & { headers: Record<string, string> });
		expect(response.status).toBe(413);
	});

	it("an unexpected error does not tell the caller what went wrong inside", async () => {
		const app = await seedApp();
		const { token } = await signedIn(app.public_id);
		vi.spyOn(sessionStore, "findSignedIn").mockRejectedValue(new Error("D1_ERROR: no such column users.secret"));
		expect(await (await client().get("/v1/me", bearer(token))).text()).not.toContain("D1_ERROR");
		vi.restoreAllMocks();

		vi.spyOn(appQueries, "findByServiceToken").mockRejectedValue(new Error("D1_ERROR: no such table apps"));
		const response = await client().post("/v1/s2s/users/provision", {}, { "x-nube-service-token": "x" });
		expect(response.status).toBe(500);
		expect(await response.text()).not.toContain("D1_ERROR");
	});
});

describe("projects keep to themselves", () => {
	it("nobody can list another person's projects", async () => {
		const owner = await adminUser();
		await createProject(owner);
		const other = await adminUser();
		const response = await other.read(`/v1/admin/projects/users/${owner.user.public_id}/projects`);
		expect(response.status).toBe(404);
	});

	it("a removed member no longer sees the project", async () => {
		const owner = await adminUser();
		const projectId = await createProject(owner);
		const member = await adminUser();
		const [project] = await db().select().from(projects).where(eq(projects.public_id, projectId));
		await db()
			.insert(project_members)
			.values({ public_id: createId("projectMember"), project_id: project!.id, user_id: member.user.id });
		const seen = async () =>
			((await (await member.read("/v1/admin/projects")).json()) as { projects: { id: string }[] }).projects.map(
				(p) => p.id,
			);
		expect(await seen()).toEqual([projectId]);
		await db()
			.update(project_members)
			.set({ deleted_at: new Date() })
			.where(eq(project_members.user_id, member.user.id));
		expect(await seen()).toEqual([]);
	});

	it("a deleted project's apps are gone with it", async () => {
		const owner = await adminUser();
		const projectId = await createProject(owner);
		const app = await createApp(owner, projectId);
		const start = () => client().post("/v1/email/start", { email: uniqueEmail("late"), appId: app.id });
		const api = mockEmailApi();
		expect((await start()).status).toBe(200);
		expect((await owner.write("DELETE", `/v1/admin/projects/${projectId}`)).status).toBe(200);
		expect((await start()).status).toBe(404);
		api.restore();
	});
});

describe("admin routes", () => {
	it("refuse a path that names no project and is not known to need none", async () => {
		const admin = await adminUser();
		expect((await admin.read("/v1/admin/something/1")).status).toBe(404);
		expect((await admin.read("/v1/admin/projects/not-an-id/apps")).status).toBe(404);
		expect((await admin.read("/v1/admin/providers/available")).status).toBe(200);
	});

	it("check what a project is renamed to", async () => {
		const admin = await adminUser();
		const [projectId, other] = [await createProject(admin), await createProject(admin)];
		const save = async (body: object) =>
			(await admin.write("PATCH", `/v1/admin/projects/${projectId}`, body)).status;
		for (const bad of [{ name: "" }, { name: "x".repeat(300) }, { slug: "Not a slug" }, { name: 5 }]) {
			expect(await save(bad)).toBe(400);
		}
		const { slug } = (await (await admin.read(`/v1/admin/projects/${other}`)).json()) as { slug: string };
		expect(await save({ slug })).toBe(409);
		expect(await save({ name: "Fine", slug: `fine-${Date.now()}` })).toBe(200);
	});

	it("register only redirect addresses a sign-in code may go to", async () => {
		const admin = await adminUser();
		const projectId = await createProject(admin);
		const app = await createApp(admin, projectId);
		const save = async (...redirectUris: string[]) =>
			(await admin.write("PATCH", `/v1/admin/projects/${projectId}/apps/${app.id}`, { redirectUris })).status;
		for (const bad of ["http://shop.example.test/cb", "javascript:alert(1)", "data:text/html,x", "file:///x"]) {
			expect(await save(bad)).toBe(400);
		}
		expect(await save("http://localhost:3000/cb", "http://127.0.0.1/cb", "myapp://cb", "https://a.test/cb")).toBe(
			200,
		);
	});

	it("do not accept a user session, which has no time limit, in the admin cookie", async () => {
		const admin = await adminUser();
		const { token } = await signedIn("user-dashboard");
		const cookie = (value: string) => ({ cookie: `nube_admin_session=${createSessionCookie(value).value}` });
		expect((await client().get("/v1/admin/me", cookie(admin.token))).status).toBe(200);
		expect((await client().get("/v1/admin/me", cookie(token))).status).toBe(401);
	});
});

describe("auth route answers", () => {
	it("keeps the status check off the strict sign-in limit", async () => {
		const caller = client();
		const statuses: number[] = [];
		for (let i = 0; i < 12; i++) statuses.push((await caller.get("/v1/auth/status")).status);
		expect(statuses).not.toContain(429);
	});

	it("answers 400 to an OAuth callback with missing or forged state", async () => {
		expect((await client().get("/v1/auth/callback/google?code=x")).status).toBe(400);
		expect((await client().get("/v1/auth/callback/google?code=x&state=forged")).status).toBe(400);
	});
});
