import { createId } from "@nube-auth/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { app_sessions, email_verifications, identities, one_time_codes, users } from "#runtime/schema.ts";
import { queued } from "#test/harness.ts";
import { ADMIN_INACTIVITY_TIMEOUT, ADMIN_SESSION_TTL } from "../src/config/constants.ts";
import { sessionHandle } from "../src/platform/app-sessions.ts";
import { bearer, client, lastEmailTo, pkce, RETURN_TO, seedApp, userCookie } from "./gateway-helpers.ts";
import { db, mockEmailApi, type SentEmail, uniqueEmail } from "./helpers.ts";

let restore: (() => void) | undefined;
let sent: SentEmail[] = [];
afterEach(() => {
	restore?.();
	restore = undefined;
	sent = [];
	vi.restoreAllMocks();
});

function withEmailApi() {
	const api = mockEmailApi();
	restore = api.restore;
	sent = api.sent;
	return api;
}

/** Signs in by email code and returns the app session token. */
async function signInByCode(appId: string, email: string, ip?: string) {
	const user = client(ip);
	const start = await user.post("/v1/email/start", { email, appId });
	expect(start.status).toBe(200);
	const { code } = await lastEmailTo(email, sent);
	const verified = await user.post("/v1/email/verify", { email, otp: code, appId });
	expect(verified.status).toBe(200);
	return (await verified.json()) as { sessionToken: string; exchangeCode: string; userId: string; email: string };
}

describe("email code sign-in", () => {
	it("start → verify → token exchange → /v1/me → logout", async () => {
		withEmailApi();
		const app = await seedApp();
		const email = uniqueEmail("otp");
		const user = client();

		const start = await user.post("/v1/email/start", { email, appId: app.public_id });
		expect(start.status).toBe(200);
		expect(await start.json()).toEqual({ message: "Verification email sent", expiresIn: 600 });

		const mail = await lastEmailTo(email, sent);
		expect(mail.code).toMatch(/^\d{6}$/);
		// Only a keyed hash of the code is stored.
		const [row] = await db().select().from(email_verifications).where(eq(email_verifications.email, email));
		expect(row!.otp_hash).not.toContain(mail.code);

		const wrong = mail.code === "000000" ? "111111" : "000000";
		const bad = await user.post("/v1/email/verify", { email, otp: wrong, appId: app.public_id });
		expect(bad.status).toBe(401);
		expect(await bad.json()).toEqual({ error: "Invalid OTP", attemptsRemaining: 2 });

		const ok = await user.post("/v1/email/verify", { email, otp: mail.code, appId: app.public_id });
		expect(ok.status).toBe(200);
		const session = (await ok.json()) as { sessionToken: string; exchangeCode: string; userId: string };
		expect(session.userId).toMatch(/^USR0/);

		// The code is used up.
		const again = await user.post("/v1/email/verify", { email, otp: mail.code, appId: app.public_id });
		expect(again.status).toBe(404);

		// The exchange code gives the same session token once.
		const exchanged = await user.post("/v1/auth/token", { code: session.exchangeCode, app_id: app.public_id });
		expect(await exchanged.json()).toEqual({
			sessionToken: session.sessionToken,
			userId: session.userId,
			appId: app.public_id,
		});
		const replay = await user.post("/v1/auth/token", { code: session.exchangeCode, app_id: app.public_id });
		expect(replay.status).toBe(400);

		const me = await user.get("/v1/me", bearer(session.sessionToken));
		expect(me.status).toBe(200);
		expect(await me.json()).toMatchObject({ id: session.userId, email });

		// The session row holds the token's hash, never the token.
		const stored = await db()
			.select()
			.from(app_sessions)
			.where(eq(app_sessions.token_hash, sessionHandle(session.sessionToken)));
		expect(stored).toHaveLength(1);
		expect(JSON.stringify(stored)).not.toContain(session.sessionToken);

		const logout = await user.send("/v1/auth/logout", {
			method: "POST",
			headers: { cookie: userCookie(session.sessionToken) },
		});
		expect(logout.status).toBe(200);
		expect((await user.get("/v1/me", bearer(session.sessionToken))).status).toBe(401);
	});

	it("an address typed with a capital is the same account every time", async () => {
		const app = await seedApp();
		withEmailApi();
		const email = uniqueEmail("phone");
		const typed = `P${email.slice(1)}`;
		const signIn = async (address: string) => {
			const user = client();
			expect((await user.post("/v1/email/start", { email: address, appId: app.public_id })).status).toBe(200);
			const { code } = await lastEmailTo(email, sent);
			const verified = await user.post("/v1/email/verify", {
				email: ` ${address}`,
				otp: code,
				appId: app.public_id,
			});
			expect(verified.status).toBe(200);
			return ((await verified.json()) as { userId: string }).userId;
		};
		const first = await signIn(typed);
		expect(await signIn(typed)).toBe(first);
		expect(await signIn(email)).toBe(first);
		expect(await db().select().from(users).where(eq(users.primary_email, email))).toHaveLength(1);
	});

	it("locks the email after three wrong codes, even when they arrive at once", async () => {
		withEmailApi();
		const app = await seedApp();
		const email = uniqueEmail("lock");
		await client().post("/v1/email/start", { email, appId: app.public_id });
		const { code } = await lastEmailTo(email, sent);
		const wrong = code === "000000" ? "111111" : "000000";

		// Each guess from its own address, so only the per-email limits apply.
		const guesses = await Promise.all(
			Array.from({ length: 8 }, () =>
				client().post("/v1/email/verify", { email, otp: wrong, appId: app.public_id }),
			),
		);
		const statuses = guesses.map((r) => r.status).sort();
		// At most three guesses are checked against the code; the rest are refused unchecked.
		expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(2);
		expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(6);

		// Locked: the right code no longer works, and no new code is sent.
		const right = await client().post("/v1/email/verify", { email, otp: code, appId: app.public_id });
		expect(right.status).toBe(429);
		const restart = await client().post("/v1/email/start", { email, appId: app.public_id });
		expect(restart.status).toBe(429);
	});

	it("limits code requests per email address", async () => {
		withEmailApi();
		const app = await seedApp();
		const email = uniqueEmail("burst");
		const results: number[] = [];
		for (let i = 0; i < 6; i++) {
			results.push((await client().post("/v1/email/start", { email, appId: app.public_id })).status);
		}
		expect(results).toEqual([200, 200, 200, 200, 200, 429]);
	});
});

