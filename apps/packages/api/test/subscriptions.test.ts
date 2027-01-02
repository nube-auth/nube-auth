// What a payment does to a license: renewals, trials, late payments, failures and cancellations.

import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
	licenses,
	payment_provider_configs,
	plans,
	price_provider_refs,
	prices,
	sessions,
	subscriptions,
	users,
	webhook_logs,
} from "#runtime/schema.ts";
import { queued, runDueJobs } from "#test/harness.ts";
import { expireLicenses } from "../src/billing/jobs/expire-licenses.ts";
import { rescueWebhookLogs } from "../src/billing/jobs/webhook-rescue.ts";
import { sessionStore } from "../src/platform/app-sessions.ts";
import { cancelSubscription, resumeSubscription } from "../src/utils/subscription-actions.ts";
import { next } from "./admin-helpers.ts";
import { checkoutEvent, deliverStripeEvent, fakeStripe, setup, sign } from "./billing-helpers.ts";
import { bearer, client, userCookie } from "./gateway-helpers.ts";
import { db, uniqueEmail } from "./helpers.ts";

afterEach(() => vi.restoreAllMocks());

const DAY = 86_400_000;
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
/** Whole seconds, which is what Stripe sends. */
const inDays = (days: number) => new Date(seconds(new Date(Date.now() + days * DAY)) * 1000);

type Setup = Awaited<ReturnType<typeof setup>>;

/** An app with a monthly price, and a customer who can subscribe to it. */
async function monthly() {
	const s = await setup();
	await db().update(prices).set({ billing_type: "recurring", interval: "month" }).where(eq(prices.id, s.price.id));
	const [customer] = await db()
		.insert(users)
		.values({ public_id: `USR0${String(next()).padStart(9, "0")}`, primary_email: uniqueEmail("customer") })
		.returning();
	return { ...s, customer: customer!, subscriptionId: `sub_${next()}` };
}
type Monthly = Awaited<ReturnType<typeof monthly>>;

const session = (s: Monthly, periodEnd: Date, extra: Record<string, unknown> = {}) => ({
	id: "cs_sub",
	object: "checkout.session",
	amount_total: 900,
	currency: "usd",
	payment_status: "paid",
	payment_intent: `pi_${next()}`,
	customer: "cus_1",
	customer_email: s.customer.primary_email,
	metadata: metadataOf(s),
	subscription: {
		id: s.subscriptionId,
		object: "subscription",
		status: "active",
		items: { data: [{ current_period_end: seconds(periodEnd) }] },
	},
	...extra,
});
const metadataOf = (s: Setup & { customer: { public_id: string } }) => ({
	appId: s.appId,
	userId: s.customer.public_id,
	planId: s.planId,
	priceId: s.price.public_id,
});

const invoice = (s: Monthly, type: "payment_succeeded" | "payment_failed", periodEnd = inDays(31)) => ({
	id: `evt_${next()}`,
	type: `invoice.${type}`,
	data: {
		object: {
			id: `in_${next()}`,
			object: "invoice",
			billing_reason: "subscription_cycle",
			amount_paid: type === "payment_succeeded" ? 900 : 0,
			amount_due: 900,
			currency: "usd",
			status: type === "payment_succeeded" ? "paid" : "open",
			customer: "cus_1",
			customer_email: s.customer.primary_email,
			payment_intent: `pi_${next()}`,
			subscription: s.subscriptionId,
			lines: { data: [{ period: { end: seconds(periodEnd) } }] },
			metadata: {},
		},
	},
});
const ended = (s: Monthly) => ({
	id: `evt_${next()}`,
	type: "customer.subscription.deleted",
	data: { object: { id: s.subscriptionId, customer: "cus_1", items: { data: [] }, metadata: {} } },
});
const bought = () => JSON.parse(checkoutEvent(`evt_${next()}`, "cs_sub"));

const licenseOf = async (s: Monthly) =>
	(
		await db()
			.select()
			.from(licenses)
			.where(and(eq(licenses.app_id, s.appRow.id), eq(licenses.user_id, s.customer.id)))
	)[0];
const subscriptionOf = async (s: Monthly) =>
	(await db().select().from(subscriptions).where(eq(subscriptions.provider_subscription_id, s.subscriptionId)))[0];

