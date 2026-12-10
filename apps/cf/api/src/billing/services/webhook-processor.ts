/**
 * Webhook Event Processor
 *
 * Processes all webhook events and updates license states accordingly
 */

import { serializeError } from "@nube-auth/shared";
import { eq, getDb, purchaseQueries, purchases, subscriptions } from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";
import { fireWebhookEvent } from "../../platform/outbound-webhooks.ts";
import type { PaymentDetails } from "../adapters/types.js";
import { licenseManager } from "./license-manager.js";
import { createPurchaseRecords } from "./purchases.js";

const log = createLogger("webhook-processor");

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
				await handleSubscriptionCancellation(paymentDetails, provider);
				break;

			case "failed":
				await handleFailedPayment(paymentDetails, provider);
				break;

			case "refunded":
				await handleRefund(paymentDetails, provider);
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
async function handleSubscriptionCancellation(paymentDetails: PaymentDetails, provider: string): Promise<void> {
	const db = getDb();

	try {
		// Find license by subscription ID
		const license = await findLicenseBySubscriptionId(paymentDetails.subscriptionId || "");

		if (!license) {
			log.warn(
				{
					subscriptionId: paymentDetails.subscriptionId,
					provider,
				},
				"License not found for subscription cancellation",
			);
			return;
		}

		// The provider says the subscription has ended: record it on the subscription too.
		if (paymentDetails.subscriptionId) {
			const now = new Date();
			await db
				.update(subscriptions)
				.set({ status: "canceled", canceled_at: now, ended_at: now, updated_at: now })
				.where(eq(subscriptions.provider_subscription_id, paymentDetails.subscriptionId));
		}

		// Cancel the license. Its valid_until is kept, so access already paid for is not cut short.
		await licenseManager.cancelLicense(license.id, "Subscription canceled by customer", {
			subscriptionId: paymentDetails.subscriptionId,
			provider,
			canceledAt: new Date().toISOString(),
		});

		log.info(
			{
				licenseId: license.public_id,
				subscriptionId: paymentDetails.subscriptionId,
			},
			"License canceled due to subscription cancellation",
		);

		try {
			await fireWebhookEvent(db, license.app_id, "subscription.canceled", {
				subscriptionId: paymentDetails.subscriptionId || null,
				licenseId: license.public_id,
				userId: await userPublicIdOf(license.user_id),
				accessUntil: license.valid_until ? new Date(license.valid_until).toISOString() : null,
				status: "canceled",
				provider,
				canceledAt: new Date().toISOString(),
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
async function markPurchaseFailed(db: ReturnType<typeof getDb>, paymentDetails: PaymentDetails): Promise<void> {
	try {
		const purchaseIdFromMeta = paymentDetails.metadata?.["purchaseId"] as string | undefined;
		const existing = purchaseIdFromMeta
			? await purchaseQueries.findByPublicId(db, purchaseIdFromMeta)
			: await purchaseQueries.findByProviderSessionId(db, paymentDetails.transactionId);

		if (existing && existing.status === "pending") {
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
async function handleFailedPayment(paymentDetails: PaymentDetails, provider: string): Promise<void> {
	const db = getDb();

	try {
		// Mark the pending purchase record as failed so the audit trail is complete
		await markPurchaseFailed(db, paymentDetails);

		// Find license by subscription ID or customer email
		let license = await findLicenseBySubscriptionId(paymentDetails.subscriptionId || "");

		if (!license && paymentDetails.customerEmail) {
			// Fallback: try to find by email
			const appId = paymentDetails.metadata?.["appId"] as string | undefined;
			if (appId) {
				const app = await db.query.apps.findFirst({
					where: (apps, { eq }) => eq(apps.public_id, appId),
					columns: { id: true, multiple_licenses: true },
				});

				// With multiple licenses an email can't say which one this payment was for.
				if (app && !app.multiple_licenses) {
					license = await licenseManager.findLicenseByEmailAndApp(paymentDetails.customerEmail, app.id);
				}
			}
		}

		if (!license) {
			log.warn(
				{
					subscriptionId: paymentDetails.subscriptionId,
					customerEmail: paymentDetails.customerEmail,
					provider,
				},
				"License not found for failed payment",
			);
			return;
		}

		// Suspend the license (not cancel - give them a grace period)
		const gracePeriodDays = 7; // 7-day grace period
		const gracePeriodEnd = new Date(Date.now() + gracePeriodDays * 24 * 60 * 60 * 1000);

		await licenseManager.suspendLicense(license.id, "Payment failed - grace period until cancellation", {
			subscriptionId: paymentDetails.subscriptionId,
			provider,
			failedAt: new Date().toISOString(),
			gracePeriodEnd: gracePeriodEnd.toISOString(),
			amount: paymentDetails.amount,
		});

		log.info(
			{
				licenseId: license.public_id,
				subscriptionId: paymentDetails.subscriptionId,
				gracePeriodEnd,
			},
			"License suspended due to failed payment",
		);

		if (paymentDetails.subscriptionId) {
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
		}

		// TODO: Send email notification to user about failed payment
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
async function handleRefund(paymentDetails: PaymentDetails, provider: string): Promise<void> {
	const db = getDb();

	try {
		// Find license by transaction ID or customer email
		let license = await findLicenseByTransactionId(paymentDetails.transactionId);

		if (!license && paymentDetails.customerEmail) {
			// Fallback: try to find by email
			const appId = paymentDetails.metadata?.["appId"];
			if (appId) {
				const app = await db.query.apps.findFirst({
					where: (apps, { eq }) => eq(apps.public_id, appId),
					columns: { id: true, multiple_licenses: true },
				});

				// With multiple licenses an email can't say which one this payment was for.
				if (app && !app.multiple_licenses) {
					license = await licenseManager.findLicenseByEmailAndApp(paymentDetails.customerEmail, app.id);
				}
			}
		}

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

		// TODO: Send email notification to user about refund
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

/**
 * Find license by subscription ID
 */
async function findLicenseBySubscriptionId(subscriptionId: string) {
	if (!subscriptionId) return null;

	const db = getDb();

	try {
		// The subscription records the license it pays for, so this finds the right one
		// even when the user holds several licenses in the app.
		const subscription = await db.query.subscriptions.findFirst({
			where: (subscriptions, { eq }) => eq(subscriptions.provider_subscription_id, subscriptionId),
			columns: { license_id: true },
		});

		if (!subscription) {
			return null;
		}

		const license = await db.query.licenses.findFirst({
			where: (licenses, { and, eq, isNull }) =>
				and(eq(licenses.id, subscription.license_id), isNull(licenses.deleted_at)),
		});

		return license || null;
	} catch (error) {
		log.error(
			{
				err: serializeError(error as Error),
				subscriptionId,
			},
			"Failed to find license by subscription ID",
		);
		return null;
	}
}

/**
 * Find license by transaction ID
 */
async function findLicenseByTransactionId(transactionId: string) {
	if (!transactionId) return null;

	const db = getDb();

	try {
		// Find payment transaction
		const paymentTransaction = await db.query.payment_transactions.findFirst({
			where: (payment_transactions, { eq }) => eq(payment_transactions.provider_transaction_id, transactionId),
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