describe("magic link sign-in", () => {
	it("redirects once to the registered URL with an exchange code", async () => {
		withEmailApi();
		const app = await seedApp();
		const email = uniqueEmail("magic");
		const user = client();

		const start = await user.post("/v1/email/start", { email, appId: app.public_id, redirectUrl: RETURN_TO });
		expect(start.status).toBe(200);
		const { verifyUrl } = await lastEmailTo(email, sent);
		const link = new URL(verifyUrl!);
		expect(`${link.origin}${link.pathname}`).toBe("http://localhost:8787/v1/email/magic");
		// Only the token's hash is stored.
		const token = link.searchParams.get("token")!;
		expect(JSON.stringify(await db().select().from(one_time_codes))).not.toContain(token);

		const first = await user.get(`${link.pathname}${link.search}`);
		expect(first.status).toBe(302);
		const target = new URL(first.headers.get("location")!);
		expect(`${target.origin}${target.pathname}`).toBe(RETURN_TO);
		const code = target.searchParams.get("code")!;

		const exchanged = await user.post("/v1/auth/token", { code, app_id: app.public_id });
		expect(exchanged.status).toBe(200);

		const second = await user.get(`${link.pathname}${link.search}`);
		expect(second.status).toBe(302);
		expect(second.headers.get("location")).toBe("http://localhost:5173?error=invalid_magic_link");
	});

	it("refuses a redirect URL the app has not registered", async () => {
		withEmailApi();
		const app = await seedApp();
		const response = await client().post("/v1/email/start", {
			email: uniqueEmail("magic"),
			appId: app.public_id,
			redirectUrl: "https://elsewhere.example.test/",
		});
		expect(response.status).toBe(400);
	});
});