/** A paid, running subscription. */
async function subscribed(periodEnd = inDays(31), answer?: Parameters<typeof fakeStripe>[1]) {
	const s = await monthly();
	const calls = fakeStripe(() => session(s, periodEnd), answer);
	expect(await deliverStripeEvent(s.configId, bought())).toBe("completed");
	return { s, calls };
}
async function freePlan(s: Monthly) {
	const response = await s.admin.write("POST", `/v1/admin/apps/${s.appId}/plans`, { name: "Free", slug: "free" });
	expect(response.status).toBe(201);
	const [plan] = await db()
		.select()
		.from(plans)
		.where(and(eq(plans.app_id, s.appRow.id), eq(plans.slug, "free")));
	return plan!;
}

describe("how long a payment lasts", () => {
	it("until the day the provider says, and a day longer so a renewal can arrive", async () => {
		const first = inDays(28);
		const { s } = await subscribed(first);
		expect((await licenseOf(s))!.valid_until).toEqual(new Date(first.getTime() + DAY));
		expect(await subscriptionOf(s)).toMatchObject({ status: "active", billing_period_end: first });
		expect((await subscriptionOf(s))!.public_id).toMatch(/^SUB0/);

		const second = inDays(59);
		expect(await deliverStripeEvent(s.configId, invoice(s, "payment_succeeded", second))).toBe("completed");
		expect((await licenseOf(s))!.valid_until).toEqual(new Date(second.getTime() + DAY));

		// An older invoice that arrives late takes nothing away.
		expect(await deliverStripeEvent(s.configId, invoice(s, "payment_succeeded", first))).toBe("completed");
		expect((await licenseOf(s))!.valid_until).toEqual(new Date(second.getTime() + DAY));
	});

	it("a free trial gives a license, and its first real payment goes on from there", async () => {
		const s = await monthly();
		const trialEnd = inDays(14);
		fakeStripe(() =>
			session(s, trialEnd, {
				amount_total: 0,
				payment_status: "no_payment_required",
				payment_intent: null,
				subscription: {
					id: s.subscriptionId,
					status: "trialing",
					trial_end: seconds(trialEnd),
					items: { data: [{ current_period_end: seconds(trialEnd) }] },
				},
			}),
		);
		expect(await deliverStripeEvent(s.configId, bought())).toBe("completed");
		expect(await licenseOf(s)).toMatchObject({
			status: "active",
			valid_until: new Date(trialEnd.getTime() + DAY),
		});
		expect(await subscriptionOf(s)).toMatchObject({ status: "trialing", trial_end: trialEnd });

		const paidUntil = inDays(45);
		expect(await deliverStripeEvent(s.configId, invoice(s, "payment_succeeded", paidUntil))).toBe("completed");
		expect(await subscriptionOf(s)).toMatchObject({ status: "active", billing_period_end: paidUntil });
		expect((await licenseOf(s))!.valid_until).toEqual(new Date(paidUntil.getTime() + DAY));
	});

	it("a bank payment gives the license when the money arrives, not before", async () => {
		const s = await monthly();
		let paymentStatus = "unpaid";
		fakeStripe(() => session(s, inDays(31), { payment_status: paymentStatus }));
		expect(await deliverStripeEvent(s.configId, bought())).toBe("completed");
		expect(await licenseOf(s)).toBeUndefined();

		paymentStatus = "paid";
		const settled = { ...bought(), type: "checkout.session.async_payment_succeeded" };
		expect(await deliverStripeEvent(s.configId, settled)).toBe("completed");
		expect((await licenseOf(s))!.status).toBe("active");
	});
});

describe("when the time is over", () => {
	it("the license counts as expired at once, and is marked and reported at the next upkeep", async () => {
		const { s } = await subscribed(inDays(20));
		const token = `expiry-token-${next()}`;
		const [core] = await db()
			.insert(sessions)
			.values({
				public_id: `SES0${String(next()).padStart(9, "0")}`,
				user_id: s.customer.id,
				expires_at: inDays(1),
			})
			.returning();
		await sessionStore.setAppSession(token, s.customer.public_id, s.appId, 3600, {
			coreSessionId: core!.public_id,
		});
		const license = (await licenseOf(s))!;
		const ask = async (path: string) => (await client().get(path, bearer(token))).json();
		const answers = async () => [
			((await ask("/v1/me/subscription")) as { hasActivePlan: boolean }).hasActivePlan,
			((await ask(`/v1/license/${s.appId}`)) as { status: string }).status,
			await ask(`/v1/license/check?licenseId=${license.public_id}&appId=${s.appId}&deviceId=d1`),
		];
		expect(await answers()).toMatchObject([true, "active", { valid: true }]);

		await db()
			.update(licenses)
			.set({ valid_until: inDays(-1) })
			.where(eq(licenses.id, license.id));
		expect(await answers()).toMatchObject([false, "expired", { valid: false, reason: "expired" }]);

		const reported = async () =>
			(await queued("webhook.outbound")).filter(
				(job) =>
					job.payload["event"] === "license.expired" &&
					JSON.stringify(job.payload).includes(license.public_id),
			);
		await expireLicenses();
		await expireLicenses();
		expect((await licenseOf(s))!.status).toBe("expired");
		expect(await reported()).toHaveLength(1);

		// The customer pays after all.
		expect(await deliverStripeEvent(s.configId, invoice(s, "payment_succeeded"))).toBe("completed");
		expect(await answers()).toMatchObject([true, "active", { valid: true }]);
	});
});

