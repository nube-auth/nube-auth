/**
 * Checkout: a payment page at the provider, for one price.
 *
 * The price already says which plan, interval, provider and currency. Three callers share this: a
 * signed-in user, an app's backend for a guest, and a sign-in that continues to checkout.
 */

import { id, serializeError } from "@nube-auth/shared";
import { z } from "zod";
import { adapterForConfig, type PaymentProviderAdapter } from "../../billing/index.ts";
import {
	and,
	appQueries,
	asc,
	desc,
	eq,
	getDb,
	payment_provider_configs,
	plans,
	price_provider_refs,
	priceQueries,
	promotionCodeQueries,
	promotionPlanQueries,
	promotionProviderRefQueries,
	promotionQueries,
	purchases,
} from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";

const log = createLogger("checkout");

/** What any caller may choose. Who is paying is never among it. */
export const CheckoutSchema = z.object({
	appId: z.string(),
	priceId: z.string(),
	successUrl: z.string().url(),
	cancelUrl: z.string().url(),
	metadata: z.record(z.string(), z.string()).optional(),
	promoCode: z.string().optional(),
});

/** Whether a code can still be redeemed: the same limits validate-promo reports to the caller. */
async function promotionIsOpen(
	db: ReturnType<typeof getDb>,
	code: { promotion_id: number; is_active: boolean; max_uses: number | null; current_uses: number },
): Promise<boolean> {
	if (!code.is_active || (code.max_uses !== null && code.current_uses >= code.max_uses)) return false;
	const promotion = await promotionQueries.findByInternalId_(db, code.promotion_id);
	const now = new Date();
	return (
		promotion?.is_active === true &&
		now >= promotion.starts_at &&
		(!promotion.ends_at || now <= promotion.ends_at) &&
		(promotion.max_redemptions === null || promotion.current_redemptions < promotion.max_redemptions)
	);
}

interface Discount {
	promotionCodeId?: number;
	providerCoupon?: { id: string; objectType: "coupon" | "promotion_code" | "discount" };
}

/** The discount a code gives on this price. A code that does not apply is skipped, not an error. */
async function resolveDiscount(
	db: ReturnType<typeof getDb>,
	rawCode: string | undefined,
	price: { app_id: number; plan_id: number },
	providerConfigId: number,
): Promise<Discount> {
	if (!rawCode) return {};
	const code = await promotionCodeQueries.findByCode(db, rawCode.toUpperCase());
	if (!code || code.app_id !== price.app_id || !(await promotionIsOpen(db, code))) return {};

	const targets = await promotionPlanQueries.findByPromotionId(db, code.promotion_id);
	if (targets.length > 0 && !targets.some((target) => target.plan_id === price.plan_id)) {
		log.warn({ promoCode: rawCode, planId: price.plan_id }, "Promo code not eligible for this plan, skipping it");
		return {};
	}
	const ref = await promotionProviderRefQueries.findByPromotionAndProvider(db, code.promotion_id, providerConfigId);
	if (!ref) log.warn({ promoCode: rawCode }, "Promo code is not at this provider, so it gives no discount");
	return {
		promotionCodeId: code.id,
		...(ref
			? {
					providerCoupon: {
						id: ref.provider_coupon_id,
						objectType: ref.provider_object_type as "coupon" | "promotion_code" | "discount",
					},
				}
			: {}),
	};
}

type CheckoutResult =
	| { ok: false; status: 400 | 500; error: string; details?: string }
	| {
			ok: true;
			body: {
				success: true;
				checkoutUrl: string;
				sessionId: string;
				provider: string;
				planName: string;
				amountCents: number;
				interval: string;
			};
	  };