/** Fakes GitHub's token and user endpoints. */
function mockGitHub(profile: { id: number; email: string; login: string }) {
	const original = globalThis.fetch;
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new Request(input as RequestInfo, init).url;
		if (url === "https://github.com/login/oauth/access_token") {
			return Response.json({ access_token: "gho_test", token_type: "bearer", scope: "user:email" });
		}
		if (url === "https://api.github.com/user") {
			return Response.json({ id: profile.id, login: profile.login, name: null, email: profile.email });
		}
		if (url === "https://api.github.com/user/emails") {
			return Response.json([{ email: profile.email, primary: true, verified: true }]);
		}
		if (url.startsWith("https://email.test/")) return new Response(null, { status: 200 });
		return original(input as RequestInfo, init);
	});
}

it.each(["admin", "user"])("starts Google OAuth for the %s dashboard through the API callback", async (audience) => {
	const response = await client().get(`/v1/auth/start?provider=google&audience=${audience}&return_to=%2Fhome`);
	expect(response.status).toBe(302);
	const authorize = new URL(response.headers.get("location")!);
	expect(authorize.hostname).toBe("accounts.google.com");
	expect(authorize.searchParams.get("redirect_uri")).toBe("http://localhost:8787/v1/auth/callback/google");
});

it("sets the admin cookie and stored session expiry from the admin limits after OAuth", async () => {
	const email = uniqueEmail("admin-oauth");
	mockGitHub({ id: 4241, email, login: "admin-oauth" });
	const user = client();
	const start = await user.get("/v1/auth/start?provider=github&audience=admin&return_to=%2Fhome");
	expect(start.status).toBe(302);
	const state = new URL(start.headers.get("location")!).searchParams.get("state");
	const nonce = /nube_oauth_nonce=([^;]+)/.exec(start.headers.get("set-cookie") ?? "")?.[1];
	const finish = await user.get(`/v1/auth/callback/github?code=gh-code&state=${state}`, {
		cookie: `nube_oauth_nonce=${nonce}`,
	});
	expect(finish.headers.get("location")).toMatch(/\/home$/);
	const cookie = finish.headers.getSetCookie().find((value) => value.startsWith("nube_admin_session="));
	expect(cookie).toContain(`Max-Age=${ADMIN_SESSION_TTL};`);
	const [session] = await db().select().from(app_sessions).where(eq(app_sessions.app_ref, "admin-dashboard"));
	expect(session!.expires_at.getTime() - session!.last_seen_at.getTime()).toBe(
		Math.min(ADMIN_INACTIVITY_TIMEOUT, ADMIN_SESSION_TTL) * 1000,
	);

	const me = await user.get("/v1/admin/me", { cookie: cookie!.split(";")[0]! });
	expect(me.status).toBe(200);
	expect(await me.json()).toMatchObject({ email });
});