describe("when a payment fails", () => {
	it("a first payment leaves the plan the customer already has alone", async () => {
		const s = await monthly();
		fakeStripe(() => ({}));
		const free = await freePlan(s);
		await db()
			.insert(licenses)
			.values({
				public_id: `LIC0${String(next()).padStart(9, "0")}`,
				user_id: s.customer.id,
				app_id: s.appRow.id,
				plan_id: free.id,
			});
		const declined = invoice(s, "payment_failed");
		Object.assign(declined.data.object, { metadata: metadataOf(s), billing_reason: "subscription_create" });
		expect(await deliverStripeEvent(s.configId, declined)).toBe("completed");
		expect(await licenseOf(s)).toMatchObject({ status: "active", plan_id: free.id, valid_until: null });
	});

	it("a renewal gets seven days from the first failure, however often it is tried", async () => {
		const { s } = await subscribed(inDays(0));
		expect(await deliverStripeEvent(s.configId, invoice(s, "payment_failed"))).toBe("completed");
		const graced = (await licenseOf(s))!;
		expect(graced.status).toBe("active");
		expect(Math.abs(graced.valid_until!.getTime() - (Date.now() + 7 * DAY))).toBeLessThan(60_000);
		expect((await subscriptionOf(s))!.status).toBe("past_due");

		expect(await deliverStripeEvent(s.configId, invoice(s, "payment_failed"))).toBe("completed");
		expect((await licenseOf(s))!.valid_until).toEqual(graced.valid_until);

		expect(await deliverStripeEvent(s.configId, invoice(s, "payment_succeeded"))).toBe("completed");
		expect(await subscriptionOf(s)).toMatchObject({ status: "active", grace_period_end: null });
	});
});

describe("when a subscription ends", () => {
	it("time already paid for is kept", async () => {
		const paidUntil = inDays(20);
		const { s } = await subscribed(paidUntil);
		expect(await deliverStripeEvent(s.configId, ended(s))).toBe("completed");
		expect(await licenseOf(s)).toMatchObject({ status: "active", valid_until: paidUntil });
		expect((await subscriptionOf(s))!.status).toBe("canceled");
	});

	it("an admin ends it at the provider first, and the free plan that follows stays", async () => {
		let refuse = true;
		const { s, calls } = await subscribed(inDays(20), ({ method, path }) =>
			method === "DELETE" && path.startsWith("/v1/subscriptions/")
				? refuse
					? { status: 400, body: { error: { message: "no" } } }
					: { body: { id: "sub_x", object: "subscription", status: "canceled" } }
				: undefined,
		);
		const free = await freePlan(s);
		const { public_id } = (await subscriptionOf(s))!;
		const cancel = () =>
			s.admin.write("PATCH", `/v1/admin/apps/${s.appId}/subscriptions/${public_id}`, { action: "cancel" });

		expect((await cancel()).status).toBe(502);
		expect((await subscriptionOf(s))!.status).toBe("active");

		refuse = false;
		expect((await cancel()).status).toBe(200);
		expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(
			Array(2).fill(`/v1/subscriptions/${s.subscriptionId}`),
		);
		expect(await licenseOf(s)).toMatchObject({ status: "active", plan_id: free.id, valid_until: null });

		// Stripe reports the end we caused.
		expect(await deliverStripeEvent(s.configId, ended(s))).toBe("completed");
		expect(await licenseOf(s)).toMatchObject({ status: "active", plan_id: free.id });
		expect((await cancel()).status).toBe(400);
	});

	it("removing a user or revoking a license stops the charges too", async () => {
		const answer: Parameters<typeof fakeStripe>[1] = ({ method }) =>
			method === "DELETE" ? { body: { id: "sub_x", object: "subscription", status: "canceled" } } : undefined;
		const canceled = (calls: ReturnType<typeof fakeStripe>) => calls.filter((c) => c.method === "DELETE").length;

		const removed = await subscribed(inDays(20), answer);
		const { s } = removed;
		const url = `/v1/admin/projects/${s.projectId}/apps/${s.appId}/users/${s.customer.public_id}`;
		const response = await s.admin.write("POST", url);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ cleanup: { endedSubscriptions: 1, licensesRemoved: 1 } });
		expect(canceled(removed.calls)).toBe(1);

		vi.restoreAllMocks();
		const revoked = await subscribed(inDays(20), answer);
		const license = (await licenseOf(revoked.s))!;
		const path = `/v1/admin/apps/${revoked.s.appId}/licenses/${license.public_id}`;
		expect((await revoked.s.admin.write("DELETE", path)).status).toBe(200);
		expect(canceled(revoked.calls)).toBe(1);
	});
});

