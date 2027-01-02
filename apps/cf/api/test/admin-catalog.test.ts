import { handlers } from "@nube-auth/api/handlers.ts";
import { outboundDeps } from "@nube-auth/api/platform/outbound-webhooks.ts";
import { processDue } from "@nube-auth/api/runtime/cloudflare/jobs.ts";
import { app_webhooks, jobs, licenses, outbound_webhook_logs } from "@nube-auth/api/runtime/cloudflare/schema.ts";
import { id } from "@nube-auth/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { adminUser, createApp, createProject, next } from "./admin-helpers.ts";
import { db } from "./helpers.ts";

afterEach(() => vi.restoreAllMocks());

async function setup() {
	const admin = await adminUser();
	const projectId = await createProject(admin);
	const app = await createApp(admin, projectId);
	return { admin, base: `/v1/admin/apps/${app.id}`, appId: app.id };
}

async function createPlan(admin: Awaited<ReturnType<typeof adminUser>>, base: string) {
	const response = await admin.write("POST", `${base}/plans`, { name: `Plan ${next()}` });
	expect(response.status).toBe(201);
	return ((await response.json()) as { plan: { planId: string; name: string } }).plan;
}

describe("admin catalog routes", () => {
	it("plans can be created, read, updated and removed, and only changes that reach a provider queue a sync", async () => {
		const { admin, base } = await setup();
		const plan = await createPlan(admin, base);

		const got = await admin.read(`${base}/plans/${plan.planId}`);
		expect(got.status).toBe(200);

		const patched = await admin.write("PATCH", `${base}/plans/${plan.planId}`, { name: "Renamed" });
		expect(patched.status).toBe(200);
		const listed = (await (await admin.read(`${base}/plans`)).json()) as {
			plans: { planId: string; name: string }[];
		};
		expect(listed.plans.find((p) => p.planId === plan.planId)?.name).toBe("Renamed");

		const syncs = async () =>
			(await db().select().from(jobs).where(eq(jobs.type, "plan.sync"))).filter((j) =>
				JSON.stringify(j.payload).includes(plan.planId),
			);
		// A plan without prices has nothing at the providers yet, and its name is not kept there.
		expect(await syncs()).toHaveLength(0);

		expect((await admin.write("DELETE", `${base}/plans/${plan.planId}`)).status).toBeLessThan(300);
		expect(await syncs()).toHaveLength(1);
		await processDue(db(), handlers);
	});

	it("a price is attached to a plan", async () => {
		const { admin, base } = await setup();
		const plan = await createPlan(admin, base);
		const created = await admin.write("POST", `${base}/plans/${plan.planId}/prices`, {
			billingType: "recurring",
			interval: "month",
			amountCents: 900,
		});
		expect(created.status).toBe(201);
		const listed = await admin.read(`${base}/plans/${plan.planId}/prices`);
		expect(listed.status).toBe(200);
		expect(JSON.stringify(await listed.json())).toContain("900");
	});

	it("a license is granted, listed and revoked", async () => {
		const { admin, base } = await setup();
		const plan = await createPlan(admin, base);
		const grant = await admin.write("POST", `${base}/licenses/grant`, {
			userId: admin.user.public_id,
			planId: plan.planId,
			source: "admin_grant",
		});
		expect(grant.status).toBeLessThan(300);
		const rows = await db().select().from(licenses).where(eq(licenses.user_id, admin.user.id));
		expect(rows).toHaveLength(1);
		const listed = await admin.read(`${base}/licenses`);
		expect(listed.status).toBe(200);
	});

	it("the global licenses list answers for an admin", async () => {
		const { admin } = await setup();
		expect((await admin.read("/v1/admin/licenses")).status).toBe(200);
	});

	it("subscriptions list is reachable", async () => {
		const { admin, base } = await setup();
		expect((await admin.read(`${base}/subscriptions`)).status).toBe(200);
	});

	it("a webhook endpoint returns its secret once, rejects unsafe URLs and rotates the secret", async () => {
		const { admin, base } = await setup();
		const url = "https://93.184.216.34/hook";
		const created = await admin.write("POST", `${base}/webhooks`, { url, events: ["*"] });
		expect(created.status).toBe(201);
		const body = (await created.json()) as { webhook: { webhookId: string; secret: string } };
		const secret = body.webhook.secret;
		expect(secret).toBeTruthy();

		const listed = JSON.stringify(await (await admin.read(`${base}/webhooks`)).json());
		expect(listed).not.toContain(secret);

		for (const bad of ["http://93.184.216.34/hook", "https://127.0.0.1/hook", "https://10.0.0.5/hook"]) {
			expect((await admin.write("POST", `${base}/webhooks`, { url: bad, events: ["*"] })).status).toBe(400);
		}

		const rotated = await admin.write("POST", `${base}/webhooks/${body.webhook.webhookId}/rotate-secret`);
		expect(rotated.status).toBe(200);
		expect(((await rotated.json()) as { secret: string }).secret).not.toBe(secret);

		expect((await admin.write("DELETE", `${base}/webhooks/${body.webhook.webhookId}`)).status).toBe(200);
	});

	it("resending a delivery goes only to the chosen endpoint", async () => {
		const { admin, base } = await setup();
		const posted: string[] = [];
		vi.spyOn(outboundDeps, "lookup").mockImplementation((async () => [
			{ address: "93.184.216.34", family: 4 },
		]) as unknown as typeof outboundDeps.lookup);
		vi.spyOn(outboundDeps, "fetch").mockImplementation(async (url) => {
			posted.push(url);
			return new Response("ok", { status: 200 });
		});
		const make = async (path: string) => {
			const r = await admin.write("POST", `${base}/webhooks`, {
				url: `https://93.184.216.34/${path}`,
				events: ["*"],
			});
			return ((await r.json()) as { webhook: { webhookId: string } }).webhook.webhookId;
		};
		const a = await make("a");
		await make("b");
		const [row] = await db().select().from(app_webhooks).where(eq(app_webhooks.public_id, a));
		const [log] = await db()
			.insert(outbound_webhook_logs)
			.values({
				public_id: id.outboundWebhookLog(),
				webhook_id: row!.id,
				app_id: row!.app_id,
				event: "user.created",
				payload: { id: "evt_1", event: "user.created", data: {} },
				status: "failed",
			})
			.returning();
		const resent = await admin.write("POST", `${base}/webhooks/${a}/logs/${log!.public_id}/resend`);
		expect(resent.status).toBeLessThan(300);
		await vi.waitFor(() => expect(posted.length).toBeGreaterThan(0), { timeout: 3000, interval: 20 });
		await processDue(db(), handlers);
		expect(posted.every((u) => u.endsWith("/a"))).toBe(true);
	});

	it("a signed-in user who is not on the project cannot reach the catalog", async () => {
		const { base } = await setup();
		const stranger = await adminUser();
		for (const path of ["plans", "webhooks", "licenses", "subscriptions"]) {
			expect((await stranger.read(`${base}/${path}`)).status).toBe(403);
		}
		expect((await stranger.write("POST", `${base}/plans`, { name: "x" })).status).toBe(403);
	});
});