describe("OAuth sign-in for an app (audience=app, PKCE)", () => {
	/** Starts a GitHub sign-in for the app, and gives what the browser then holds. */
	async function startForApp(user: ReturnType<typeof client>, appId: string, returnTo = RETURN_TO, query = "") {
		const start = await user.get(
			`/v1/auth/start?provider=github&audience=app&app_id=${appId}&return_to=${encodeURIComponent(returnTo)}${query}`,
		);
		expect(start.status).toBe(302);
		const authorize = new URL(start.headers.get("location")!);
		const nonce = /nube_oauth_nonce=([^;]+)/.exec(start.headers.get("set-cookie") ?? "")?.[1];
		expect(nonce).toBeTruthy();
		const finish = (cookie = `nube_oauth_nonce=${nonce}`) =>
			user.get(`/v1/auth/callback/github?code=gh-code&state=${authorize.searchParams.get("state")}`, { cookie });
		return { authorize, finish };
	}

	it("refuses a provider the app has switched off, and tells the app", async () => {
		const app = await seedApp({ enabled_providers: ["google"] });
		const start = (provider: string) =>
			client().get(
				`/v1/auth/start?provider=${provider}&audience=app&app_id=${app.public_id}&return_to=${encodeURIComponent(RETURN_TO)}`,
			);
		const refused = await start("github");
		expect(refused.status).toBe(302);
		expect(refused.headers.get("location")).toBe(`${RETURN_TO}?error=provider_not_enabled`);
		expect((await start("google")).headers.get("location")).toContain("https://accounts.google.com/");
	});

	it("start → provider → callback → token", async () => {
		const app = await seedApp({ enabled_providers: ["github"] });
		const email = uniqueEmail("gh");
		mockGitHub({ id: 4242, email, login: "octo" });
		const user = client();
		const { verifier, challenge } = pkce();
		const withPkce = `&code_challenge=${challenge}&code_challenge_method=S256`;

		const { authorize, finish } = await startForApp(user, app.public_id, RETURN_TO, withPkce);
		expect(`${authorize.origin}${authorize.pathname}`).toBe("https://github.com/login/oauth/authorize");
		expect(authorize.searchParams.get("redirect_uri")).toBe("http://localhost:8787/v1/auth/callback/github");

		const finished = await finish();
		expect(finished.status).toBe(302);
		const back = new URL(finished.headers.get("location")!);
		expect(`${back.origin}${back.pathname}`).toBe(RETURN_TO);
		const code = back.searchParams.get("code")!;

		// The same provider state cannot be used twice.
		expect((await finish()).status).toBe(400);

		const noVerifier = await user.post("/v1/auth/token", { code, app_id: app.public_id });
		expect(await noVerifier.json()).toEqual({ error: "code_verifier_required" });

		// That attempt used the code up, so sign in again for the verified exchange.
		const second = await (await startForApp(user, app.public_id, RETURN_TO, withPkce)).finish();
		const token = await user.post("/v1/auth/token", {
			code: new URL(second.headers.get("location")!).searchParams.get("code")!,
			app_id: app.public_id,
			code_verifier: verifier,
		});
		expect(token.status).toBe(200);
		const { sessionToken, userId } = (await token.json()) as { sessionToken: string; userId: string };

		const me = await user.get("/v1/me", bearer(sessionToken));
		expect(await me.json()).toMatchObject({ id: userId, email });
	});

	it.each([
		["another browser's nonce", "nube_oauth_nonce=someone-elses"],
		["no nonce", ""],
	])("signs nobody in when the browser that finishes has %s", async (_name, cookie) => {
		const app = await seedApp({ enabled_providers: ["github"] });
		const email = uniqueEmail("gh");
		mockGitHub({ id: 4343, email, login: "octo2" });
		const { finish } = await startForApp(client(), app.public_id);
		expect((await finish(cookie)).headers.get("location")).toBe(`${RETURN_TO}?error=invalid_state`);
		expect(await db().select().from(users).where(eq(users.primary_email, email))).toHaveLength(0);
	});

	it("someone who signed in by email before keeps that account", async () => {
		const app = await seedApp({ enabled_providers: ["github"] });
		const email = uniqueEmail("both-ways");
		withEmailApi();
		const { userId } = await signInByCode(app.public_id, email);
		restore?.();

		mockGitHub({ id: 4545, email: email.toUpperCase(), login: "both-ways" });
		for (let i = 0; i < 2; i++) await (await startForApp(client(), app.public_id)).finish();
		const [account, ...others] = await db().select().from(users).where(eq(users.primary_email, email));
		expect(others).toEqual([]);
		expect(account!.public_id).toBe(userId);
		const linked = await db().select().from(identities).where(eq(identities.user_id, account!.id));
		expect(linked.map((identity) => identity.provider).sort()).toEqual(["email", "github"]);
		// They hear once that GitHub opens their account now.
		const emails = (await queued("email.send")).filter((job) => job.payload["to"] === email);
		expect(emails.filter((job) => job.payload["templateSlug"] === "oauth-linked")).toHaveLength(1);
	});

	it("whoever owns an address an app has added brings their own name", async () => {
		const app = await seedApp({ enabled_providers: ["github"] });
		const email = uniqueEmail("added");
		const [added] = await db()
			.insert(users)
			.values({ public_id: createId("user"), primary_email: email, name: "Name from the app" })
			.returning();
		mockGitHub({ id: 4646, email, login: "real-name" });
		await (await startForApp(client(), app.public_id)).finish();
		const [owner, ...others] = await db().select().from(users).where(eq(users.primary_email, email));
		expect(others).toEqual([]);
		expect(owner).toMatchObject({ id: added!.id, name: "real-name", primary_email_verified: true });
	});

	it("keeps the query and fragment of the app's own address", async () => {
		const app = await seedApp({ enabled_providers: ["github"] });
		mockGitHub({ id: 4444, email: uniqueEmail("gh"), login: "octo3" });
		const { finish } = await startForApp(client(), app.public_id, `${RETURN_TO}?next=home#top`);
		const back = new URL((await finish()).headers.get("location")!);
		expect(back.searchParams.get("next")).toBe("home");
		expect(back.searchParams.get("code")).toMatch(/^[0-9a-f]{64}$/);
		expect(back.hash).toBe("#top");
	});

	it("answers only for the providers it knows", async () => {
		const response = await client().get("/v1/auth/callback/..%2F..%2Fedge%2Fapps?code=x&state=y");
		expect(response.status).toBe(400);
	});
});

