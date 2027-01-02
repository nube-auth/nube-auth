import { createId } from "@nube-auth/shared";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
	licenses,
	payment_provider_configs,
	payment_transactions,
	prices,
	purchases,
	subscriptions,
} from "#runtime/schema.ts";
import { queued } from "#test/harness.ts";
import { next } from "./admin-helpers.ts";
import { deliverStripeEvent, fakeStripe, setup } from "./billing-helpers.ts";
import { db } from "./helpers.ts";

afterEach(() => vi.restoreAllMocks());

type Setup = Awaited<ReturnType<typeof setup>>;
type Answer = NonNullable<Parameters<typeof fakeStripe>[1]>;

const refunded: Answer = ({ method, path, body }) =>
	method === "POST" && path === "/v1/refunds"
		? {
				body: {
					id: `re_${next()}`,
					object: "refund",
					status: "succeeded",
					amount: Number(new URLSearchParams(body).get("amount") ?? 900),
					currency: "usd",
				},
			}
		: undefined;

/** Buys the app's one-time price through a webhook, as a real checkout would. */
async function buy(answer: Answer) {
	const s = await setup();
	const paymentIntent = `pi_${next()}`;
	const calls = fakeStripe(() => checkoutSession(s, { payment_intent: paymentIntent }), answer);
	expect(await deliverStripeEvent(s.configId, checkout())).toBe("completed");
	const [purchase] = await db().select().from(purchases).where(eq(purchases.app_id, s.appRow.id));
	const refund = (amount: number) =>
		s.admin.write("POST", "/v1/admin/billing/refunds", {
			purchase_id: purchase!.public_id,
			amount,
			reason: "Asked for it",
		});
	const refundCalls = () => calls.filter((c) => c.path === "/v1/refunds").map((c) => new URLSearchParams(c.body));
	return { s, purchase: purchase!, paymentIntent, refund, refundCalls };
}

const checkout = () => ({
	id: `evt_${next()}`,
	type: "checkout.session.completed",
	data: { object: { id: "cs_buy", object: "checkout.session" } },
});

const checkoutSession = (s: Setup, extra: Record<string, unknown>) => ({
	id: "cs_buy",
	object: "checkout.session",
	amount_total: 900,
	currency: "usd",
	payment_status: "paid",
	customer: "cus_1",
	customer_email: s.admin.email,
	metadata: { appId: s.appId, userId: s.admin.user.public_id, planId: s.planId, priceId: s.price.public_id },
	...extra,
});

const refundRows = (purchaseId: number) =>
	db()
		.select()
		.from(payment_transactions)
		.where(and(eq(payment_transactions.purchase_id, purchaseId), eq(payment_transactions.type, "refund")));
const licenseOf = async (s: Setup) => (await db().select().from(licenses).where(eq(licenses.app_id, s.appRow.id)))[0]!;
const statusOf = async (id: number) => (await db().select().from(purchases).where(eq(purchases.id, id)))[0]!.status;