describe("payment events that go wrong", () => {
	/** Stripe's client tries a failed call three times itself, which takes a few seconds. */
	const becomes = (configId: string, eventId: string, status: string) =>
		vi.waitFor(
			async () => {
				const [log] = await db()
					.select()
					.from(webhook_logs)
					.where(eq(webhook_logs.event_id, `${configId}:${eventId}`));
				expect(log!.status).toBe(status);
			},
			{ timeout: 8000, interval: 25 },
		);

	it("a sale survives Stripe being down: retried, shown to the admin, rescued or resent", async () => {
		const s = await monthly();
		let down = true;
		fakeStripe(
			() => session(s, inDays(31)),
			({ path }) =>
				down && path.startsWith("/v1/checkout/sessions/")
					? { status: 500, body: { error: { message: "down" } } }
					: undefined,
		);
		const event = bought();
		expect(await deliverStripeEvent(s.configId, event)).toBe("failed");
		expect(await licenseOf(s)).toBeUndefined();

		const list = async (who: Setup["admin"]) => {
			const response = await who.read("/v1/admin/billing/webhooks");
			return ((await response.json()) as { webhooks: { id: string; event_id: string; status: string }[] })
				.webhooks;
		};
		const shown = (await list(s.admin)).find((w) => w.event_id === event.id)!;
		expect(shown.status).toBe("failed");
		const stranger = await setup();
		expect((await list(stranger.admin)).map((w) => w.id)).not.toContain(shown.id);
		const retry = (who: Setup["admin"]) => who.write("POST", `/v1/admin/billing/webhooks/${shown.id}/retry`);
		expect((await retry(stranger.admin)).status).toBe(404);

		// Still down: the admin's retry fails as well. The rescue picks it up later.
		expect((await retry(s.admin)).status).toBe(200);
		await becomes(s.configId, event.id, "failed");
		down = false;
		await db()
			.update(webhook_logs)
			.set({ updated_at: new Date(Date.now() - 3_600_000) })
			.where(eq(webhook_logs.event_id, `${s.configId}:${event.id}`));
		await rescueWebhookLogs();
		await becomes(s.configId, event.id, "completed");
		expect((await licenseOf(s))!.status).toBe("active");
		expect((await retry(s.admin)).status).toBe(400);
	}, 20_000);

	it("an event the provider sends again is processed if it failed before, and only then", async () => {
		const s = await monthly();
		let down = true;
		const calls = fakeStripe(
			() => session(s, inDays(31)),
			({ path }) =>
				down && path.startsWith("/v1/checkout/sessions/")
					? { status: 500, body: { error: { message: "down" } } }
					: undefined,
		);
		const event = bought();
		expect(await deliverStripeEvent(s.configId, event)).toBe("failed");
		down = false;
		await deliverStripeEvent(s.configId, event);
		await becomes(s.configId, event.id, "completed");
		const asked = calls.length;
		await deliverStripeEvent(s.configId, event);
		await runDueJobs();
		expect(calls).toHaveLength(asked);
	}, 20_000);

	it("an event with a wrong signature is refused, noted, and can never be run", async () => {
		const s = await setup();
		fakeStripe(() => ({}));
		const body = checkoutEvent(`evt_forged_${next()}`, "cs_forged");
		const response = await client().send(`/v1/payment/webhooks/stripe/${s.configId}`, {
			method: "POST",
			headers: { "content-type": "application/json", "stripe-signature": await sign(body, "whsec_wrong") },
			body,
		});
		expect(response.status).toBe(400);
		const [config] = await db()
			.select()
			.from(payment_provider_configs)
			.where(eq(payment_provider_configs.public_id, s.configId));
		const [log] = await db().select().from(webhook_logs).where(eq(webhook_logs.provider_config_id, config!.id));
		expect(log).toMatchObject({ status: "signature_failed", event_id: null, request_body: {} });

		expect((await s.admin.write("POST", `/v1/admin/billing/webhooks/${log!.public_id}/retry`)).status).toBe(400);
		await db()
			.update(webhook_logs)
			.set({ status: "failed", updated_at: new Date(0) })
			.where(eq(webhook_logs.id, log!.id));
		await rescueWebhookLogs();
		expect(await queued("billing.webhook", `webhook-log:${log!.id}:1`)).toEqual([]);
	});
});