describe("session list and revocation", () => {
	it("lists sessions by opaque handle and revokes by handle", async () => {
		withEmailApi();
		const app = await seedApp();
		const email = uniqueEmail("sessions");
		const a = await signInByCode(app.public_id, email);
		const b = await signInByCode(app.public_id, email);
		const user = client();

		const listed = await user.get("/v1/auth/sessions", { cookie: userCookie(a.sessionToken) });
		expect(listed.status).toBe(200);
		const text = await listed.text();
		expect(text).not.toContain(a.sessionToken);
		expect(text).not.toContain(b.sessionToken);
		const { sessions } = JSON.parse(text) as { sessions: Array<{ id: string; isCurrentSession: boolean }> };
		expect(sessions.map((s) => s.id).sort()).toEqual(
			[sessionHandle(a.sessionToken), sessionHandle(b.sessionToken)].sort(),
		);
		expect(sessions.find((s) => s.isCurrentSession)?.id).toBe(sessionHandle(a.sessionToken));

		// A raw token is not a handle.
		const byToken = await user.send(`/v1/auth/sessions/${b.sessionToken}`, {
			method: "DELETE",
			headers: { cookie: userCookie(a.sessionToken) },
		});
		expect(byToken.status).toBe(404);

		const current = await user.send(`/v1/auth/sessions/${sessionHandle(a.sessionToken)}`, {
			method: "DELETE",
			headers: { cookie: userCookie(a.sessionToken) },
		});
		expect(current.status).toBe(400);

		const revoked = await user.send(`/v1/auth/sessions/${sessionHandle(b.sessionToken)}`, {
			method: "DELETE",
			headers: { cookie: userCookie(a.sessionToken) },
		});
		expect(revoked.status).toBe(200);
		expect((await user.get("/v1/me", bearer(b.sessionToken))).status).toBe(401);
		expect((await user.get("/v1/me", bearer(a.sessionToken))).status).toBe(200);
	});

	it("does not revoke another user's session", async () => {
		withEmailApi();
		const app = await seedApp();
		const mine = await signInByCode(app.public_id, uniqueEmail("mine"));
		const theirs = await signInByCode(app.public_id, uniqueEmail("theirs"));
		const response = await client().send(`/v1/auth/sessions/${sessionHandle(theirs.sessionToken)}`, {
			method: "DELETE",
			headers: { cookie: userCookie(mine.sessionToken) },
		});
		expect(response.status).toBe(403);
		expect((await client().get("/v1/me", bearer(theirs.sessionToken))).status).toBe(200);
	});
});
