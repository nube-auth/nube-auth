// Each query is a trip to the database, which can be an ocean away. These are ceilings: raise one only
// on purpose.

import { env } from "cloudflare:test";
import { sessionStore } from "@nube-auth/api/platform/app-sessions.ts";
import { licenses, sessions } from "@nube-auth/api/runtime/cloudflare/schema.ts";
import { createId } from "@nube-auth/shared";
import { expect, it, vi } from "vite-plus/test";
import { next } from "../../../packages/api/test/admin-helpers.ts";
import { setup } from "../../../packages/api/test/billing-helpers.ts";
import { bearer, client } from "../../../packages/api/test/gateway-helpers.ts";
import { db } from "../../../packages/api/test/helpers.ts";

it("a signed-in request makes few trips to the database", async () => {
	const s = await setup();
	const { user } = s.admin;
	const [core] = await db()
		.insert(sessions)
		.values({
			public_id: createId("session"),
			user_id: user.id,
			app_id: s.appRow.id,
			expires_at: new Date(Date.now() + 3_600_000),
		})
		.returning();
	const token = `count-${next()}-${Date.now()}`;
	await sessionStore.setAppSession(token, user.public_id, s.appId, 3600, { coreSessionId: core!.public_id });
	await db()
		.insert(licenses)
		.values({ public_id: createId("license"), user_id: user.id, app_id: s.appRow.id, plan_id: s.price.plan_id });

	const prepared = vi.spyOn(Object.getPrototypeOf(env.DB) as D1Database, "prepare");
	const trips = async (request: () => Promise<Response>) => {
		prepared.mockClear();
		expect((await request()).status).toBe(200);
		return prepared.mock.calls.length;
	};
	const caller = client();
	expect({
		me: await trips(() => caller.get("/v1/me", bearer(token))),
		license: await trips(() => caller.get(`/v1/license/${s.appId}`, bearer(token))),
		subscription: await trips(() => caller.get("/v1/me/subscription", bearer(token))),
		adminRead: await trips(() => s.admin.read(`/v1/admin/projects/${s.projectId}`)),
		adminWrite: await trips(() => s.admin.write("PATCH", `/v1/admin/projects/${s.projectId}`, { name: "x" })),
	}).toEqual({ me: 1, license: 4, subscription: 5, adminRead: 3, adminWrite: 5 });
	vi.restoreAllMocks();
});
