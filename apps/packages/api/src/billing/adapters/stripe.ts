/**
 * Stripe Payment Provider Adapter
 *
 * Implements PaymentProviderAdapter for Stripe.
 * Handles checkout session creation, webhook processing, and subscription management.
 */

import { serializeError } from "@nube-auth/shared";
import Stripe from "stripe";
import { createLogger } from "../../platform/logger.ts";
import type {
	CheckoutSession,
	CreateCheckoutParams,
	CreateRefundParams,
	PaymentDetails,
	PaymentProviderAdapter,
	RefundResult,
	StripeCredentials,
	SubscriptionDetails,
	WebhookEvent,
} from "./types.ts";

// Workers have no Node HTTP stack or synchronous HMAC: Stripe needs its fetch client and the async verifier.
const cryptoProvider = Stripe.createSubtleCryptoProvider();

type StripeRef = string | { id: string } | null | undefined;

const refId = (ref: StripeRef): string | undefined => (typeof ref === "string" ? ref : ref?.id);

/**
 * Webhook payloads follow the API version of the merchant's account, not the one this SDK asks for.
 * Accounts older than 2025-03-31 still name the payment and the subscription on the invoice itself.
 */
type InvoicePayload = Stripe.Invoice & { payment_intent?: StripeRef; subscription?: StripeRef };

const invoiceSubscriptionId = (invoice: InvoicePayload): string | undefined =>
	refId(invoice.subscription ?? invoice.parent?.subscription_details?.subscription);

const fromSeconds = (seconds: number) => new Date(seconds * 1000);

/** The end of the time an invoice pays for. */
function invoicePeriodEnd(invoice: InvoicePayload): Date | undefined {
	const ends = (invoice.lines?.data ?? []).map((line) => line.period.end);
	return ends.length > 0 ? fromSeconds(Math.max(...ends)) : undefined;
}

export class StripeAdapter implements PaymentProviderAdapter {
	private stripe: Stripe;
	private webhookSecret: string;
	private log = createLogger("StripeAdapter");

	constructor(credentials: StripeCredentials) {
		this.stripe = new Stripe(credentials.secretKey, {
			apiVersion: "2026-12-16.endive",
			typescript: true,
			httpClient: Stripe.createFetchHttpClient(),
		});
		this.webhookSecret = credentials.webhookSecret;
		this.log.debug("Stripe adapter initialized");
	}

	/**
	 * Create Stripe checkout session
	 */
	async createCheckout(params: CreateCheckoutParams): Promise<CheckoutSession> {
		try {
			const sessionParams: Stripe.Checkout.SessionCreateParams = {
				mode: params.mode || "subscription",
				line_items: [
					{
						price: params.productId, // Stripe Price ID
						quantity: 1,
					},
				],
				success_url: params.successUrl,
				cancel_url: params.cancelUrl,
				customer_email: params.customerEmail,
				allow_promotion_codes: true,
			};

			// Add metadata if provided
			if (params.metadata) {
				sessionParams.metadata = params.metadata;
			}

			// Apply discount — prefer the resolved provider coupon over the raw promo code string
			if (params.providerCoupon) {
				sessionParams.discounts =
					params.providerCoupon.objectType === "promotion_code"
						? [{ promotion_code: params.providerCoupon.id }]
						: [{ coupon: params.providerCoupon.id }];
				// When using a specific coupon/promotion_code, disable Stripe's own code box
				// to prevent double-discounting.
				sessionParams.allow_promotion_codes = false;
			} else if (params.promoCode) {
				// Legacy fallback: raw code passed directly (e.g. a Stripe Promotion Code ID)
				sessionParams.discounts = [{ promotion_code: params.promoCode }];
			}

			if (params.mode === "subscription") {
				// Renewal invoices carry the subscription's metadata, not the checkout's. They are not this
				// purchase, so they don't get its id.
				const { purchaseId: _, ...metadata } = params.metadata ?? {};
				sessionParams.subscription_data = {
					metadata,
					...(params.trialPeriodDays ? { trial_period_days: params.trialPeriodDays } : {}),
				};
			}

			const session = await this.stripe.checkout.sessions.create(sessionParams);

			this.log.info(
				{
					sessionId: session.id,
					customerId: params.customerId,
					mode: params.mode,
				},
				"Stripe checkout session created",
			);

			const result: CheckoutSession = {
				checkoutUrl: session.url || "",
				sessionId: session.id,
			};

			if (session.expires_at) {
				result.expiresAt = new Date(session.expires_at * 1000);
			}

			return result;
		} catch (error) {
			this.log.error(
				{
					err: serializeError(error as Error),
					customerId: params.customerId,
				},
				"Failed to create Stripe checkout session",
			);
			throw error;
		}
	}

