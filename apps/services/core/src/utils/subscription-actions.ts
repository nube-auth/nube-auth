/**
 * Cancelling and resuming a user's subscription, shared by the user's own routes and the
 * app-backend routes. The change is made at the payment provider first: if the provider
 * refuses, nothing changes here, so NubeAuth never shows a subscription as canceled while
 * the provider keeps charging for it.
 */

import { adapterForProviderConfig, fireWebhookEvent } from "@nube-auth/billing";
import { forgetUserAppCache } from "@nube-auth/cache";
import type { Database } from "@nube-auth/db";
import { licenseHistoryQueries, licenseQueries, planQueries, priceQueries, subscriptionQueries } from "@nube-auth/db";
import type { subscriptions } from "@nube-auth/db/schema";
import { createId, createLogger, serializeError } from "@nube-auth/shared";

const log = createLogger("subscription-actions");

type Subscription = typeof subscriptions.$inferSelect;

interface AppRef {
	id: number;
	public_id: string;
	multiple_licenses: boolean;
}

interface UserRef {
	id: number;
	public_id: string;
}

export type ActionResult =
	| { ok: true; body: Record<string, unknown> }
	| { ok: false; status: 400 | 404 | 502; error: string };

const LIVE_STATUSES = ["active", "trialing", "past_due"];

/**
 * Choose the subscription to act on. With a subscriptionId it must belong to this user and
 * app. Without one, an app with a single license uses the user's subscription; an app with
 * multiple licenses needs the ID unless the user has only one that fits.
 */
export async function pickSubscription(
	db: Database,
	app: AppRef,
	user: UserRef,
	subscriptionPublicId: string | undefined,
	fits: (sub: Subscription) => boolean,
): Promise<{ sub: Subscription } | { status: 400 | 404; error: string }> {
	if (subscriptionPublicId) {
		const sub = await subscriptionQueries.findByPublicId(db, subscriptionPublicId);
		if (!sub || sub.user_id !== user.id || sub.app_id !== app.id) {
			return { status: 404, error: "Subscription not found" };
		}
		return { sub };
	}

	const candidates = (await subscriptionQueries.findAllByUserAndApp(db, user.id, app.id)).filter(fits);
	if (candidates.length === 0) return { status: 404, error: "No subscription found" };
	if (candidates.length > 1 && app.multiple_licenses) {
		return { status: 400, error: "This user has several subscriptions: pass subscriptionId" };
	}
	return { sub: candidates[0]! };
}

export const canCancel = (sub: Subscription) => LIVE_STATUSES.includes(sub.status) && !sub.cancel_at_period_end;
export const canResume = (sub: Subscription) => sub.status === "canceled" && sub.cancel_at_period_end;

export async function cancelSubscription(
	db: Database,
	params: { app: AppRef; user: UserRef; sub: Subscription; reason?: string; actor: "user" | "app" },
): Promise<ActionResult> {
	const { app, user, sub, reason, actor } = params;
	if (!canCancel(sub)) return { ok: false, status: 400, error: "Subscription is not active" };

	const now = new Date();
	const isTrial = sub.status === "trialing";

	// A trial ends at once; a paid subscription runs to the end of the period it was paid for.
	try {
		const adapter = await adapterForProviderConfig(db, sub.provider_config_id);
		await adapter.cancelSubscription(sub.provider_subscription_id, isTrial);
	} catch (error) {
		log.error(
			{ err: serializeError(error as Error), subId: sub.public_id },
			"Payment provider refused to cancel the subscription",
		);
		return { ok: false, status: 502, error: "The payment provider could not cancel the subscription" };
	}

	const changedBy =
		actor === "user" ? { changed_by_user_id: user.id, changed_by_system: false } : { changed_by_system: true };

	if (isTrial) {
		await subscriptionQueries.update(db, sub.id, {
			status: "canceled",
			canceled_at: now,
			ended_at: now,
			cancel_at_period_end: false,
		});

		// Single-license apps move the user to their free plan. With multiple licenses the
		// trial's own license simply ends.
		const freePlan = app.multiple_licenses ? undefined : await planQueries.findByAppAndSlug(db, app.id, "free");
		if (freePlan) {
			await licenseQueries.transitionToFreePlan(db, sub.license_id, freePlan.id);
		} else {
			await licenseQueries.update(db, sub.license_id, { status: "canceled", valid_until: now });
		}

		await licenseHistoryQueries.create(db, {
			public_id: createId("licenseHistory"),
			license_id: sub.license_id,
			change_type: "status_changed",
			old_value: { status: "trialing" },
			new_value: freePlan ? { status: "canceled", source: "auto_free" } : { status: "canceled" },
			reason: `${actor}_canceled`,
			...changedBy,
			notes: reason ?? null,
		});
	} else {
		await subscriptionQueries.update(db, sub.id, {
			status: "canceled",
			canceled_at: now,
			cancel_at_period_end: true,
		});

		await licenseHistoryQueries.create(db, {
			public_id: createId("licenseHistory"),
			license_id: sub.license_id,
			change_type: "status_changed",
			old_value: { subscription_status: sub.status },
			new_value: { subscription_status: "canceled", cancel_at_period_end: true },
			reason: `${actor}_canceled`,
			...changedBy,
			notes: reason ?? null,
		});
	}

	const accessUntil = isTrial ? now : (sub.billing_period_end ?? sub.next_billing_date);
	const license = await licenseQueries.findByInternalId_(db, sub.license_id);

	try {
		await fireWebhookEvent(db, app.id, "subscription.canceled", {
			subscriptionId: sub.public_id,
			licenseId: license?.public_id ?? null,
			userId: user.public_id,
			status: "canceled",
			cancelAtPeriodEnd: !isTrial,
			canceledAt: now.toISOString(),
			accessUntil: accessUntil ? new Date(accessUntil).toISOString() : null,
			reason: reason || `${actor}_canceled`,
		});
	} catch (webhookEventError) {
		log.error(
			{ err: serializeError(webhookEventError as Error), subId: sub.public_id },
			"Failed to emit subscription.canceled outbound event",
		);
	}

	log.info({ subId: sub.public_id, userId: user.public_id, actor }, "Subscription canceled");
	await forgetUserAppCache(user.public_id, app.public_id);

	return {
		ok: true,
		body: {
			subscriptionId: sub.public_id,
			status: "canceled",
			canceledAt: now.toISOString(),
			accessUntil: accessUntil ? new Date(accessUntil).toISOString() : null,
		},
	};
}

