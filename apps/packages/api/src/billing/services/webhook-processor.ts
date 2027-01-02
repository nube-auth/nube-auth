/**
 * Webhook Event Processor
 *
 * Processes all webhook events and updates license states accordingly
 */

import { serializeError } from "@nube-auth/shared";
import {
	and,
	eq,
	getDb,
	licenseQueries,
	payment_transactions,
	priceQueries,
	purchaseQueries,
	purchases,
	subscriptions,
} from "../../db/index.ts";
import { emailCustomer, paymentFailed, refundApproved, subscriptionCancelled } from "../../emails.ts";
import { createLogger } from "../../platform/logger.ts";
import { fireWebhookEvent } from "../../platform/outbound-webhooks.ts";
import type { PaymentDetails } from "../adapters/types.ts";
import { licenseManager } from "./license-manager.ts";
import { createPurchaseRecords } from "./purchases.ts";

const log = createLogger("webhook-processor");

/** How long a customer keeps access after a renewal first fails. */
const PAYMENT_GRACE_MS = 7 * 24 * 60 * 60_000;

interface ProcessWebhookParams {
	paymentDetails: PaymentDetails;
	providerConfigId: number;
	provider: string;
	eventType: string;
}

/**
 * Process webhook events and update license states
 */
export async function processWebhookEvent(params: ProcessWebhookParams): Promise<void> {
	const { paymentDetails, providerConfigId, provider, eventType } = params;

	try {
		log.info(
			{
				eventType,
				provider,
				status: paymentDetails.status,
				transactionId: paymentDetails.transactionId,
			},
			"Processing webhook event",
		);

		// Handle different event types
		switch (paymentDetails.status) {
			case "succeeded":
				await handleSuccessfulPayment(paymentDetails, providerConfigId, provider);
				break;

			case "canceled":
				await handleSubscriptionCancellation(paymentDetails, providerConfigId, provider);
				break;

			case "failed":
				await handleFailedPayment(paymentDetails, providerConfigId, provider);
				break;

			case "refunded":
				await handleRefund(paymentDetails, providerConfigId, provider);
				break;

			case "pending":
				log.info({ transactionId: paymentDetails.transactionId }, "Payment pending, no action taken");
				break;

			default:
				log.warn({ status: paymentDetails.status }, "Unknown payment status");
		}
	} catch (error) {
		log.error(
			{
				err: serializeError(error as Error),
				eventType,
				transactionId: paymentDetails.transactionId,
			},
			"Failed to process webhook event",
		);
		throw error;
	}
}

/**
 * Handle successful payment (initial purchase or renewal)
 */
async function handleSuccessfulPayment(
	paymentDetails: PaymentDetails,
	providerConfigId: number,
	provider: string,
): Promise<void> {
	const db = getDb();

	try {
		// Create all purchase records (this handles both new licenses and renewals)
		await createPurchaseRecords(db, {
			paymentDetails,
			providerConfigId,
			provider,
		});

		log.info(
			{
				transactionId: paymentDetails.transactionId,
				customerEmail: paymentDetails.customerEmail,
			},
			"Successful payment processed",
		);
	} catch (error) {
		log.error(
			{
				err: serializeError(error as Error),
				transactionId: paymentDetails.transactionId,
			},
			"Failed to handle successful payment",
		);
		throw error;
	}
}

/**
 * Handle subscription cancellation
 */
