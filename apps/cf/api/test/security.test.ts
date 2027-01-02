// Regression tests for the attacks found in the cf-workers security review.

import { errorHandler } from "@nube-auth/api/core/middleware/error.ts";
import { edgeRoutes } from "@nube-auth/api/core/routes/v1/edge.ts";
import { sessionStore } from "@nube-auth/api/platform/app-sessions.ts";
import {
	app_users,
	project_invitations,
	project_members,
	projects,
	rate_limits,
	sessions,
	users,
} from "@nube-auth/api/runtime/cloudflare/schema.ts";
import { createId } from "@nube-auth/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { adminUser, createProject, next } from "./admin-helpers.ts";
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

/** Runs GitHub sign-in up to the provider's return, and gives where that redirects. */
async function githubReturn(user: ReturnType<typeof client>, query = "", audience = "user") {
	const start = await user.get(`/v1/auth/start?provider=github&audience=${audience}${query}`);
	const state = new URL(start.headers.get("location")!).searchParams.get("state");
	const nonce = /nube_oauth_nonce=([^;]+)/.exec(start.headers.get("set-cookie") ?? "")![1]!;
	const back = await user.get(`/v1/auth/callback/github?code=gh-code&state=${state}`);
	return { callback: new URL(back.headers.get("location")!), nonce };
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

		// Nor does it work in place of the code in a sign-in the browser really started.
		mockGitHub("swap", [{ email: uniqueEmail("swap"), primary: true, verified: true }]);
		const user = client();
		const { callback: url, nonce } = await githubReturn(user, "", audience);
		url.searchParams.set("code", session.public_id);
		const callback = await user.get(`${url.pathname}${url.search}`, { cookie: `nube_oauth_nonce=${nonce}` });
		expect(callback.headers.get("location")).toContain("/login?error=");
		expect(callback.headers.get("set-cookie") ?? "").not.toMatch(/nube_(user|admin)_session=[^;]/);
	});

	it("gives the browser a single-use code after OAuth, not the session id", async () => {
		mockGitHub("handoff", [{ email: uniqueEmail("handoff"), primary: true, verified: true }]);
		const user = client();
		const { callback, nonce } = await githubReturn(user);
		expect(callback.searchParams.get("code")).not.toMatch(/^SES0/);
		const finish = () =>
			user.get(`${callback.pathname}${callback.search}`, { cookie: `nube_oauth_nonce=${nonce}` });
		expect((await finish()).headers.get("set-cookie")).toMatch(/nube_user_session=[^;]/);
		expect((await finish()).headers.get("location")).toContain("/login?error=");
	});
});

describe("the OAuth callback trusts only state this browser started with", () => {
	it.each([
		["without a nonce", {}],
		["with a made-up nonce", { csrfNonce: "made-up" }],
	])("never redirects to a returnTo from state %s", async (_name, extra) => {
		const state = encodeState({ audience: "app", appId: "x", returnTo: "https://evil.example.test/", ...extra });
		for (const query of [`error=access_denied&state=${state}`, `code=x&state=${state}`, `state=${state}`]) {
			const response = await client().get(`/v1/auth/callback?${query}`);
			expect(response.headers.get("location"), query).not.toContain("evil.example.test");
		}
	});
});

describe("GitHub sign-in", () => {
	it("refuses an account whose email GitHub has not verified", async () => {
		const email = uniqueEmail("unverified");
		mockGitHub("squatter", [{ email, primary: true, verified: false }]);
		const { callback } = await githubReturn(client());
		expect(callback.searchParams.get("error")).toBe("auth_failed");
		expect(callback.searchParams.has("state"), "so an app hears about the failure").toBe(true);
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
		await githubReturn(client(), how === "with its code" ? `&invite=${invitation!.public_id}` : "");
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
		await db()
			.update(rate_limits)
			.set({ count: 1000 })
			.where(eq(rate_limits.key, `rate-limit:auth:app:${app.public_id}:${path}`));
		expect((await client().post(`${path}?app=${app.public_id}`, {}, secret)).status).toBe(429);
		expect((await client().post(`${path}?app=${app.public_id}`, {})).status).not.toBe(429);
	});

	it("an app can add a user, but only the user can verify the email", async () => {
		const app = await seedApp();
		const email = uniqueEmail("provisioned");
		const response = await edgeRoutes.request(`/apps/${app.public_id}/users/provision`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email }),
		});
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
		const app = new Hono().onError(errorHandler).get("/", () => {
			throw new Error("D1_ERROR: no such column users.secret");
		});
		const response = await app.request("/");
		expect(response.status).toBe(500);
		expect(await response.text()).not.toContain("D1_ERROR");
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
