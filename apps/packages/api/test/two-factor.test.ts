import { eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";
import { audit_logs, two_factor } from "#runtime/schema.ts";
import { openSecret } from "../src/db/secret-box.ts";
import { base32, codeAt } from "../src/platform/two-factor.ts";
import { adminUser, createApp, createProject } from "./admin-helpers.ts";
import { db, mockEmailApi } from "./helpers.ts";

type Admin = Awaited<ReturnType<typeof adminUser>>;
const ME = "/v1/admin/me/two-factor";
const stepNow = () => Math.floor(Date.now() / 30_000);

async function keyOf(admin: Admin) {
	const [row] = await db().select().from(two_factor).where(eq(two_factor.user_id, admin.user.id));
	return Buffer.from(openSecret(row!.secret_enc), "hex");
}

/** Turns the codes on with the code of the step before, so that the current one is still unused. */
async function turnOn(admin: Admin) {
	expect((await admin.write("POST", `${ME}/setup`)).status).toBe(200);
	const response = await admin.write("POST", `${ME}/confirm`, { code: codeAt(await keyOf(admin), stepNow() - 1) });
	expect(response.status).toBe(200);
	return ((await response.json()) as { recoveryCodes: string[] }).recoveryCodes;
}

/** The same person in a new browser: nothing was asked there yet. */
async function newSession(admin: Admin) {
	const other = await adminUser({ gaveCode: false });
	const { sessions } = await import("#runtime/schema.ts");
	await db().update(sessions).set({ user_id: admin.user.id }).where(eq(sessions.user_id, other.user.id));
	return other;
}

describe("two-factor codes", () => {
	it("are the ones every authenticator app makes (RFC 6238, RFC 4648)", () => {
		const key = Buffer.from("12345678901234567890");
		const at = (seconds: number) => codeAt(key, Math.floor(seconds / 30));
		expect([at(59), at(1111111109), at(1234567890), at(20000000000)]).toEqual([
			"287082",
			"081804",
			"005924",
			"353130",
		]);
		expect(base32(key)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
	});

	it("are asked for before a secret is shown, and hold for ten minutes", async () => {
		mockEmailApi();
		const admin = await adminUser({ gaveCode: false });
		const projectId = await createProject(admin);
		const app = await createApp(admin, projectId);
		const show = (who: Admin) => who.read(`/v1/admin/projects/${projectId}/apps/${app.id}/api-keys/clientSecret`);

		const first = await show(admin);
		expect(first.status).toBe(403);
		expect(await first.json()).toMatchObject({ code: "TWO_FACTOR_SETUP" });

		await turnOn(admin);
		const shown = await show(admin);
		expect(shown.status).toBe(200);
		expect(Object.keys((await shown.json()) as object)).toEqual(["clientSecret"]);

		const elsewhere = await newSession(admin);
		expect(await (await show(elsewhere)).json()).toMatchObject({ code: "TWO_FACTOR_CODE" });
		const code = codeAt(await keyOf(admin), stepNow());
		expect((await elsewhere.write("POST", `${ME}/verify`, { code })).status).toBe(200);
		expect((await show(elsewhere)).status).toBe(200);
		// The code is used up, for every session.
		const third = await newSession(admin);
		expect((await third.write("POST", `${ME}/verify`, { code })).status).toBe(400);
	});

	it.each([
		["POST", (p: string, a: string) => `/v1/admin/projects/${p}/apps/${a}/regenerate-secret`],
		["POST", (p: string, a: string) => `/v1/admin/projects/${p}/apps/${a}/regenerate-token`],
		["POST", (p: string) => `/v1/admin/providers/${p}/configs`],
		["PATCH", (p: string) => `/v1/admin/providers/${p}/configs/CFG0123456789`],
		["DELETE", (p: string) => `/v1/admin/providers/${p}/configs/CFG0123456789`],
		["POST", (p: string) => `/v1/admin/providers/${p}/configs/CFG0123456789/select`],
		["POST", (_: string, a: string) => `/v1/admin/apps/${a}/webhooks/x/rotate-secret`],
		["POST", () => "/v1/admin/billing/refunds"],
		["DELETE", () => ME],
	])("guard %s %s", async (method, path) => {
		const admin = await adminUser({ gaveCode: false });
		const projectId = await createProject(admin);
		const app = await createApp(admin, projectId);
		const response = await admin.write(method, path(projectId, app.id), {});
		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ code: "TWO_FACTOR_SETUP" });
	});

	it("are asked for when an app gets a new redirect address, and not for its other settings", async () => {
		const admin = await adminUser({ gaveCode: false });
		const projectId = await createProject(admin);
		const app = await createApp(admin, projectId);
		const save = (body: object) => admin.write("PATCH", `/v1/admin/projects/${projectId}/apps/${app.id}`, body);
		const same = "https://app.example.test/callback";
		expect((await save({ name: "Renamed", redirectUris: [same] })).status).toBe(200);
		expect((await save({ redirectUris: [same, "https://new.example.test/cb"] })).status).toBe(403);
	});

	it("stop after five tries, also for the right code", async () => {
		mockEmailApi();
		const admin = await adminUser({ gaveCode: false });
		await turnOn(admin);
		const verify = async (code: string) => (await admin.write("POST", `${ME}/verify`, { code })).status;
		// Turning them on was the first try.
		for (let i = 0; i < 4; i++) expect(await verify("not-a-code")).toBe(400);
		expect(await verify(codeAt(await keyOf(admin), stepNow()))).toBe(429);
	});

	it("can be replaced by a recovery code, once", async () => {
		mockEmailApi();
		const admin = await adminUser({ gaveCode: false });
		const codes = await turnOn(admin);
		expect(new Set(codes).size).toBe(8);
		const verify = async (code: string) => (await admin.write("POST", `${ME}/verify`, { code })).status;
		expect(await verify(codes[0]!.toUpperCase())).toBe(200);
		expect(await verify(codes[0]!)).toBe(400);
		expect(await verify(codes[1]!)).toBe(200);
	});

	it("cannot be set up again while they are on, and leave a record when they change", async () => {
		const api = mockEmailApi();
		const admin = await adminUser({ gaveCode: false });
		await turnOn(admin);
		expect(await (await admin.read("/v1/admin/me")).json()).toMatchObject({ twoFactor: true });
		const before = await keyOf(admin);
		expect((await admin.write("POST", `${ME}/setup`)).status).toBe(409);
		expect(await keyOf(admin)).toEqual(before);

		expect((await admin.write("DELETE", ME)).status).toBe(200);
		expect(await (await admin.read("/v1/admin/me")).json()).toMatchObject({ twoFactor: false });
		const records = await db().select().from(audit_logs).where(eq(audit_logs.user_id, admin.user.id));
		expect(records.map((row) => row.action)).toEqual(["two_factor.enabled", "two_factor.disabled"]);
		api.restore();
	});

	it("are not on before the first code proves the app has the key", async () => {
		const admin = await adminUser({ gaveCode: false });
		await admin.write("POST", `${ME}/setup`);
		expect((await admin.write("POST", `${ME}/confirm`, { code: "000000" })).status).toBe(400);
		expect(await (await admin.read("/v1/admin/me")).json()).toMatchObject({ twoFactor: false });
		expect(
			(await admin.write("POST", `${ME}/verify`, { code: codeAt(await keyOf(admin), stepNow()) })).status,
		).toBe(400);
	});
});