async function handleSubscriptionCancellation(
	paymentDetails: PaymentDetails,
	providerConfigId: number,
	provider: string,
): Promise<void> {
	const db = getDb();

	try {
		const subscription = await findSubscription(paymentDetails.subscriptionId, providerConfigId);
		if (!subscription) {
			log.warn({ subscriptionId: paymentDetails.subscriptionId, provider }, "Canceled subscription is not known");
			return;
		}
		// We ended it ourselves, and its license has moved on since (to the free plan, say).
		if (subscription.ended_at) return;

		const now = new Date();
		const paidUntil =
			subscription.billing_period_end && subscription.billing_period_end > now
				? subscription.billing_period_end
				: null;
		await db
			.update(subscriptions)
			.set({
				status: "canceled",
				canceled_at: subscription.canceled_at ?? now,
				ended_at: now,
				cancel_at_period_end: false,
				updated_at: now,
			})
			.where(eq(subscriptions.id, subscription.id));

		const license = await licenseQueries.findByInternalId_(db, subscription.license_id);
		if (!license) return;
		if (paidUntil && license.status === "active") {
			// Access that is already paid for is not cut short: the license runs out on that date.
			await licenseManager.transitionLicenseState({
				licenseId: license.id,
				newStatus: "active",
				changeType: "canceled",
				validUntil: paidUntil,
				reason: "Subscription canceled, paid time left",
			});
		} else {
			await licenseManager.endPaidAccess(license.id, { reason: "subscription_ended" });
		}

		log.info({ licenseId: license.public_id, subscriptionId: subscription.public_id }, "Subscription ended");

		// When it was canceled here first, the customer has been told already.
		if (!subscription.canceled_at) {
			const price = await priceQueries.findByInternalId_(db, subscription.price_id);
			await emailCustomer(db, { userId: license.user_id, appId: license.app_id, planId: price?.plan_id }, (to) =>
				subscriptionCancelled(to, paidUntil),
			);
		}

		try {
			await fireWebhookEvent(db, license.app_id, "subscription.canceled", {
				subscriptionId: paymentDetails.subscriptionId || null,
				licenseId: license.public_id,
				userId: await userPublicIdOf(license.user_id),
				accessUntil: (paidUntil ?? now).toISOString(),
				status: "canceled",
				provider,
				canceledAt: now.toISOString(),
				reason: "provider_webhook",
			});
		} catch (webhookEventError) {
			log.error(
				{ err: serializeError(webhookEventError as Error), subscriptionId: paymentDetails.subscriptionId },
				"Failed to emit subscription.canceled outbound event",
			);
		}
	} catch (error) {
		log.error(
			{
				err: serializeError(error as Error),
				subscriptionId: paymentDetails.subscriptionId,
			},
			"Failed to handle subscription cancellation",
		);
		throw error;
	}
}

/**
 * Mark a pending purchase record as failed.
 * Tries metadata.purchaseId first (set at checkout), then falls back to
 * provider_session_id = transactionId for older events without purchaseId.
 */
async function markPurchaseFailed(
	db: ReturnType<typeof getDb>,
	paymentDetails: PaymentDetails,
	providerConfigId: number,
): Promise<void> {
	try {
		const purchaseIdFromMeta = paymentDetails.metadata?.["purchaseId"] as string | undefined;
		const existing = purchaseIdFromMeta
			? await purchaseQueries.findByPublicId(db, purchaseIdFromMeta)
			: await purchaseQueries.findByProviderSessionId(db, paymentDetails.transactionId);

		if (existing?.status === "pending" && existing.provider_config_id === providerConfigId) {
			await db
				.update(purchases)
				.set({ status: "failed", updated_at: new Date() })
				.where(eq(purchases.id, existing.id));
			log.info({ purchaseId: existing.public_id }, "Purchase marked as failed");
		}
	} catch (error) {
		// Non-fatal: log and continue so the license suspension still runs
		log.error({ err: serializeError(error as Error) }, "Failed to mark purchase as failed");
	}
}

/**
 * Handle failed payment
 */