/** Creates the payment page and the pending purchase its webhook will complete. */
export async function startCheckout(params: {
	payer: { id: number; public_id: string; email: string };
	request: z.infer<typeof CheckoutSchema>;
}): Promise<CheckoutResult> {
	const { payer, request } = params;
	const db = getDb();

	const price = await priceQueries.findByPublicId(db, request.priceId);
	if (!price?.is_active) return { ok: false, status: 400, error: "Invalid price ID" };
	const plan = await db.query.plans.findFirst({
		where: eq(plans.id, price.plan_id),
		columns: { public_id: true, name: true, is_active: true, deleted_at: true },
	});
	if (!plan) return { ok: false, status: 500, error: "Plan not found" };
	if (!plan.is_active || plan.deleted_at) return { ok: false, status: 400, error: "Plan is unavailable" };

	const app = await appQueries.findByInternalId_(db, price.app_id);
	if (!app) return { ok: false, status: 500, error: "App not found" };
	if (app.public_id !== request.appId) {
		return { ok: false, status: 400, error: "Price does not belong to this app" };
	}

	// The price as one payment account knows it. A project may have several accounts, test and live
	// ones too, and each has its own ID for the price.
	const [target] = await db
		.select({ config: payment_provider_configs, externalPriceId: price_provider_refs.external_price_id })
		.from(price_provider_refs)
		.innerJoin(payment_provider_configs, eq(payment_provider_configs.id, price_provider_refs.provider_config_id))
		.where(
			and(
				eq(price_provider_refs.price_id, price.id),
				eq(price_provider_refs.is_active, true),
				eq(payment_provider_configs.project_id, app.project_id),
				eq(payment_provider_configs.is_active, true),
			),
		)
		// The project's default account, else a live one before a test one ("production" < "test").
		.orderBy(
			desc(payment_provider_configs.is_default),
			asc(payment_provider_configs.environment),
			asc(payment_provider_configs.id),
		)
		.limit(1);
	if (!target) {
		return {
			ok: false,
			status: 400,
			error: "Price not synced to a payment provider",
			details: "Sync the plan to a provider in the NubeAuth admin before accepting payments",
		};
	}
	const { config, externalPriceId } = target;

	let adapter: PaymentProviderAdapter;
	try {
		adapter = adapterForConfig(config);
	} catch (error) {
		log.error({ err: serializeError(error as Error), configId: config.public_id }, "Failed to decrypt credentials");
		return { ok: false, status: 500, error: "Provider configuration error" };
	}

	const discount = await resolveDiscount(db, request.promoCode, price, config.id);
	const interval = price.interval ?? "one_time";
	// Known before the payment page exists, so the webhook finds this purchase instead of adding one.
	const purchaseId = id.request();

	const session = await adapter.createCheckout({
		customerId: "",
		customerEmail: payer.email,
		productId: externalPriceId,
		successUrl: request.successUrl,
		cancelUrl: request.cancelUrl,
		metadata: {
			...request.metadata,
			appId: app.public_id,
			userId: payer.public_id,
			planId: plan.public_id,
			priceId: price.public_id,
			interval,
			purchaseId,
		},
		...(price.trial_enabled && price.trial_days ? { trialPeriodDays: price.trial_days } : {}),
		mode: price.billing_type === "recurring" ? "subscription" : "payment",
		...(discount.providerCoupon ? { providerCoupon: discount.providerCoupon } : {}),
		// Dodo shows and charges in the price's own currency.
		billingCurrency: price.currency,
	});

	try {
		await db.insert(purchases).values({
			public_id: purchaseId,
			app_id: app.id,
			subject_type: "user",
			subject_id: payer.id,
			price_id: price.id,
			provider_config_id: config.id,
			provider_session_id: session.sessionId,
			status: "pending",
			...(discount.promotionCodeId ? { promotion_code_id: discount.promotionCodeId } : {}),
		});
	} catch (error) {
		// Not fatal: the webhook creates the record when it finds none.
		log.error({ err: serializeError(error as Error), sessionId: session.sessionId }, "Pending purchase not saved");
	}

	log.info(
		{ appId: app.public_id, priceId: price.public_id, provider: config.provider, sessionId: session.sessionId },
		"Checkout session created",
	);
	return {
		ok: true,
		body: {
			success: true,
			checkoutUrl: session.checkoutUrl,
			sessionId: session.sessionId,
			provider: config.provider,
			planName: plan.name,
			amountCents: price.amount_cents,
			interval,
		},
	};
}