describe("refunds", () => {
	it("an admin refund goes to the provider, under the payment that was made", async () => {
		const { purchase, paymentIntent, refund, refundCalls } = await buy(refunded);
		const response = await refund(900);
		expect(response.status).toBe(201);
		expect(refundCalls()).toHaveLength(1);
		expect(refundCalls()[0]!.get("payment_intent")).toBe(paymentIntent);
		expect((await refundRows(purchase.id)).map((r) => [r.status, r.amount_cents])).toEqual([["success", 900]]);
		expect(await statusOf(purchase.id)).toBe("refunded");
		expect((await refund(900)).status).toBe(400);
		expect(refundCalls()).toHaveLength(1);
	});

	it("partial refunds add up to the payment and no further", async () => {
		const { purchase, refund, refundCalls } = await buy(refunded);
		expect((await refund(400)).status).toBe(201);
		expect(refundCalls()[0]!.get("amount")).toBe("400");
		expect(await statusOf(purchase.id)).toBe("completed");
		expect((await refund(501)).status).toBe(400);
		expect((await refund(500)).status).toBe(201);
		expect(await statusOf(purchase.id)).toBe("refunded");
	});

	it("the admin pages get what a purchase cost, and nothing for a checkout that was never paid", async () => {
		const { s, purchase, refund } = await buy(refunded);
		const { id: _, payment_transaction_id: __, ...checkoutOnly } = purchase;
		await db()
			.insert(purchases)
			.values({ ...checkoutOnly, public_id: `REQ0${String(next()).padStart(9, "0")}`, status: "abandoned" });
		// The payment stays the amount shown, not the refund that came after it.
		expect((await refund(400)).status).toBe(201);

		const paid = { id: purchase.public_id, amount: 9, currency: "usd" };
		const list = (await (await s.admin.read("/v1/admin/billing/purchases")).json()) as {
			data: { status: string }[];
		};
		expect(list.data).toHaveLength(2);
		expect(list.data.find((p) => p.status === "completed")).toMatchObject(paid);
		expect(list.data.find((p) => p.status === "abandoned")).toMatchObject({ amount: null, currency: null });
		const one = await s.admin.read(`/v1/admin/billing/purchases/${purchase.public_id}`);
		expect(await one.json()).toMatchObject({
			data: { ...paid, test: true, refundable_cents: 500, user: { email: s.admin.email } },
		});
		const refunds = await s.admin.read("/v1/admin/billing/refunds");
		expect(await refunds.json()).toMatchObject({ refunds: [{ amount: 4, purchase: paid }] });
	});

	it("keeps currencies, and real and test money, apart in the billing totals", async () => {
		const { s, purchase } = await buy(refunded);
		const license = await licenseOf(s);
		const [live] = await db()
			.insert(payment_provider_configs)
			.values({
				public_id: createId("paymentConfig"),
				project_id: s.appRow.project_id,
				provider: "stripe",
				environment: "production",
				credentials: "unused",
				created_by_user_id: s.admin.user.id,
			})
			.returning();
		const payment = (type: string, currency: string, amount_cents: number, transaction_date = new Date()) => ({
			public_id: `REQ0${String(next()).padStart(9, "0")}`,
			purchase_id: purchase.id,
			license_id: license.id,
			provider_config_id: live!.id,
			provider: "stripe",
			provider_transaction_id: `pi_${next()}`,
			type,
			status: "success",
			currency,
			amount_cents,
			transaction_date,
		});
		await db()
			.insert(payment_transactions)
			.values([
				payment("purchase", "usd", 1200),
				payment("renewal", "eur", 500),
				payment("refund", "usd", 200),
				payment("purchase", "usd", 7700, new Date("2020-03-04T22:00:00Z")),
			]);
		const stats = async (query = "") =>
			((await (await s.admin.read(`/v1/admin/billing/stats${query}`)).json()) as { data: unknown }).data;
		expect(await stats("?start_date=2021-01-01")).toMatchObject({
			live: { paid: { usd: 12, eur: 5 }, refunded: { usd: 2 }, byType: { renewal: { eur: 5 } }, payments: 2 },
			test: { paid: { usd: 9 }, refunded: {} },
		});
		// The last day counts to its end.
		expect(await stats("?start_date=2020-03-04&end_date=2020-03-04")).toMatchObject({
			live: { paid: { usd: 77 } },
		});

		const found = async (customer: string) =>
			(
				(await (
					await s.admin.read(`/v1/admin/billing/purchases?customer=${encodeURIComponent(customer)}`)
				).json()) as { data: unknown[] }
			).data.length;
		expect(await found(s.admin.email.slice(0, 8).toUpperCase())).toBe(1);
		expect(await found("%")).toBe(0);
	});

	it("two refunds at once never pay out more than was paid", async () => {
		const { purchase, refund, refundCalls } = await buy(refunded);
		await Promise.all([refund(900), refund(900), refund(900)]);
		expect(refundCalls().length).toBeLessThanOrEqual(1);
		const kept = (await refundRows(purchase.id)).filter((r) => r.status !== "failed");
		expect(kept.length).toBeLessThanOrEqual(1);
	});

	it("a rejected refund can be tried again, one with no answer can not", async () => {
		let status = 400;
		const { purchase, refund } = await buy((call) =>
			call.path === "/v1/refunds" ? { status, body: { error: { message: "no" } } } : undefined,
		);
		expect((await refund(900)).status).toBe(502);
		expect((await refundRows(purchase.id)).map((r) => r.status)).toEqual(["failed"]);

		status = 500;
		expect((await refund(900)).status).toBe(502);
		expect((await refundRows(purchase.id)).map((r) => r.status).sort()).toEqual(["failed", "pending"]);
		expect((await refund(900)).status).toBe(400);
		expect(await statusOf(purchase.id)).toBe("completed");
	});

	it("a partial refund keeps the license, a full one ends it", async () => {
		const { s, paymentIntent } = await buy(refunded);
		const chargeRefunded = (amount: number, full: boolean) => ({
			id: `evt_${next()}`,
			type: "charge.refunded",
			data: {
				object: {
					id: "ch_1",
					payment_intent: paymentIntent,
					amount_refunded: amount,
					refunded: full,
					currency: "usd",
					customer: "cus_1",
				},
			},
		});
		await deliverStripeEvent(s.configId, chargeRefunded(400, false));
		expect((await licenseOf(s)).status).toBe("active");
		await deliverStripeEvent(s.configId, chargeRefunded(900, true));
		expect((await licenseOf(s)).status).toBe("refunded");

		// Stripe reports it again. The customer hears of the purchase and of the refund once each.
		await deliverStripeEvent(s.configId, chargeRefunded(900, true));
		const emails = (await queued("email.send")).filter((job) => job.payload["to"] === s.admin.email);
		expect(emails.map((job) => job.payload["templateSlug"])).toEqual(["order-confirm", "refund-approved"]);
	});
});

