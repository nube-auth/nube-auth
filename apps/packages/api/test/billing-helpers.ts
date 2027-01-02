import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { expect, vi } from "vite-plus/test";
import { apps, prices, webhook_logs } from "#runtime/schema.ts";
import { adminUser, createApp, createProject, next } from "./admin-helpers.ts";
import { client } from "./gateway-helpers.ts";
import { db } from "./helpers.ts";

export const WEBHOOK_SECRET = "whsec_billing_test";
const signer = new Stripe("sk_test_signer", { httpClient: Stripe.createFetchHttpClient() });

/** Signs a body the way Stripe does, with the secret stored on the provider config. */
export const sign = (payload: string, secret = WEBHOOK_SECRET) =>
	signer.webhooks.generateTestHeaderStringAsync({
		payload,
		secret,
		cryptoProvider: Stripe.createSubtleCryptoProvider(),
	});

interface StripeCall {
	method: string;
	path: string;
	body: string;
	/** The API key it was made with. */
	key: string | null;
}

/**
 * Answers the Stripe API calls the adapter makes, and records them. Sessions retrieved by id
 * return `session`, `answer` handles whatever a test adds; anything else at api.stripe.com fails the test.
 */
export function fakeStripe(
	session: () => Record<string, unknown>,
	answer: (call: StripeCall) => { status?: number; body: unknown } | undefined = () => undefined,
) {
	const calls: StripeCall[] = [];
	const realFetch = globalThis.fetch;
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.hostname !== "api.stripe.com") return realFetch(input, init);
		const method = (init?.method ?? "GET").toUpperCase();
		const key = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? null;
		const call = { method, path: url.pathname, body: String(init?.body ?? ""), key };
		calls.push(call);
		const answered = answer(call);
		if (answered) {
			return new Response(JSON.stringify(answered.body), {
				status: answered.status ?? 200,
				headers: { "content-type": "application/json" },
			});
		}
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
export async function setup(amountCents = 900) {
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
		amountCents,
	});
	expect(priceResponse.status).toBe(201);
	const [appRow] = await db().select().from(apps).where(eq(apps.public_id, app.id));
	const [price] = await db().select().from(prices).where(eq(prices.app_id, appRow!.id));
	return { admin, projectId, appId: app.id, appRow: appRow!, configId, planId: plan.planId, price: price! };
}

export const checkoutEvent = (eventId: string, sessionId: string) =>
	JSON.stringify({
		id: eventId,
		object: "event",
		type: "checkout.session.completed",
		data: { object: { id: sessionId, object: "checkout.session" } },
	});

/** Delivers a signed Stripe event and waits until it has been processed. Returns how that ended. */
export async function deliverStripeEvent(configId: string, event: { id: string } & Record<string, unknown>) {
	const body = JSON.stringify({ object: "event", ...event });
	await client().send(`/v1/payment/webhooks/stripe/${configId}`, {
		method: "POST",
		headers: { "content-type": "application/json", "stripe-signature": await sign(body) },
		body,
	});
	return vi.waitFor(
		async () => {
			const [log] = await db()
				.select()
				.from(webhook_logs)
				.where(eq(webhook_logs.event_id, `${configId}:${event.id}`));
			expect(["completed", "failed", "skipped"]).toContain(log?.status);
			return log!.status;
		},
		{ timeout: 5000, interval: 25 },
	);
}