describe("checkout", () => {
	it("uses one account's key with that account's own price", async () => {
		const calls = fakeStripe(() => ({}));
		const s = await setup();
		// Setting up queued a sync of this price, which would overwrite the IDs given below.
		await vi.waitFor(async () => {
			const syncs = (await queued("plan.sync")).filter((job) => job.payload["planId"] === s.planId);
			expect(syncs.map((job) => job.status)).toEqual(["done"]);
		});
		const added = await s.admin.write("POST", `/v1/admin/providers/${s.projectId}/configs`, {
			provider: "stripe",
			environment: "production",
			name: "Live",
			credentials: { secretKey: "sk_live_second" },
			webhookSecret: "whsec_live",
		});
		expect(added.status).toBe(201);
		const configs = await db()
			.select()
			.from(payment_provider_configs)
			.where(eq(payment_provider_configs.project_id, s.appRow.project_id));
		await db()
			.insert(price_provider_refs)
			.values(
				configs.map((config) => ({
					public_id: `PPR0${String(next()).padStart(9, "0")}`,
					price_id: s.price.id,
					provider_config_id: config.id,
					provider: "stripe",
					external_price_id: `price_${config.environment}`,
				})),
			)
			.onConflictDoUpdate({
				target: [price_provider_refs.price_id, price_provider_refs.provider_config_id],
				set: { external_price_id: "price_test" },
			});

		const used = async (isDefault: string) => {
			for (const config of configs) {
				await db()
					.update(payment_provider_configs)
					.set({ is_default: config.environment === isDefault })
					.where(eq(payment_provider_configs.id, config.id));
			}
			calls.length = 0;
			const { startCheckout } = await import("../src/routes/payment/checkout.ts");
			const result = await startCheckout({
				payer: { id: s.admin.user.id, public_id: s.admin.user.public_id, email: s.admin.email },
				request: {
					appId: s.appId,
					priceId: s.price.public_id,
					successUrl: "https://app.test/ok",
					cancelUrl: "https://app.test/no",
				},
			});
			expect(result).toMatchObject({ ok: true });
			const call = calls.find((c) => c.path === "/v1/checkout/sessions")!;
			return [call.key, new URLSearchParams(call.body).get("line_items[0][price]")];
		};
		expect(await used("test")).toEqual(["sk_test_billing", "price_test"]);
		expect(await used("production")).toEqual(["sk_live_second", "price_production"]);
		// With no default, a real customer should not end up in the test account.
		expect(await used("none")).toEqual(["sk_live_second", "price_production"]);
	});
});

describe("the emails a customer gets", () => {
	const emailsTo = async (s: Monthly) =>
		(await queued("email.send"))
			.filter((job) => job.payload["to"] === s.customer.primary_email)
			.map((job) => job.payload["templateSlug"]);

	it("one when it starts, none for a renewal, and one for the first failed payment", async () => {
		const { s } = await subscribed(inDays(0));
		expect(await emailsTo(s)).toEqual(["subscription-started"]);
		await deliverStripeEvent(s.configId, invoice(s, "payment_succeeded"));
		expect(await emailsTo(s)).toEqual(["subscription-started"]);
		await deliverStripeEvent(s.configId, invoice(s, "payment_failed"));
		await deliverStripeEvent(s.configId, invoice(s, "payment_failed"));
		expect(await emailsTo(s)).toEqual(["subscription-started", "payment-failed"]);
	});

	it("one when it is canceled and resumed, and none again when the provider reports the end", async () => {
		const { s } = await subscribed(inDays(20), ({ method, path }) =>
			method === "POST" && path.startsWith("/v1/subscriptions/")
				? { body: { id: "sub_x", object: "subscription", status: "active" } }
				: undefined,
		);
		const appRef = { id: s.appRow.id, public_id: s.appId, multiple_licenses: false };
		const about = async () =>
			({ app: appRef, user: s.customer, sub: (await subscriptionOf(s))!, actor: "user" }) as const;
		expect(await cancelSubscription(db(), await about())).toMatchObject({ ok: true });
		expect(await resumeSubscription(db(), await about())).toMatchObject({ ok: true });
		expect(await cancelSubscription(db(), await about())).toMatchObject({ ok: true });
		await deliverStripeEvent(s.configId, ended(s));
		expect(await emailsTo(s)).toEqual([
			"subscription-started",
			"subscription-cancelled",
			"subscription-resumed",
			"subscription-cancelled",
		]);
	});

	it("one when the provider ends it", async () => {
		const { s } = await subscribed();
		await deliverStripeEvent(s.configId, ended(s));
		await deliverStripeEvent(s.configId, ended(s));
		expect(await emailsTo(s)).toEqual(["subscription-started", "subscription-cancelled"]);
	});
});

