import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { rescueWebhookLogs } from "../src/billing/jobs/webhook-rescue.ts";
import {
	apps,
	jobs,
	licenses,
	payment_provider_configs,
	price_provider_refs,
	prices,
	purchases,
	sessions,
	subscriptions,
	webhook_logs,
} from "../src/db/schema.ts";
import { digestSecret } from "../src/db/secret-box.ts";
import { sessionStore } from "../src/platform/app-sessions.ts";
import { next } from "./admin-helpers.ts";
import { checkoutEvent, fakeStripe, setup, sign } from "./billing-helpers.ts";
import { bearer, client } from "./gateway-helpers.ts";
import { db } from "./helpers.ts";

afterEach(() => vi.restoreAllMocks());

describe("billing", () => {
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
			stats: { totalRevenue: 9 },
			apps: [{ id: s.appId, stats: { revenue: 9 } }],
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

	it("the rescue job queues a stuck webhook log again", async () => {
		const [log] = await db()
			.insert(webhook_logs)
			.values({
				public_id: `WHL0${next().toString().padStart(9, "0")}`.slice(0, 13),
				provider: "stripe",
				event_type: "checkout.session.completed",
				event_id: `evt_stuck_${next()}`,
				request_body: { rawBody: "{}" },
				signature: "t=1,v1=00",
				status: "failed",
				updated_at: new Date(Date.now() - 3_600_000),
			})
			.returning();
		vi.spyOn(globalThis, "fetch");
		await rescueWebhookLogs();
		const queued = await db()
			.select()
			.from(jobs)
			.where(eq(jobs.idempotency_key, `rescue:${log!.id}:1`));
		expect(queued).toHaveLength(1);
		const [after] = await db().select().from(webhook_logs).where(eq(webhook_logs.id, log!.id));
		expect(after!.retry_count).toBe(1);
	});

	it("license check needs a session, as on trunk", async () => {
		const s = await setup();
		const anonymous = await client().get(
			`/v1/license/check?licenseId=LIC0aaaaaaaaa&appId=${s.appId}&deviceId=device-1`,
		);
		expect(anonymous.status).toBe(401);
	});
});
