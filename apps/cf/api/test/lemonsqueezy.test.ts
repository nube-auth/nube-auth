// Lemon Squeezy events, shaped as in https://docs.lemonsqueezy.com/help/webhooks/webhook-requests.

import { createHmac } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { describe, expect, it, vi } from "vite-plus/test";
import { licenses, payment_transactions, prices, subscriptions, webhook_logs } from "../src/db/schema.ts";
import { next } from "./admin-helpers.ts";
import { setup } from "./billing-helpers.ts";
import { client } from "./gateway-helpers.ts";
import { db } from "./helpers.ts";

const SECRET = "ls_webhook_secret";

async function store(recurring: boolean) {
	const s = await setup();
	const provider = await s.admin.write("POST", `/v1/admin/providers/${s.projectId}/configs`, {
		provider: "lemonsqueezy",
		environment: "test",
		credentials: { apiKey: "ls_key", storeId: "1" },
		webhookSecret: SECRET,
	});
	expect(provider.status, await provider.clone().text()).toBe(201);
	const configId = ((await provider.json()) as { id: string }).id;
	if (recurring) {
		await db()
			.update(prices)
			.set({ billing_type: "recurring", interval: "month" })
			.where(eq(prices.id, s.price.id));
	}
	const custom_data = {
		appId: s.appId,
		userId: s.admin.user.public_id,
		planId: s.planId,
		priceId: s.price.public_id,
		interval: recurring ? "month" : "one_time",
	};
	/** Sends an event and waits until it is processed. Returns how that ended. */
	const deliver = async (event_name: string, id: string, attributes: Record<string, unknown>) => {
		const body = JSON.stringify({ meta: { event_name, custom_data }, data: { id, type: "x", attributes } });
		const response = await client().send(`/v1/payment/webhooks/lemonsqueezy/${configId}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-signature": createHmac("sha256", SECRET).update(body).digest("hex"),
			},
			body,
		});
		expect(response.status).toBe(200);
		return vi.waitFor(
			async () => {
				const logs = await db()
					.select()
					.from(webhook_logs)
					.where(like(webhook_logs.event_id, `${configId}:%`));
				const log = logs.find((row) => JSON.stringify(row.request_body) === body);
				expect(["completed", "failed", "skipped"]).toContain(log?.status);
				return log!.status;
			},
			{ timeout: 5000, interval: 25 },
		);
	};
	const license = async () => (await db().select().from(licenses).where(eq(licenses.app_id, s.appRow.id)))[0];
	const payments = async () =>
		db()
			.select()
			.from(payment_transactions)
			.where(eq(payment_transactions.license_id, (await license())?.id ?? 0));
	return { s, deliver, license, payments };
}

const paid = (extra: Record<string, unknown> = {}) => ({
	status: "paid",
	currency: "USD",
	customer_id: 7,
	user_email: "buyer@example.com",
	total: 1080,
	tax: 180,
	tax_inclusive: false,
	...extra,
});

describe("Lemon Squeezy", () => {
	it("grants a license for a one-time order with tax on top, and ends it on a refund", async () => {
		const { deliver, license, payments } = await store(false);
		const order = String(next());
		expect(await deliver("order_created", order, paid())).toBe("completed");
		expect((await license())?.status).toBe("active");
		expect((await payments()).map((p) => p.amount_cents)).toEqual([900]);

		const partly = paid({ refunded: false, refunded_amount: 100, status: "partial_refund" });
		expect(await deliver("order_refunded", order, partly)).toBe("completed");
		expect((await license())?.status).toBe("active");
		expect(await deliver("order_refunded", order, paid({ refunded: true, refunded_amount: 1080 }))).toBe(
			"completed",
		);
		expect((await license())?.status).toBe("refunded");
	});

	it("records a new subscription once and extends it on renewals only", async () => {
		const { s, deliver, license, payments } = await store(true);
		const subscription = String(next());
		const [first, second] = [String(next()), String(next())];
		expect(await deliver("order_created", first, paid())).toBe("skipped");
		expect(await deliver("subscription_created", subscription, { status: "active" })).toBe("skipped");
		const invoice = paid({ subscription_id: Number(subscription) });
		expect(await deliver("subscription_payment_success", first, { ...invoice, billing_reason: "initial" })).toBe(
			"completed",
		);
		expect(await payments()).toHaveLength(1);
		const started = (await license())!;
		expect(started.status).toBe("active");

		expect(await deliver("subscription_updated", subscription, { status: "active" })).toBe("skipped");
		expect((await license())!.valid_until).toEqual(started.valid_until);

		expect(await deliver("subscription_payment_success", second, { ...invoice, billing_reason: "renewal" })).toBe(
			"completed",
		);
		expect(await payments()).toHaveLength(2);
		const renewed = (await license())!;
		expect(renewed.id).toBe(started.id);
		expect(renewed.valid_until!.getTime()).toBeGreaterThan(started.valid_until!.getTime());

		expect(await deliver("subscription_cancelled", subscription, { status: "cancelled" })).toBe("completed");
		const [row] = await db().select().from(subscriptions).where(eq(subscriptions.app_id, s.appRow.id));
		expect(row?.status).toBe("canceled");
	});
});
