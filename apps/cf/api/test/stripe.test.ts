import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { describe, expect, it } from "vite-plus/test";
import { jobs, webhookEvents } from "../src/db/schema.ts";
import { call, db } from "./helpers.ts";

const stripe = new Stripe("sk_test_spike", { httpClient: Stripe.createFetchHttpClient() });

async function signed(payload: string, secret = "whsec_test_spike") {
	return stripe.webhooks.generateTestHeaderStringAsync({
		payload,
		secret,
		cryptoProvider: Stripe.createSubtleCryptoProvider(),
	});
}

const event = (id: string) =>
	JSON.stringify({ id, object: "event", type: "checkout.session.completed", data: { object: { id: "cs_test_1" } } });

describe("Stripe webhooks", () => {
	it("accepts a correctly signed event and processes it once", async () => {
		const body = event("evt_spike_1");
		const first = await call("/v1/webhooks/stripe", {
			method: "POST",
			body,
			headers: { "stripe-signature": await signed(body) },
		});
		expect(first.status).toBe(200);
		expect(await first.json()).toEqual({ received: true, duplicate: false });

		const redelivered = await call("/v1/webhooks/stripe", {
			method: "POST",
			body,
			headers: { "stripe-signature": await signed(body) },
		});
		expect(await redelivered.json()).toEqual({ received: true, duplicate: true });

		expect(await db().select().from(webhookEvents).where(eq(webhookEvents.eventId, "evt_spike_1"))).toHaveLength(1);
		const processed = await db().select().from(jobs).where(eq(jobs.idempotencyKey, "stripe:evt_spike_1"));
		expect(processed.map((j) => j.status)).toEqual(["done"]);
	});

	it("rejects a bad or missing signature", async () => {
		const body = event("evt_spike_2");
		const forged = await call("/v1/webhooks/stripe", {
			method: "POST",
			body,
			headers: { "stripe-signature": await signed(body, "whsec_wrong") },
		});
		expect(forged.status).toBe(400);
		expect((await call("/v1/webhooks/stripe", { method: "POST", body })).status).toBe(400);
		expect(await db().select().from(webhookEvents).where(eq(webhookEvents.eventId, "evt_spike_2"))).toHaveLength(0);
	});
});