	/**
	 * Verify Stripe webhook signature
	 */
	async verifyWebhook(signature: string, rawBody: string): Promise<WebhookEvent | null> {
		try {
			const event = await this.stripe.webhooks.constructEventAsync(
				rawBody,
				signature,
				this.webhookSecret,
				undefined,
				cryptoProvider,
			);

			this.log.debug({ eventType: event.type, eventId: event.id }, "Webhook verified");

			return {
				id: event.id,
				type: event.type,
				data: event.data.object,
			};
		} catch (error) {
			this.log.error({ err: serializeError(error as Error) }, "Webhook signature verification failed");
			return null;
		}
	}

	/**
	 * The payment intent of an invoice. Refunds arrive under it, so transactions are recorded under it too.
	 */
	private async invoicePaymentId(invoice: Pick<InvoicePayload, "id" | "payment_intent">): Promise<string> {
		const named = refId(invoice.payment_intent);
		if (named) return named;

		try {
			const { payments } = await this.stripe.invoices.retrieve(invoice.id, { expand: ["payments"] });
			const payment = payments?.data.find((p) => p.is_default) ?? payments?.data[0];
			return refId(payment?.payment.payment_intent) ?? invoice.id;
		} catch (error) {
			// Losing the renewal would be worse than recording it under the invoice.
			this.log.warn(
				{ err: serializeError(error as Error), invoiceId: invoice.id },
				"Could not look up the payment of an invoice",
			);
			return invoice.id;
		}
	}

