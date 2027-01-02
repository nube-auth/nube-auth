import { createSessionCookie } from "@nube-auth/auth";
import { createId } from "@nube-auth/shared";
import { expect } from "vite-plus/test";
import { sessions, users } from "#runtime/schema.ts";
import { sessionStore } from "../src/platform/app-sessions.ts";
import { client, uniqueIp } from "./gateway-helpers.ts";
import { db, uniqueEmail } from "./helpers.ts";

let n = 0;

/** A per-process counter for unique names and slugs. */
export const next = () => ++n;

/**
 * A signed-in admin dashboard user: a core session, a gateway admin session and its CSRF token.
 * The session has just given a two-factor code, unless the test is about those.
 */
export async function adminUser({ gaveCode = true } = {}) {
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
			...(gaveCode ? { twoFactorAt: Date.now() } : {}),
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

export async function createProject(admin: Awaited<ReturnType<typeof adminUser>>) {
	const response = await admin.write("POST", "/v1/admin/projects", { name: `Project ${++n}` });
	expect(response.status).toBe(201);
	return ((await response.json()) as { id: string }).id;
}

export async function createApp(admin: Awaited<ReturnType<typeof adminUser>>, projectId: string) {
	const response = await admin.write("POST", `/v1/admin/projects/${projectId}/apps`, {
		name: `App ${++n}`,
		redirectUris: ["https://app.example.test/callback"],
	});
	expect(response.status).toBe(201);
	return (await response.json()) as { id: string; clientSecret?: string; credentials?: { clientSecret?: string } };
}