export async function resumeSubscription(
	db: Database,
	params: { app: AppRef; user: UserRef; sub: Subscription; actor: "user" | "app" },
): Promise<ActionResult> {
	const { app, user, sub, actor } = params;
	if (!canResume(sub)) {
		return { ok: false, status: 400, error: "Subscription cannot be resumed — it was not canceled at period end" };
	}
	if (sub.billing_period_end && new Date(sub.billing_period_end) < new Date()) {
		return { ok: false, status: 400, error: "Billing period has already ended — cannot resume" };
	}

	try {
		const adapter = await adapterForProviderConfig(db, sub.provider_config_id);
		await adapter.resumeSubscription(sub.provider_subscription_id);
	} catch (error) {
		log.error(
			{ err: serializeError(error as Error), subId: sub.public_id },
			"Payment provider refused to resume the subscription",
		);
		return { ok: false, status: 502, error: "The payment provider could not resume the subscription" };
	}

	await subscriptionQueries.update(db, sub.id, {
		status: "active",
		canceled_at: null,
		cancel_at_period_end: false,
	});

	await licenseHistoryQueries.create(db, {
		public_id: createId("licenseHistory"),
		license_id: sub.license_id,
		change_type: "status_changed",
		old_value: { subscription_status: "canceled" },
		new_value: { subscription_status: "active", resumed: true },
		reason: `${actor}_resumed`,
		...(actor === "user" ? { changed_by_user_id: user.id, changed_by_system: false } : { changed_by_system: true }),
		notes: null,
	});

	const license = await licenseQueries.findByInternalId_(db, sub.license_id);
	const resumedAt = new Date().toISOString();

	try {
		await fireWebhookEvent(db, app.id, "subscription.resumed", {
			subscriptionId: sub.public_id,
			licenseId: license?.public_id ?? null,
			userId: user.public_id,
			status: "active",
			resumedAt,
			source: actor === "user" ? "user_action" : "app_action",
		});
	} catch (webhookEventError) {
		log.error(
			{ err: serializeError(webhookEventError as Error), subId: sub.public_id },
			"Failed to emit subscription.resumed outbound event",
		);
	}

	log.info({ subId: sub.public_id, userId: user.public_id, actor }, "Subscription resumed");
	await forgetUserAppCache(user.public_id, app.public_id);

	return { ok: true, body: { subscriptionId: sub.public_id, status: "active", resumedAt } };
}

/** The public shape of a subscription, as the user and app routes return it. */
export async function describeSubscription(db: Database, sub: Subscription) {
	const license = await licenseQueries.findByInternalId_(db, sub.license_id);
	const plan = license ? await planQueries.findByInternalId_(db, license.plan_id) : null;
	const price = await priceQueries.findByInternalId_(db, sub.price_id);
	return {
		subscriptionId: sub.public_id,
		licenseId: license?.public_id ?? null,
		status: sub.status,
		plan: plan ? { planId: plan.public_id, name: plan.name, slug: plan.slug } : null,
		price: price
			? {
					priceId: price.public_id,
					billingType: price.billing_type,
					interval: price.interval,
					amountCents: price.amount_cents,
					metadata: price.metadata ?? {},
				}
			: null,
		billingPeriodEnd: sub.billing_period_end ? new Date(sub.billing_period_end).toISOString() : null,
		nextBillingDate: sub.next_billing_date ? new Date(sub.next_billing_date).toISOString() : null,
		cancelAtPeriodEnd: sub.cancel_at_period_end,
		canceledAt: sub.canceled_at ? new Date(sub.canceled_at).toISOString() : null,
		trialEnd: sub.trial_end ? new Date(sub.trial_end).toISOString() : null,
	};
}