	/**
	 * Extract payment details from webhook event. Null means the event is not about a payment; if
	 * Stripe cannot be asked for the details, this throws, so the event is tried again.
	 */
	async extractPaymentDetails(event: WebhookEvent): Promise<PaymentDetails | null> {
		try {
			// A bank payment settles days after the checkout, with an event of its own.
			if (
				event.type === "checkout.session.completed" ||
				event.type === "checkout.session.async_payment_succeeded" ||
				event.type === "checkout.session.async_payment_failed"
			) {
				const session = event.data as Stripe.Checkout.Session;

				// Retrieve full session with line items
				const fullSession = await this.stripe.checkout.sessions.retrieve(session.id, {
					expand: ["line_items", "subscription"],
				});

				// A subscription checkout has no payment intent of its own: its first invoice does.
				const invoiceId = refId(fullSession.invoice);
				const paymentIntentId =
					refId(fullSession.payment_intent) ??
					(invoiceId ? await this.invoicePaymentId({ id: invoiceId }) : fullSession.id);

				const result: PaymentDetails = {
					transactionId: paymentIntentId,
					amount: fullSession.amount_total || 0, // Minor units (cents/paise/etc.) — do NOT divide
					currency: fullSession.currency || "usd",
					// "no_payment_required" is a free trial, or a coupon that covers everything.
					status:
						event.type === "checkout.session.async_payment_failed"
							? "failed"
							: fullSession.payment_status === "unpaid"
								? "pending"
								: "succeeded",
					customerId: fullSession.customer as string,
					customerEmail: fullSession.customer_email || "",
				};

				if (fullSession.metadata) {
					result.metadata = fullSession.metadata as Record<string, string>;
				}

				// Expanded above, so this is the whole subscription rather than its ID.
				const subscriptionId = refId(fullSession.subscription);
				if (subscriptionId) result.subscriptionId = subscriptionId;
				if (fullSession.subscription && typeof fullSession.subscription === "object") {
					const { status, trial_end, items } = fullSession.subscription;
					const periodEnd = items?.data[0]?.current_period_end;
					if (periodEnd) result.periodEnd = fromSeconds(periodEnd);
					if (status === "trialing" && trial_end) result.trialEnd = fromSeconds(trial_end);
				}

				this.log.info(
					{
						transactionId: result.transactionId,
						amount: result.amount,
						customerId: result.customerId,
					},
					"Payment details extracted from checkout session",
				);

				return result;
			}

			// Handle invoice.payment_succeeded (for subscription renewals)
			if (event.type === "invoice.payment_succeeded") {
				const invoice = event.data as InvoicePayload;
				// The first invoice of a subscription is recorded by checkout.session.completed.
				if (invoice.billing_reason === "subscription_create") return null;

				const invoicePaymentIntentId = await this.invoicePaymentId(invoice);

				const result: PaymentDetails = {
					transactionId: invoicePaymentIntentId,
					amount: invoice.amount_paid || 0, // Minor units — do NOT divide
					currency: invoice.currency,
					status: invoice.status === "paid" ? "succeeded" : invoice.status === "open" ? "pending" : "failed",
					customerId: invoice.customer as string,
					customerEmail: invoice.customer_email || "",
				};

				result.metadata = {
					...invoice.parent?.subscription_details?.metadata,
					...(invoice.metadata as Record<string, string> | null),
				};
				const periodEnd = invoicePeriodEnd(invoice);
				if (periodEnd) result.periodEnd = periodEnd;

				const subscriptionId = invoiceSubscriptionId(invoice);
				if (subscriptionId) result.subscriptionId = subscriptionId;

				this.log.info(
					{
						transactionId: result.transactionId,
						subscriptionId: result.subscriptionId,
					},
					"Payment details extracted from invoice",
				);

				return result;
			}

			// Handle customer.subscription.deleted (subscription canceled)
			if (event.type === "customer.subscription.deleted") {
				const subscription = event.data as Stripe.Subscription;

				const result: PaymentDetails = {
					transactionId: subscription.id, // Use subscription ID as transaction reference
					amount: 0,
					currency: subscription.items.data[0]?.price?.currency ?? "usd",
					status: "canceled",
					customerId: subscription.customer as string,
					customerEmail: "", // Email not available in subscription event
					subscriptionId: subscription.id,
				};

				if (subscription.metadata) {
					result.metadata = subscription.metadata as Record<string, string>;
				}

				this.log.info(
					{
						subscriptionId: subscription.id,
						customerId: subscription.customer,
					},
					"Subscription cancellation detected",
				);

				return result;
			}

			// Handle invoice.payment_failed (failed payment)
			if (event.type === "invoice.payment_failed") {
				const invoice = event.data as InvoicePayload;

				const failedInvoicePaymentIntentId = await this.invoicePaymentId(invoice);

				const result: PaymentDetails = {
					transactionId: failedInvoicePaymentIntentId,
					amount: invoice.amount_due || 0, // Minor units — do NOT divide
					currency: invoice.currency,
					status: "failed",
					customerId: invoice.customer as string,
					customerEmail: invoice.customer_email || "",
				};

				if (invoice.metadata) {
					result.metadata = invoice.metadata as Record<string, string>;
				}

				const subscriptionId = invoiceSubscriptionId(invoice);
				if (subscriptionId) result.subscriptionId = subscriptionId;

				this.log.warn(
					{
						transactionId: result.transactionId,
						subscriptionId: result.subscriptionId,
						amount: result.amount,
					},
					"Payment failure detected",
				);

				return result;
			}

			// Handle charge.refunded (refund issued)
			if (event.type === "charge.refunded") {
				const charge = event.data as Stripe.Charge;

				// Purchases are recorded under the payment intent, so report the refund under it too.
				const refundedPaymentIntentId =
					typeof charge.payment_intent === "string"
						? charge.payment_intent
						: ((charge.payment_intent as { id?: string } | null)?.id ?? charge.id);

				const result: PaymentDetails = {
					transactionId: refundedPaymentIntentId,
					amount: charge.amount_refunded || 0, // Minor units — do NOT divide
					currency: charge.currency,
					status: "refunded",
					partialRefund: !charge.refunded,
					customerId: charge.customer as string,
					customerEmail: charge.billing_details?.email || "",
				};

				result.metadata = { ...((charge.metadata as Record<string, string>) ?? {}), chargeId: charge.id };

				this.log.info(
					{
						chargeId: charge.id,
						amountRefunded: result.amount,
						customerId: result.customerId,
					},
					"Refund detected",
				);

				return result;
			}

			// Handle customer.subscription.updated (subscription modified)
			if (event.type === "customer.subscription.updated") {
				const subscription = event.data as Stripe.Subscription;

				const result: PaymentDetails = {
					transactionId: subscription.id,
					amount: 0,
					currency: subscription.items.data[0]?.price?.currency ?? "usd",
					status: "pending",
					customerId: subscription.customer as string,
					customerEmail: "",
					subscriptionId: subscription.id,
				};

				if (subscription.metadata) {
					result.metadata = subscription.metadata as Record<string, string>;
				}

				this.log.info(
					{
						subscriptionId: subscription.id,
						status: subscription.status,
					},
					"Subscription update detected",
				);

				return result;
			}

			this.log.debug({ eventType: event.type }, "Event type not handled");
			return null;
		} catch (error) {
			this.log.error(
				{
					err: serializeError(error as Error),
					eventType: event.type,
				},
				"Failed to extract payment details",
			);
			throw error;
		}
	}

