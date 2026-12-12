import { and, eq } from "drizzle-orm";
import Stripe from "stripe";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { rescueWebhookLogs } from "../src/billing/jobs/webhook-rescue.ts";
import { apps, jobs, licenses, price_provider_refs, prices, purchases, webhook_logs } from "../src/db/schema.ts";
import { digestSecret } from "../src/db/secret-box.ts";
import { adminUser, createApp, createProject, next } from "./admin-helpers.ts";
import { client } from "./gateway-helpers.ts";
import { db } from "./helpers.ts";

afterEach(() => vi.restoreAllMocks());

const WEBHOOK_SECRET = "whsec_billing_test";
const signer = new Stripe("sk_test_signer", { httpClient: Stripe.createFetchHttpClient() });

/** Signs a body the way Stripe does, with the secret stored on the provider config. */
const sign = (payload: string, secret = WEBHOOK_SECRET) =>
	signer.webhooks.generateTestHeaderStringAsync({
		payload,
		secret,
		cryptoProvider: Stripe.createSubtleCryptoProvider(),
	});

interface StripeCall {
	method: string;
	path: string;
	body: string;
}

/**
 * Answers the Stripe API calls the adapter makes, and records them. Sessions retrieved by id
 * return `session`; anything else at api.stripe.com fails the test.
 */
function fakeStripe(session: () => Record<string, unknown>) {
	const calls: StripeCall[] = [];
	const realFetch = globalThis.fetch;
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.hostname !== "api.stripe.com") return realFetch(input, init);
		const method = (init?.method ?? "GET").toUpperCase();
		calls.push({ method, path: url.pathname, body: String(init?.body ?? "") });
		const json = (data: unknown) =>
			new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
		if (method === "POST" && url.pathname === "/v1/products") return json({ id: "prod_test_1", object: "product" });
		if (method === "POST" && url.pathname === "/v1/prices") return json({ id: "price_ext_1", object: "price" });
		if (method === "POST" && url.pathname === "/v1/checkout/sessions") {
			return json({
				id: "cs_test_new",
				object: "checkout.session",
				url: "https://checkout.stripe.test/cs_test_new",
			});
		}
		if (method === "GET" && url.pathname.startsWith("/v1/checkout/sessions/")) return json(session());
		return new Response(JSON.stringify({ error: { message: `unexpected ${method} ${url.pathname}` } }), {
			status: 400,
			headers: { "content-type": "application/json" },
		});
	});
	return calls;
}

/** An app with a one-time price and a Stripe provider config, set up through the admin API. */
async function setup() {
	const admin = await adminUser();
	const projectId = await createProject(admin);
	const app = await createApp(admin, projectId);
	const base = `/v1/admin/apps/${app.id}`;

	const provider = await admin.write("POST", `/v1/admin/providers/${projectId}/configs`, {
		provider: "stripe",
		environment: "test",
		credentials: { secretKey: "sk_test_billing" },
		webhookSecret: WEBHOOK_SECRET,
	});
	expect(provider.status).toBe(201);
	const configId = ((await provider.json()) as { id: string }).id;

	const planResponse = await admin.write("POST", `${base}/plans`, { name: `Pro ${next()}` });
	const plan = ((await planResponse.json()) as { plan: { planId: string } }).plan;
	const priceResponse = await admin.write("POST", `${base}/plans/${plan.planId}/prices`, {
		billingType: "one_time",
		amountCents: 900,
	});
	expect(priceResponse.status).toBe(201);
	const [appRow] = await db().select().from(apps).where(eq(apps.public_id, app.id));
	const [price] = await db().select().from(prices).where(eq(prices.app_id, appRow!.id));
	return { admin, projectId, appId: app.id, appRow: appRow!, configId, planId: plan.planId, price: price! };
}

const checkoutEvent = (eventId: string, sessionId: string) =>
	JSON.stringify({
		id: eventId,
		object: "event",
		type: "checkout.session.completed",
		data: { object: { id: sessionId, object: "checkout.session" } },
	});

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
				const [log] = await db().select().from(webhook_logs).where(eq(webhook_logs.event_id, eventId));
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
		expect(await db().select().from(webhook_logs).where(eq(webhook_logs.event_id, eventId))).toHaveLength(1);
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