describe("subscriptions", () => {
	/** Both shapes Stripe sends: accounts before 2025-03-31 name things on the invoice itself. */
	const shapes = {
		current: (subscription: string, _payment: string) => ({ parent: { subscription_details: { subscription } } }),
		older: (subscription: string, payment: string) => ({ subscription, payment_intent: payment }),
	};

	for (const [shape, invoiceFields] of Object.entries(shapes)) {
		it(`a renewal extends the license and can be refunded (${shape} invoices)`, async () => {
			const s = await setup();
			await db()
				.update(prices)
				.set({ billing_type: "recurring", interval: "month" })
				.where(eq(prices.id, s.price.id));
			const subscriptionId = `sub_${next()}`;
			const [first, second] = [`pi_first_${next()}`, `pi_second_${next()}`];
			const calls = fakeStripe(
				// A subscription checkout has no payment intent, and the adapter asks for the subscription whole.
				() =>
					checkoutSession(s, {
						payment_intent: null,
						invoice: "in_first",
						subscription: { id: subscriptionId, object: "subscription" },
					}),
				(call) => {
					const invoice = /^\/v1\/invoices\/(in_\w+)$/.exec(call.path)?.[1];
					if (!invoice) return refunded(call);
					const payment_intent = invoice === "in_first" ? first : second;
					const payment = { is_default: true, payment: { type: "payment_intent", payment_intent } };
					return { body: { id: invoice, object: "invoice", payments: { object: "list", data: [payment] } } };
				},
			);
			const invoice = (id: string, reason: string, payment: string) => ({
				id: `evt_${next()}`,
				type: "invoice.payment_succeeded",
				data: {
					object: {
						id,
						object: "invoice",
						billing_reason: reason,
						amount_paid: 900,
						currency: "usd",
						status: "paid",
						customer: "cus_1",
						customer_email: s.admin.email,
						metadata: {},
						...invoiceFields(subscriptionId, payment),
					},
				},
			});

			expect(await deliverStripeEvent(s.configId, checkout())).toBe("completed");
			const [subscription] = await db().select().from(subscriptions).where(eq(subscriptions.app_id, s.appRow.id));
			expect(subscription!.provider_subscription_id).toBe(subscriptionId);
			// The first invoice is the same payment as the checkout.
			expect(await deliverStripeEvent(s.configId, invoice("in_first", "subscription_create", first))).toBe(
				"skipped",
			);

			await db()
				.update(licenses)
				.set({ valid_until: new Date(Date.now() + 60_000) })
				.where(eq(licenses.app_id, s.appRow.id));
			expect(await deliverStripeEvent(s.configId, invoice("in_second", "subscription_cycle", second))).toBe(
				"completed",
			);
			const license = await licenseOf(s);
			expect(license.status).toBe("active");
			expect(license.valid_until!.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

			const paid = await db()
				.select()
				.from(payment_transactions)
				.where(eq(payment_transactions.license_id, license.id));
			expect(paid.map((t) => t.provider_transaction_id).sort()).toEqual([first, second].sort());

			const renewal = paid.find((t) => t.provider_transaction_id === second)!;
			const [purchase] = await db().select().from(purchases).where(eq(purchases.id, renewal.purchase_id));
			const response = await s.admin.write("POST", "/v1/admin/billing/refunds", {
				purchase_id: purchase!.public_id,
				amount: 900,
				reason: "Asked for it",
			});
			expect(response.status).toBe(201);
			const call = calls.find((c) => c.path === "/v1/refunds");
			expect(new URLSearchParams(call!.body).get("payment_intent")).toBe(second);
		});
	}
});
