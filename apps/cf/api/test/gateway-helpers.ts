import { createHash } from "node:crypto";
import { apps, jobs, projects, users } from "@nube-auth/api/runtime/cloudflare/schema.ts";
import { createSessionCookie } from "@nube-auth/auth";
import { id } from "@nube-auth/shared";
import { eq } from "drizzle-orm";
import { call, db, type SentEmail, uniqueEmail } from "./helpers.ts";

export const APP_SECRET = "test-app-client-secret";
export const RETURN_TO = "https://app.example.test/callback";

let seq = 0;

/**
 * A distinct client address per test. Rate limits count per address and path, so tests that
 * share one would use up each other's allowance.
 */
export const uniqueIp = () => `2001:db8::${(++seq).toString(16)}`;

/** An app with one registered redirect URI, owned by a fresh user and project. */
export async function seedApp(extra: Partial<typeof apps.$inferInsert> = {}) {
	const d = db();
	const n = ++seq;
	const [owner] = await d
		.insert(users)
		.values({ public_id: id.user(), primary_email: uniqueEmail("owner") })
		.returning();
	const [project] = await d
		.insert(projects)
		.values({ public_id: id.project(), name: "Project", slug: `project-${n}`, owner_user_id: owner!.id })
		.returning();
	const [app] = await d
		.insert(apps)
		.values({
			public_id: id.app(),
			project_id: project!.id,
			name: "Test App",
			slug: `app-${n}`,
			client_secret_hash: `sha256:${createHash("sha256").update(APP_SECRET).digest("hex")}`,
			client_secret_enc: "unused",
			redirect_uris: [RETURN_TO],
			...extra,
		})
		.returning();
	return app!;
}

/** Calls the Worker from one client address, as Cloudflare would deliver the request. */
export function client(ip = uniqueIp()) {
	return {
		ip,
		get: (path: string, headers: Record<string, string> = {}) =>
			call(path, { headers: { "cf-connecting-ip": ip, ...headers } }),
		post: (path: string, json: unknown, headers: Record<string, string> = {}) =>
			call(path, { json, headers: { "cf-connecting-ip": ip, ...headers } }),
		send: (path: string, init: RequestInit & { headers?: Record<string, string> }) =>
			call(path, { ...init, headers: { "cf-connecting-ip": ip, ...init.headers } }),
	};
}

/**
 * The variables of the newest email queued for this address. Once the job has sent it, the job
 * keeps only who and which template, so they are then read from what the fake Email API got.
 */
export async function lastEmailTo(email: string, sent: SentEmail[]): Promise<Record<string, string>> {
	const queued = await db().select().from(jobs).where(eq(jobs.type, "email.send")).orderBy(jobs.id);
	const newest = queued.filter((job) => (job.payload as { to?: string }).to === email).at(-1);
	if (!newest) throw new Error(`No email queued for ${email}`);
	const variables = (newest.payload as { variables?: Record<string, string> }).variables;
	if (variables) return variables;
	const delivered = sent.filter((message) => message.body.to === email).at(-1);
	if (!delivered) throw new Error(`Email to ${email} was sent, but not through the fake Email API`);
	return delivered.body.variables;
}

/** Cookie header carrying a signed user-dashboard session cookie for this token. */
export const userCookie = (token: string) => `nube_user_session=${createSessionCookie(token).value}`;

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** PKCE pair, S256. */
export function pkce() {
	const verifier = createHash("sha256").update(`verifier-${++seq}`).digest("base64url");
	const challenge = createHash("sha256").update(verifier).digest("base64url");
	return { verifier, challenge };
}