async function handleFailedPayment(
	paymentDetails: PaymentDetails,
	providerConfigId: number,
	provider: string,
): Promise<void> {
	const db = getDb();

	try {
		// Mark the pending purchase record as failed so the audit trail is complete
		await markPurchaseFailed(db, paymentDetails, providerConfigId);

		// Only a renewal can put a license at risk. A first payment that fails has given nothing yet, and
		// must not touch a plan the customer already has.
		const subscription = await findSubscription(paymentDetails.subscriptionId, providerConfigId);
		if (!subscription || !["active", "trialing", "past_due"].includes(subscription.status)) {
			log.info({ subscriptionId: paymentDetails.subscriptionId, provider }, "Failed payment of no subscription");
			return;
		}
		const license = await licenseQueries.findByInternalId_(db, subscription.license_id);
		if (!license) return;

		// The provider keeps trying for a while. Access goes on for the grace period, counted from the
		// first failure; then the license runs out by itself. A trial that never paid gets none.
		let gracePeriodEnd = subscription.grace_period_end ?? license.valid_until ?? new Date();
		if (subscription.status !== "past_due") {
			const now = new Date();
			if (subscription.status === "active") gracePeriodEnd = new Date(now.getTime() + PAYMENT_GRACE_MS);
			await db
				.update(subscriptions)
				.set({ status: "past_due", grace_period_end: gracePeriodEnd, updated_at: now })
				.where(eq(subscriptions.id, subscription.id));
			const runsOut = license.valid_until !== null && license.valid_until < gracePeriodEnd;
			if (runsOut && (license.status === "active" || license.status === "expired")) {
				await licenseManager.transitionLicenseState({
					licenseId: license.id,
					newStatus: "active",
					changeType: "payment_failed",
					validUntil: gracePeriodEnd,
					reason: "Payment failed, in the grace period",
				});
			}
			// Only for the first failure: the provider tries several times.
			const price = await priceQueries.findByInternalId_(db, subscription.price_id);
			await emailCustomer(db, { userId: license.user_id, appId: license.app_id, planId: price?.plan_id }, (to) =>
				paymentFailed(to, {
					amount: paymentDetails.amount || subscription.amount_cents,
					currency: paymentDetails.currency || subscription.currency,
					accessUntil: gracePeriodEnd,
				}),
			);
		}

		log.info(
			{ licenseId: license.public_id, subscriptionId: subscription.public_id, gracePeriodEnd },
			"Payment of a subscription failed",
		);

		try {
			await fireWebhookEvent(db, license.app_id, "subscription.payment_failed", {
				subscriptionId: paymentDetails.subscriptionId,
				licenseId: license.public_id,
				status: "past_due",
				provider,
				failedAt: new Date().toISOString(),
				gracePeriodEnd: gracePeriodEnd.toISOString(),
				amountCents: paymentDetails.amount,
				currency: paymentDetails.currency,
			});
		} catch (webhookEventError) {
			log.error(
				{ err: serializeError(webhookEventError as Error), subscriptionId: paymentDetails.subscriptionId },
				"Failed to emit subscription.payment_failed outbound event",
			);
		}
	} catch (error) {
		log.error(
			{
				err: serializeError(error as Error),
				subscriptionId: paymentDetails.subscriptionId,
			},
			"Failed to handle failed payment",
		);
		throw error;
	}
}

/**
 * Handle refund
 */