	/**
	 * Cancel Stripe subscription
	 */
	async cancelSubscription(subscriptionId: string, immediate = false): Promise<void> {
		try {
			if (immediate) {
				await this.stripe.subscriptions.cancel(subscriptionId);
				this.log.info({ subscriptionId }, "Subscription canceled immediately");
			} else {
				await this.stripe.subscriptions.update(subscriptionId, {
					cancel_at_period_end: true,
				});
				this.log.info({ subscriptionId }, "Subscription set to cancel at period end");
			}
		} catch (error) {
			// It ended at Stripe already, so there is nothing left to charge for.
			if (immediate && error instanceof Stripe.errors.StripeError && error.statusCode === 404) return;
			this.log.error(
				{
					err: serializeError(error as Error),
					subscriptionId,
					immediate,
				},
				"Failed to cancel subscription",
			);
			throw error;
		}
	}

	/**
	 * Undo a cancel-at-period-end on a Stripe subscription
	 */
	async resumeSubscription(subscriptionId: string): Promise<void> {
		try {
			await this.stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: false });
			this.log.info({ subscriptionId }, "Subscription resumed");
		} catch (error) {
			this.log.error({ err: serializeError(error as Error), subscriptionId }, "Failed to resume subscription");
			throw error;
		}
	}

	/**
	 * Get Stripe subscription details
	 */
	async getSubscription(subscriptionId: string): Promise<SubscriptionDetails | null> {
		try {
			const subscription = await this.stripe.subscriptions.retrieve(subscriptionId);
			const [item] = subscription.items.data; // Checkout only ever sells one price per subscription
			if (!item) throw new Error("Stripe subscription has no items");

			return {
				subscriptionId: subscription.id,
				status: this.mapStripeStatus(subscription.status),
				currentPeriodStart: new Date(item.current_period_start * 1000),
				currentPeriodEnd: new Date(item.current_period_end * 1000),
				cancelAtPeriodEnd: subscription.cancel_at_period_end,
			};
		} catch (error) {
			this.log.error(
				{
					err: serializeError(error as Error),
					subscriptionId,
				},
				"Failed to get subscription",
			);
			return null;
		}
	}

	/**
	 * Map Stripe subscription status to our standard status
	 */
	private mapStripeStatus(status: Stripe.Subscription.Status): SubscriptionDetails["status"] {
		switch (status) {
			case "active":
				return "active";
			case "canceled":
				return "canceled";
			case "past_due":
				return "past_due";
			case "trialing":
				return "trialing";
			default:
				return "canceled";
		}
	}

	/**
	 * Create a product in Stripe
	 */
	async createProduct(
		params: import("./types.ts").CreateProductParams,
	): Promise<import("./types.ts").CreateProductResult> {
		try {
			const product = await this.stripe.products.create({
				name: params.name,
				...(params.description && { description: params.description }),
				...(params.metadata && { metadata: params.metadata }),
			});

			this.log.info({ productId: product.id, name: params.name }, "Stripe product created");

			return {
				productId: product.id,
				name: product.name,
			};
		} catch (error) {
			this.log.error(
				{ err: serializeError(error as Error), name: params.name },
				"Failed to create Stripe product",
			);
			throw error;
		}
	}

	/**
	 * Create a price for a product in Stripe
	 */
	async createPrice(params: import("./types.ts").CreatePriceParams): Promise<import("./types.ts").CreatePriceResult> {
		try {
			const priceParams: Stripe.PriceCreateParams = {
				product: params.productId,
				unit_amount: params.amountCents,
				currency: params.currency,
				// nickname appears as a label in the Stripe dashboard alongside the price
				...(params.label && { nickname: params.label }),
				...(params.metadata && { metadata: params.metadata }),
			};

			// Set recurring or one-time based on interval
			if (params.interval === "one_time") {
				// One-time payment (no recurring)
				priceParams.currency = params.currency;
			} else {
				// Recurring subscription
				priceParams.recurring = {
					interval: params.interval === "month" ? "month" : "year",
				};
			}

			const price = await this.stripe.prices.create(priceParams);

			this.log.info(
				{
					priceId: price.id,
					productId: params.productId,
					amount: params.amountCents,
					interval: params.interval,
				},
				"Stripe price created",
			);

			return {
				priceId: price.id,
				productId: params.productId,
				amountCents: params.amountCents,
				currency: params.currency,
				interval: params.interval,
			};
		} catch (error) {
			this.log.error(
				{
					err: serializeError(error as Error),
					productId: params.productId,
					amount: params.amountCents,
				},
				"Failed to create Stripe price",
			);
			throw error;
		}
	}

	/**
	 * Create a Stripe Coupon for a Nube promotion.
	 * Returns the coupon ID which is stored in promotion_provider_refs and passed
	 * directly to checkout as discounts:[{coupon:id}] — no Stripe PromotionCode object
	 * is created because Nube manages its own code strings.
	 */
	async createCoupon(
		params: import("./types.ts").CreateCouponParams,
	): Promise<import("./types.ts").CreateCouponResult> {
		try {
			const coupon = await this.stripe.coupons.create({
				name: params.name,
				...(params.discountType === "percent"
					? { percent_off: params.discountValue }
					: { amount_off: params.discountValue, currency: params.currency ?? "usd" }),
				duration: "once",
				...(params.maxRedemptions && { max_redemptions: params.maxRedemptions }),
				...(params.expiresAt && { redeem_by: Math.floor(params.expiresAt.getTime() / 1000) }),
				...(params.metadata && { metadata: params.metadata }),
				// Restrict to specific Stripe product IDs if provided (applies_to takes product IDs, not price IDs)
				...(params.restrictedToProductIds?.length && {
					applies_to: { products: params.restrictedToProductIds },
				}),
			});

			this.log.info({ couponId: coupon.id, name: params.name }, "Stripe coupon created");

			return { couponId: coupon.id, objectType: "coupon" };
		} catch (error) {
			this.log.error(
				{ err: serializeError(error as Error), name: params.name },
				"Failed to create Stripe coupon",
			);
			throw error;
		}
	}

	/**
	 * Delete a Stripe Coupon.
	 * Stripe does not support deactivation — deletion is the only option.
	 */
	async deleteCoupon(couponId: string): Promise<void> {
		try {
			await this.stripe.coupons.del(couponId);
			this.log.info({ couponId }, "Stripe coupon deleted");
		} catch (error) {
			this.log.error({ err: serializeError(error as Error), couponId }, "Failed to delete Stripe coupon");
			throw error;
		}
	}

	/** Subscription payments used to be recorded under their checkout session or invoice. */
	private async paymentIntentOf(paymentId: string): Promise<string> {
		if (paymentId.startsWith("in_")) return this.invoicePaymentId({ id: paymentId });
		if (!paymentId.startsWith("cs_")) return paymentId;
		const session = await this.stripe.checkout.sessions.retrieve(paymentId);
		const invoiceId = refId(session.invoice);
		return refId(session.payment_intent) ?? (invoiceId ? this.invoicePaymentId({ id: invoiceId }) : paymentId);
	}

	async createRefund(params: CreateRefundParams): Promise<RefundResult> {
		try {
			const refund = await this.stripe.refunds.create(
				{
					payment_intent: await this.paymentIntentOf(params.paymentId),
					...(params.amount ? { amount: params.amount } : {}),
					...(params.reason ? { reason: "requested_by_customer" as const } : {}),
				},
				params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined,
			);

			return {
				refundId: refund.id,
				status: refund.status === "succeeded" ? "succeeded" : refund.status === "failed" ? "failed" : "pending",
				amount: refund.amount,
				currency: refund.currency,
			};
		} catch (error) {
			this.log.error(
				{ err: serializeError(error as Error), paymentId: params.paymentId },
				"Failed to create Stripe refund",
			);
			throw error;
		}
	}
}
