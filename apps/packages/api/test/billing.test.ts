import { createHmac } from "node:crypto";
import { createId } from "@nube-auth/shared";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
	apps,
	licenses,
	payment_provider_configs,
	payment_transactions,
	price_provider_refs,
	prices,
	project_members,
	projects,
	purchases,
	sessions,
	subscriptions,
	webhook_logs,
} from "#runtime/schema.ts";
import { queued } from "#test/harness.ts";
import { clearOldWebhookContent } from "../src/billing/index.ts";
import { digestSecret } from "../src/db/secret-box.ts";
import { sessionStore } from "../src/platform/app-sessions.ts";
import { adminUser, createApp, createProject, next } from "./admin-helpers.ts";
import { checkoutEvent, fakeStripe, setup, sign, WEBHOOK_SECRET } from "./billing-helpers.ts";
import { bearer, client } from "./gateway-helpers.ts";
import { db } from "./helpers.ts";

afterEach(() => vi.restoreAllMocks());

describe("billing", () => {
	it("deduplicates overlapping Dodo price syncs and archives and restores the linked product", async () => {
		const admin = await adminUser();
		const projectId = await createProject(admin);
		const app = await createApp(admin, projectId);
		const provider = await admin.write("POST", `/v1/admin/providers/${projectId}/configs`, {
			provider: "dodo",
			environment: "test",
			credentials: { apiKey: "test_dodo_catalog" },
			webhookSecret: WEBHOOK_SECRET,
		});
		expect(provider.status).toBe(201);

		const backupProvider = await admin.write("POST", `/v1/admin/providers/${projectId}/configs`, {
			provider: "dodo",
			environment: "test",
			name: "Backup Dodo configuration",
			credentials: { apiKey: "test_dodo_catalog_backup" },
			webhookSecret: WEBHOOK_SECRET,
		});
		expect(backupProvider.status).toBe(201);

		const keys: Array<string | null> = [];
		const products = new Map<string, boolean>();
		const configKeys = new Set<string | null>();
		const { promise: bothCreating, resolve: releaseCreates } = Promise.withResolvers<void>();
		let archives = 0;
		let restores = 0;
		const realFetch = globalThis.fetch;
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const request = new Request(input, init);
			const url = new URL(request.url);
			if (url.hostname !== "test.dodopayments.com") return realFetch(input, init);
			if (request.method === "POST" && url.pathname === "/products") {
				const key = request.headers.get("idempotency-key");
				keys.push(key);
				configKeys.add(request.headers.get("authorization"));
				if (keys.length === 2) releaseCreates();
				await bothCreating;
				const productId = `pdt_${keys.indexOf(key)}`;
				products.set(productId, true);
				return Response.json({ product_id: productId });
			}
			const productId = url.pathname.split("/")[2]!;
			if (!products.has(productId)) return Response.json({}, { status: 404 });
			if (request.method === "DELETE") {
				archives++;
				if (!products.get(productId)) return Response.json({}, { status: 410 });
				products.set(productId, false);
				return new Response(null, { status: 200 });
			}
			if (request.method === "POST" && url.pathname.endsWith("/unarchive")) {
				restores++;
				if (products.get(productId)) return Response.json({}, { status: 409 });
				products.set(productId, true);
				return new Response(null, { status: 200 });
			}
			return Response.json({}, { status: 400 });
		});

		const base = `/v1/admin/apps/${app.id}/plans`;
		const planResponse = await admin.write("POST", base, { name: `Dodo ${next()}` });
		const { plan } = (await planResponse.json()) as { plan: { planId: string } };
		const planPath = `${base}/${plan.planId}`;
		const priceResponse = await admin.write("POST", `${planPath}/prices`, {
			billingType: "one_time",
			amountCents: 999,
		});
		expect(priceResponse.status).toBe(201);
		const { price } = (await priceResponse.json()) as { price: { priceId: string } };
		const pricePath = `${planPath}/prices/${price.priceId}`;
		expect((await admin.write("POST", `${pricePath}/sync`)).status).toBe(200);
		const waitForSyncs = (expectedCount: number) =>
			vi.waitFor(async () => {
				const planJobs = (await queued("plan.sync")).filter((job) => job.payload["planId"] === plan.planId);
				expect(planJobs.map((job) => job.status)).toEqual(Array(expectedCount).fill("done"));
			});

		await waitForSyncs(2);
		expect(keys.length).toBeGreaterThanOrEqual(3);
		expect(configKeys.size).toBe(2);
		expect(new Set(keys)).toEqual(new Set([`nube-price:test:${price.priceId}`]));
		expect([...products]).toEqual([["pdt_0", true]]);

		expect((await admin.write("PATCH", pricePath, { isActive: false })).status).toBe(200);
		await waitForSyncs(3);
		expect(products.get("pdt_0")).toBe(false);
		expect((await admin.write("PATCH", pricePath, { isActive: false })).status).toBe(200);
		await waitForSyncs(4);
		expect(archives).toBe(4);
		expect(products.get("pdt_0")).toBe(false);

		// The syncs that overlapped above may already have asked for one, depending on which came first.
		restores = 0;
		expect((await admin.write("PATCH", pricePath, { isActive: true })).status).toBe(200);
		await waitForSyncs(5);
		expect(restores).toBe(2);
		expect(products.get("pdt_0")).toBe(true);

		expect((await admin.write("DELETE", planPath)).status).toBe(200);
		await waitForSyncs(6);
		expect([...products]).toEqual([["pdt_0", false]]);
	});

	it("fulfills a taxed Dodo payment on fresh redelivery after a signing secret update exactly once", async () => {
		const s = await setup(1499);
		const secret = Buffer.from("dodo-test-webhook-secret");
		const configPath = `/v1/admin/providers/${s.projectId}/configs`;
		const provider = await s.admin.write("POST", configPath, {
			provider: "dodo",
			environment: "test",
			credentials: { apiKey: "test_dodo_fixture" },
			webhookSecret: `whsec_${Buffer.from("old-dodo-webhook-secret").toString("base64")}`,
		});
		expect(provider.status).toBe(201);
		const { id: configId } = (await provider.json()) as { id: string };
		const eventId = `msg_dodo_${next()}`;
		const body = JSON.stringify({
			type: "payment.succeeded",
			timestamp: new Date().toISOString(),
			data: {
				payment_id: `pay_dodo_${next()}`,
				total_amount: 1769,
				tax: 270,
				currency: "USD",
				customer: { customer_id: "cus_fixture", email: s.admin.email },
				metadata: {
					appId: s.appId,
					userId: s.admin.user.public_id,
					planId: s.planId,
					priceId: s.price.public_id,
					interval: "one_time",
				},
			},
		});
		const deliver = (timestamp: number) =>
			client().send(`/v1/payment/webhooks/dodo/${configId}`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"webhook-id": eventId,
					"webhook-timestamp": String(timestamp),
					"webhook-signature": `v1,${createHmac("sha256", secret).update(`${eventId}.${timestamp}.${body}`).digest("base64")}`,
				},
				body,
			});
		const log = () =>
			db().query.webhook_logs.findFirst({ where: eq(webhook_logs.event_id, `${configId}:${eventId}`) });
		const timestamp = Math.floor(Date.now() / 1000) - 2;
		expect((await deliver(timestamp)).status).toBe(400);
		expect(await log()).toBeUndefined();

		const updated = await s.admin.write("PATCH", `${configPath}/${configId}`, {
			webhookSecret: `whsec_${secret.toString("base64")}`,
		});
		expect(updated.status).toBe(200);
		expect((await deliver(timestamp + 1)).status).toBe(200);
		await vi.waitFor(async () => expect((await log())?.status).toBe("completed"));

		expect((await deliver(timestamp + 2)).status).toBe(200);
		expect(
			await db()
				.select()
				.from(webhook_logs)
				.where(eq(webhook_logs.event_id, `${configId}:${eventId}`)),
		).toHaveLength(1);
		const records = await db().select().from(purchases).where(eq(purchases.app_id, s.appRow.id));
		expect(records).toHaveLength(1);
		const transactions = await db()
			.select()
			.from(payment_transactions)
			.where(eq(payment_transactions.purchase_id, records[0]!.id));
		expect(transactions).toMatchObject([{ amount_cents: 1769, metadata: { tax_amount_cents: 270 } }]);
		expect(await db().select().from(licenses).where(eq(licenses.app_id, s.appRow.id))).toHaveLength(1);
	});

	it("a signed Stripe webhook for a paid checkout creates the purchase and an active license, once", async () => {
		const s = await setup();
		fakeStripe(() => ({
			id: "cs_paid_1",
			object: "checkout.session",
			amount_total: 900,
			currency: "usd",
			payment_status: "paid",
			payment_intent: `pi_${next()}`,
			customer: "cus_1",
			customer_email: s.admin.email,
			metadata: {
				appId: s.appId,
				userId: s.admin.user.public_id,
				planId: s.planId,
				priceId: s.price.public_id,
				interval: "one_time",
			},
		}));
		const eventId = `evt_paid_${next()}`;
		const body = checkoutEvent(eventId, "cs_paid_1");
		const deliver = async () =>
			client().send(`/v1/payment/webhooks/stripe/${s.configId}`, {
				method: "POST",
				headers: { "content-type": "application/json", "stripe-signature": await sign(body) },
				body,
			});

		expect((await deliver()).status).toBeLessThan(300);
		await vi.waitFor(
			async () => {
				const [log] = await db()
					.select()
					.from(webhook_logs)
					.where(eq(webhook_logs.event_id, `${s.configId}:${eventId}`));
				expect(log?.status).toBe("completed");
			},
			{ timeout: 5000, interval: 25 },
		);
		const owned = () =>
			db()
				.select()
				.from(licenses)
				.where(and(eq(licenses.user_id, s.admin.user.id), eq(licenses.app_id, s.appRow.id)));
		expect((await owned()).map((l) => l.status)).toEqual(["active"]);
		const overview = await s.admin.read(`/v1/admin/projects/${s.projectId}/overview`);
		expect(overview.status).toBe(200);
		expect(await overview.json()).toMatchObject({
			// The account is in test mode, so this is no real money.
			stats: { totalRevenue: 0, revenueByCurrency: {}, testRevenueByCurrency: { usd: 9 } },
			apps: [{ id: s.appId, stats: { revenue: 0, testRevenueByCurrency: { usd: 9 } } }],
		});

		// Stripe redelivers: nothing new is recorded.
		expect((await deliver()).status).toBeLessThan(300);
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(
			await db()
				.select()
				.from(webhook_logs)
				.where(eq(webhook_logs.event_id, `${s.configId}:${eventId}`)),
		).toHaveLength(1);
		expect(await owned()).toHaveLength(1);
		const bought = await db()
			.select()
			.from(purchases)
			.where(and(eq(purchases.app_id, s.appRow.id), eq(purchases.status, "completed")));
		expect(bought).toHaveLength(1);
	});

	it("a webhook signed with the wrong secret grants nothing", async () => {
		const s = await setup();
		fakeStripe(() => ({}));
		const eventId = `evt_forged_${next()}`;
		const body = checkoutEvent(eventId, "cs_forged");
		const response = await client().send(`/v1/payment/webhooks/stripe/${s.configId}`, {
			method: "POST",
			headers: { "content-type": "application/json", "stripe-signature": await sign(body, "whsec_wrong") },
			body,
		});
		expect(response.status).toBeLessThan(500);
		await new Promise((resolve) => setTimeout(resolve, 300));
		const granted = await db().select().from(licenses).where(eq(licenses.app_id, s.appRow.id));
		expect(granted).toHaveLength(0);
	});

	it("a webhook signed by one project's account cannot touch another project's app", async () => {
		const attacker = await setup();
		const victim = await setup();
		const buyer = victim.admin.user;
		fakeStripe(() => ({
			id: "cs_cross",
			object: "checkout.session",
			amount_total: 900,
			currency: "usd",
			payment_status: "paid",
			payment_intent: `pi_${next()}`,
			customer: "cus_x",
			customer_email: attacker.admin.email,
			metadata: {
				appId: victim.appId,
				userId: attacker.admin.user.public_id,
				planId: victim.planId,
				priceId: victim.price.public_id,
				interval: "one_time",
			},
		}));
		const deliver = async (event: Record<string, unknown>) => {
			const body = JSON.stringify({ object: "event", ...event });
			await client().send(`/v1/payment/webhooks/stripe/${attacker.configId}`, {
				method: "POST",
				headers: { "content-type": "application/json", "stripe-signature": await sign(body) },
				body,
			});
			await vi.waitFor(
				async () => {
					const [log] = await db()
						.select()
						.from(webhook_logs)
						.where(eq(webhook_logs.event_id, `${attacker.configId}:${String(event["id"])}`));
					expect(["completed", "failed", "skipped"]).toContain(log?.status);
				},
				{ timeout: 5000, interval: 25 },
			);
		};

		// Buying at the attacker's own account must not grant a license in the victim's app.
		await deliver(JSON.parse(checkoutEvent(`evt_cross_${next()}`, "cs_cross")));
		expect(await db().select().from(licenses).where(eq(licenses.app_id, victim.appRow.id))).toHaveLength(0);

		// Nor may the attacker cancel or refund a license a customer of the victim holds.
		const [victimConfig] = await db()
			.select()
			.from(payment_provider_configs)
			.where(eq(payment_provider_configs.public_id, victim.configId));
		const [license] = await db()
			.insert(licenses)
			.values({
				public_id: `LIC0${String(next()).padStart(9, "0")}`,
				user_id: buyer.id,
				app_id: victim.appRow.id,
				plan_id: victim.price.plan_id,
				status: "active",
			})
			.returning();
		const subscriptionId = `sub_victim_${next()}`;
		await db()
			.insert(subscriptions)
			.values({
				public_id: `SUB0${String(next()).padStart(9, "0")}`,
				user_id: buyer.id,
				app_id: victim.appRow.id,
				license_id: license!.id,
				price_id: victim.price.id,
				provider_config_id: victimConfig!.id,
				provider: "stripe",
				provider_subscription_id: subscriptionId,
				status: "active",
				billing_interval: "month",
				amount_cents: 900,
			});
		await deliver({
			id: `evt_cancel_${next()}`,
			type: "customer.subscription.deleted",
			data: { object: { id: subscriptionId, customer: "cus_x", items: { data: [] }, metadata: {} } },
		});
		await deliver({
			id: `evt_refund_${next()}`,
			type: "charge.refunded",
			data: {
				object: {
					id: "ch_x",
					payment_intent: `pi_${next()}`,
					amount_refunded: 900,
					currency: "usd",
					customer: "cus_x",
					billing_details: { email: buyer.primary_email },
					metadata: { appId: victim.appId },
				},
			},
		});
		const [after] = await db().select().from(licenses).where(eq(licenses.id, license!.id));
		expect(after!.status).toBe("active");
		const [sub] = await db()
			.select()
			.from(subscriptions)
			.where(eq(subscriptions.provider_subscription_id, subscriptionId));
		expect(sub!.status).toBe("active");
	});

	it("only an owner or admin of the project can refund a purchase", async () => {
		const s = await setup();
		const [config] = await db()
			.select()
			.from(payment_provider_configs)
			.where(eq(payment_provider_configs.public_id, s.configId));
		const purchaseId = `REQ0${String(next()).padStart(9, "0")}`;
		await db().insert(purchases).values({
			public_id: purchaseId,
			app_id: s.appRow.id,
			subject_id: s.admin.user.id,
			price_id: s.price.id,
			provider_config_id: config!.id,
			provider_session_id: "cs_refund",
			status: "completed",
		});
		/** Signs the admin-helpers user in to the user dashboard, which /v1/payment/* reads. */
		const asUser = async (admin: typeof s.admin) => {
			const [session] = await db().select().from(sessions).where(eq(sessions.user_id, admin.user.id));
			const token = `refund-token-${next()}`;
			await sessionStore.setAppSession(token, admin.user.public_id, "user-dashboard", 3600, {
				coreSessionId: session!.public_id,
			});
			return (path: string, json?: unknown) =>
				json === undefined ? client().get(path, bearer(token)) : client().post(path, json, bearer(token));
		};
		const stranger = await asUser((await setup()).admin);
		expect((await stranger("/v1/payment/refunds", { purchaseId })).status).toBe(404);
		const canRefund = await stranger(`/v1/payment/refunds/purchase/${purchaseId}/can-refund`);
		expect(await canRefund.json()).toEqual({ canRefund: false, reason: "Purchase not found" });

		// The owner gets past the access check: this purchase just has no transaction to refund.
		const owner = await asUser(s.admin);
		const own = await owner("/v1/payment/refunds", { purchaseId });
		expect(own.status).toBe(400);
		expect(await own.json()).toMatchObject({ error: expect.stringContaining("No successful payment") });
	});

	it("creating a price syncs it to the project's Stripe account", async () => {
		const calls = fakeStripe(() => ({}));
		const s = await setup();
		await vi.waitFor(
			async () => {
				const refs = await db()
					.select()
					.from(price_provider_refs)
					.where(eq(price_provider_refs.price_id, s.price.id));
				expect(refs.map((r) => r.external_price_id)).toEqual(["price_ext_1"]);
			},
			{ timeout: 5000, interval: 25 },
		);
		expect(calls.some((c) => c.method === "POST" && c.path === "/v1/products")).toBe(true);
	});

	it("blocks new guest checkouts for archived prices and deleted plans", async () => {
		fakeStripe(() => ({}));
		const s = await setup();
		const token = `svc-${next()}-${Date.now()}`;
		await db()
			.update(apps)
			.set({ service_token_hash: digestSecret(token) })
			.where(eq(apps.id, s.appRow.id));
		const plan = `/v1/admin/apps/${s.appId}/plans/${s.planId}`;
		const price = `${plan}/prices/${s.price.public_id}`;
		const checkout = () =>
			client().send("/v1/payment/checkout-guest", {
				method: "POST",
				headers: { "content-type": "application/json", "x-nube-service-token": token },
				body: JSON.stringify({
					email: `buyer-${next()}@example.com`,
					name: "Buyer",
					appId: s.appId,
					priceId: s.price.public_id,
					successUrl: "https://app.example.test/success",
					cancelUrl: "https://app.example.test/cancel",
				}),
			});
		await vi.waitFor(async () => {
			const [synced] = await db().select().from(prices).where(eq(prices.id, s.price.id));
			expect(synced?.external_price_id).toBeTruthy();
		});
		expect((await s.admin.write("PATCH", price, { isActive: false })).status).toBe(200);
		const repeatedArchive = await s.admin.write("PATCH", price, { isActive: false });
		expect(repeatedArchive.status).toBe(200);
		expect(await repeatedArchive.json()).toMatchObject({ price: { isActive: false } });
		expect((await s.admin.write("DELETE", price, {})).status).toBe(200);
		expect((await checkout()).status).toBe(400);
		expect((await s.admin.write("PATCH", price, { isActive: true })).status).toBe(200);
		expect((await checkout()).status).toBe(200);
		expect((await s.admin.write("DELETE", plan, {})).status).toBe(200);
		expect((await s.admin.write("DELETE", plan, {})).status).toBe(200);
		const rejected = await checkout();
		expect(rejected.status).toBe(400);
		expect(await rejected.json()).toEqual({ error: "Plan is unavailable" });
	});

	it("guest checkout is always for the app the service token belongs to", async () => {
		fakeStripe(() => ({}));
		const mine = await setup();
		const theirs = await setup();
		const token = `svc-${next()}-${Date.now()}`;
		await db()
			.update(apps)
			.set({ service_token_hash: digestSecret(token) })
			.where(eq(apps.id, mine.appRow.id));
		const checkout = (priceId: string, appId: string) =>
			client().send("/v1/payment/checkout-guest", {
				method: "POST",
				headers: { "content-type": "application/json", "x-nube-service-token": token },
				body: JSON.stringify({
					email: `buyer-${next()}@example.com`,
					name: "Buyer",
					priceId,
					appId,
					successUrl: "https://app.example.test/success",
					cancelUrl: "https://app.example.test/cancel",
				}),
			});

		// Naming another app does not make its price purchasable with this token.
		const other = await checkout(theirs.price.public_id, theirs.appId);
		expect(other.status).toBe(400);

		// The app's own price works whatever appId the body names: the token decides.
		await vi.waitFor(
			async () => {
				const [synced] = await db().select().from(prices).where(eq(prices.id, mine.price.id));
				expect(synced?.external_price_id).toBeTruthy();
			},
			{ timeout: 5000, interval: 25 },
		);
		const own = await checkout(mine.price.public_id, theirs.appId);
		expect(own.status).toBe(200);
		expect(JSON.stringify(await own.json())).toContain("https://checkout.stripe.test/cs_test_new");

		const noToken = await client().send("/v1/payment/checkout-guest", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(noToken.status).toBe(401);
	});

	it("license check needs a session, as on trunk", async () => {
		const s = await setup();
		const anonymous = await client().get(
			`/v1/license/check?licenseId=LIC0aaaaaaaaa&appId=${s.appId}&deviceId=device-1`,
		);
		expect(anonymous.status).toBe(401);
	});

	it("clears the content of events after 90 days, and keeps it from members before that", async () => {
		const s = await setup();
		const member = await adminUser();
		const [project] = await db().select().from(projects).where(eq(projects.public_id, s.projectId));
		await db()
			.insert(project_members)
			.values({ public_id: createId("projectMember"), project_id: project!.id, user_id: member.user.id });
		const [config] = await db()
			.select()
			.from(payment_provider_configs)
			.where(eq(payment_provider_configs.public_id, s.configId));
		const add = async (daysOld: number) => {
			const [row] = await db()
				.insert(webhook_logs)
				.values({
					public_id: createId("webhookLog"),
					provider: "stripe",
					provider_config_id: config!.id,
					event_type: "charge.refunded",
					event_id: `${s.configId}:evt_${daysOld}_${Date.now()}`,
					request_body: { email: "buyer@example.com" },
					request_headers: { "stripe-signature": "x" },
					signature: "x",
					metadata: { stage: "verified" },
					status: "failed",
					received_at: new Date(Date.now() - daysOld * 86_400_000),
				})
				.returning();
			return `/v1/admin/billing/webhooks/${row!.public_id}`;
		};
		const [old, recent] = [await add(91), await add(89)];
		await clearOldWebhookContent();

		const read = async (who: typeof member, path: string) => (await who.read(path)).json();
		expect(await read(s.admin, old)).toMatchObject({
			content: "cleared",
			request_body: {},
			request_headers: null,
			signature: null,
			status: "failed",
		});
		expect((await s.admin.write("POST", `${old}/retry`)).status).toBe(400);
		expect(await read(s.admin, recent)).toMatchObject({
			content: "shown",
			request_body: { email: "buyer@example.com" },
		});
		expect(await read(member, recent)).toMatchObject({ content: "hidden", request_body: null, signature: null });
	});
});