async function handleRefund(paymentDetails: PaymentDetails, providerConfigId: number, provider: string): Promise<void> {
	const db = getDb();

	try {
		// A refund this service asked for may have been waiting for the provider to settle it.
		const refundId = paymentDetails.metadata?.["refundId"];
		if (refundId) {
			await db
				.update(payment_transactions)
				.set({ status: "success", resolved_at: new Date() })
				.where(
					and(
						eq(payment_transactions.provider_config_id, providerConfigId),
						eq(payment_transactions.provider_transaction_id, refundId),
						eq(payment_transactions.type, "refund"),
						eq(payment_transactions.status, "pending"),
					),
				);
		}

		// Giving back part of a payment is a goodwill gesture, not the end of the license.
		if (paymentDetails.partialRefund) {
			log.info({ transactionId: paymentDetails.transactionId }, "Partial refund, license left as it is");
			return;
		}

		const license = await findLicenseByTransactionId(paymentDetails.transactionId, providerConfigId);

		if (!license) {
			log.warn(
				{
					transactionId: paymentDetails.transactionId,
					customerEmail: paymentDetails.customerEmail,
					provider,
				},
				"License not found for refund",
			);
			return;
		}

		// Refund the license
		await licenseManager.refundLicense(license.id, "Payment refunded", {
			transactionId: paymentDetails.transactionId,
			provider,
			refundedAt: new Date().toISOString(),
			refundAmount: paymentDetails.amount,
		});

		log.info(
			{
				licenseId: license.public_id,
				transactionId: paymentDetails.transactionId,
				refundAmount: paymentDetails.amount,
			},
			"License refunded",
		);

		try {
			await fireWebhookEvent(db, license.app_id, "license.refunded", {
				licenseId: license.public_id,
				userId: await userPublicIdOf(license.user_id),
				status: "refunded",
				provider,
				refundedAt: new Date().toISOString(),
				amountCents: paymentDetails.amount,
				currency: paymentDetails.currency,
				transactionId: paymentDetails.transactionId,
				refundId: paymentDetails.metadata?.["refundId"] ?? null,
				subscriptionId: paymentDetails.subscriptionId || null,
				validUntil: license.valid_until ? new Date(license.valid_until).toISOString() : null,
			});
		} catch (webhookEventError) {
			log.error(
				{ err: serializeError(webhookEventError as Error), licenseId: license.public_id },
				"Failed to emit license.refunded outbound event",
			);
		}

		if (paymentDetails.subscriptionId) {
			try {
				await fireWebhookEvent(db, license.app_id, "subscription.refunded", {
					subscriptionId: paymentDetails.subscriptionId,
					licenseId: license.public_id,
					status: "refunded",
					provider,
					refundedAt: new Date().toISOString(),
					amountCents: paymentDetails.amount,
					currency: paymentDetails.currency,
					transactionId: paymentDetails.transactionId,
				});
			} catch (webhookEventError) {
				log.error(
					{ err: serializeError(webhookEventError as Error), subscriptionId: paymentDetails.subscriptionId },
					"Failed to emit subscription.refunded outbound event",
				);
			}
		}

		await emailCustomer(
			db,
			{
				userId: license.user_id,
				appId: license.app_id,
				planId: license.plan_id,
				key: `refund-email:${providerConfigId}:${paymentDetails.transactionId}`,
			},
			(to) => refundApproved(to, { amount: paymentDetails.amount, currency: paymentDetails.currency }),
		);
	} catch (error) {
		log.error(
			{
				err: serializeError(error as Error),
				transactionId: paymentDetails.transactionId,
			},
			"Failed to handle refund",
		);
		throw error;
	}
}

/** The subscription this payment account knows by this ID. */
async function findSubscription(subscriptionId: string | undefined, providerConfigId: number) {
	if (!subscriptionId) return undefined;
	return getDb().query.subscriptions.findFirst({
		where: and(
			eq(subscriptions.provider_config_id, providerConfigId),
			eq(subscriptions.provider_subscription_id, subscriptionId),
		),
	});
}

/**
 * Find license by transaction ID
 */
async function findLicenseByTransactionId(transactionId: string, providerConfigId: number) {
	if (!transactionId) return null;

	const db = getDb();

	try {
		// Find payment transaction
		const paymentTransaction = await db.query.payment_transactions.findFirst({
			where: (payment_transactions, { and, eq }) =>
				and(
					eq(payment_transactions.provider_config_id, providerConfigId),
					eq(payment_transactions.provider_transaction_id, transactionId),
				),
			columns: { license_id: true },
		});

		if (!paymentTransaction?.license_id) {
			return null;
		}

		// Get license
		const license = await db.query.licenses.findFirst({
			where: (licenses, { eq }) => eq(licenses.id, paymentTransaction.license_id),
		});

		return license || null;
	} catch (error) {
		log.error(
			{
				err: serializeError(error as Error),
				transactionId,
			},
			"Failed to find license by transaction ID",
		);
		return null;
	}
}

/** A user's public ID, for outbound events. */
async function userPublicIdOf(userId: number): Promise<string | null> {
	const user = await getDb().query.users.findFirst({
		where: (users, { eq }) => eq(users.id, userId),
		columns: { public_id: true },
	});
	return user?.public_id ?? null;
}