describe("the user dashboard", () => {
	/** A signed-in session of this user, for the dashboard or for an app. */
	async function signedIn(userPublicId: string, userId: number, appId = "user-dashboard") {
		const token = `me-token-${next()}`;
		const csrf = `csrf-${next()}`;
		const coreSessionId = `SES0${String(next()).padStart(15, "0")}`;
		await db()
			.insert(sessions)
			.values({ public_id: coreSessionId, user_id: userId, expires_at: inDays(1) });
		await sessionStore.setAppSession(token, userPublicId, appId, 3600, { coreSessionId, csrfToken: csrf }, {});
		const cookie = `${userCookie(token)}; nube_csrf_token=${csrf}`;
		return { headers: appId === "user-dashboard" ? { cookie } : bearer(token), csrf };
	}
	const allowed = ({ method, path }: { method: string; path: string }) =>
		method === "POST" && path.startsWith("/v1/subscriptions/")
			? { body: { id: "sub_x", object: "subscription", status: "active" } }
			: undefined;

	it("lists, cancels and resumes the user's own subscriptions", async () => {
		const { s } = await subscribed(inDays(20), allowed);
		const me = await signedIn(s.customer.public_id, s.customer.id);
		const http = client();
		const list = async () =>
			(
				(await (await http.get("/v1/me/subscriptions", me.headers)).json()) as {
					subscriptions: Array<Record<string, unknown> & { id: string }>;
				}
			).subscriptions;
		const act = (id: string, action: string, csrf = me.csrf) =>
			http.post(
				`/v1/me/subscriptions/${id}/${action}`,
				{},
				{ ...me.headers, ...(csrf ? { "x-nube-csrf-token": csrf } : {}) },
			);

		const [sub] = await list();
		expect(sub).toMatchObject({ status: "active", canCancel: true, canResume: false, interval: "month" });
		expect((await act(sub!.id, "cancel", "")).status).toBe(403);
		expect((await act(sub!.id, "cancel")).status).toBe(200);
		expect((await list())[0]).toMatchObject({ status: "canceled", canCancel: false, canResume: true });
		expect((await act(sub!.id, "resume")).status).toBe(200);
		expect((await list())[0]).toMatchObject({ status: "active", canCancel: true });

		const connections = await http.get("/v1/me/connections", me.headers);
		expect(connections.status).toBe(200);
		expect(await connections.json()).toMatchObject({ signIn: expect.any(Array), apps: expect.any(Array) });
	});

	it("shows nobody else's, and nothing at all to an app's session", async () => {
		const { s } = await subscribed(inDays(20), allowed);
		const id = (await subscriptionOf(s))!.public_id;
		const other = await monthly();
		const stranger = await signedIn(other.customer.public_id, other.customer.id);
		const http = client();
		expect(await (await http.get("/v1/me/subscriptions", stranger.headers)).json()).toEqual({ subscriptions: [] });
		const cancel = await http.post(
			`/v1/me/subscriptions/${id}/cancel`,
			{},
			{ ...stranger.headers, "x-nube-csrf-token": stranger.csrf },
		);
		expect(cancel.status).toBe(404);

		const app = await signedIn(s.customer.public_id, s.customer.id, s.appId);
		for (const path of ["subscriptions", "connections"]) {
			expect((await http.get(`/v1/me/${path}`, app.headers)).status).toBe(403);
		}
		expect((await http.post(`/v1/me/subscriptions/${id}/cancel`, {}, app.headers)).status).toBe(403);
		expect((await subscriptionOf(s))!.status).toBe("active");
	});
});
