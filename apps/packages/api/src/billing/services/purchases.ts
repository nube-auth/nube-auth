/**
 * Purchases Service
 *
 * Handles creation of purchase, transaction, subscription, and license records
 */

import { id, serializeError } from "@nube-auth/shared";
import {
	apps,
	license_history,
	licenses,
	payment_transactions,
	plans,
	prices,
	promotion_redemptions,
	purchases,
	subscriptions,
	users,
} from "#runtime/schema.ts";
import type { Database } from "../../db/index.ts";
import {
	and,
	eq,
	isUniqueViolation,
	priceQueries,
	promotionCodeQueries,
	promotionQueries,
	purchaseQueries,
	sql,
} from "../../db/index.ts";
import { emailCustomer, purchaseConfirmed, subscriptionStarted } from "../../emails.ts";
import { createLogger } from "../../platform/logger.ts";
import { fireWebhookEvent } from "../../platform/outbound-webhooks.ts";
import type { PaymentDetails } from "../adapters/types.ts";

const log = createLogger("purchases-service");

const DAY_MS = 24 * 60 * 60_000;
/** Providers charge for the next period a little after the last one ends. Nobody loses access meanwhile. */
const RENEWAL_SLACK_MS = DAY_MS;
const ONE_TIME_EXPIRY = new Date("2099-12-31T23:59:59.000Z");

/** When the period this payment covers ends. Null for a price that is paid once. */
function periodEndOf(
	price: { billing_type: string | null; interval: string | null; duration_days: number | null },
	said: Date | undefined,
	recorded: Date | null | undefined,
): Date | null {
	if (price.billing_type !== "recurring" || !price.interval) return null;
	let end = said;
	if (!end) {
		end = new Date();
		if (price.duration_days) end.setUTCDate(end.getUTCDate() + price.duration_days);
		else if (price.interval === "year") end.setUTCFullYear(end.getUTCFullYear() + 1);
		else end.setUTCMonth(end.getUTCMonth() + 1);
	}
	// Dodo reports a renewal twice, and an old event can arrive late. Neither takes paid time away.
	return recorded && recorded > end ? recorded : end;
}

interface CreatePurchaseParams {
	paymentDetails: PaymentDetails;
	providerConfigId: number;
	provider: string;
}

/**
 * What a renewal is for. Stripe's renewal invoices don't carry the checkout's metadata, but the
 * subscription they name was recorded when it started.
 */
async function metadataOfSubscription(
	db: Database,
	providerConfigId: number,
	subscriptionId: string | undefined,
): Promise<Record<string, string> | undefined> {
	if (!subscriptionId) return undefined;
	const [row] = await db
		.select({
			appId: apps.public_id,
			userId: users.public_id,
			planId: plans.public_id,
			priceId: prices.public_id,
			interval: subscriptions.billing_interval,
		})
		.from(subscriptions)
		.innerJoin(apps, eq(apps.id, subscriptions.app_id))
		.innerJoin(users, eq(users.id, subscriptions.user_id))
		.innerJoin(prices, eq(prices.id, subscriptions.price_id))
		.innerJoin(plans, eq(plans.id, prices.plan_id))
		.where(
			and(
				eq(subscriptions.provider_config_id, providerConfigId),
				eq(subscriptions.provider_subscription_id, subscriptionId),
			),
		)
		.limit(1);
	return row;
}

/**
 * Create all purchase-related records in database
 */
export async function createPurchaseRecords(db: Database, params: CreatePurchaseParams): Promise<void> {
	try {
		const { paymentDetails, providerConfigId, provider } = params;

		// Extract app, user, and plan IDs from metadata
		const metadata = paymentDetails.metadata?.["appId"]
			? paymentDetails.metadata
			: await metadataOfSubscription(db, providerConfigId, paymentDetails.subscriptionId);
		const appPublicId = metadata?.["appId"];
		const userPublicId = metadata?.["userId"];
		const planPublicId = metadata?.["planId"];
		const pricePublicId = metadata?.["priceId"];
		const interval = metadata?.["interval"]; // 'month' | 'year' | 'one_time'

		if (!appPublicId || !userPublicId || !planPublicId) {
			log.error({ metadata: paymentDetails.metadata }, "Missing required metadata (appId, userId, or planId)");
			throw new Error("Missing required metadata");
		}

		// Get app internal ID
		const app = await db.query.apps.findFirst({
			where: eq(apps.public_id, appPublicId),
			columns: { id: true, project_id: true, multiple_licenses: true },
		});
		const providerConfig = await db.query.payment_provider_configs.findFirst({
			where: (config, { eq: eqCol }) => eqCol(config.id, providerConfigId),
			columns: { project_id: true },
		});

		// The signature proves only which project's payment account sent this. The metadata is
		// whatever that account's owner wrote, so it may name only that project's own apps.
		if (!app || app.project_id !== providerConfig?.project_id) {
			log.error({ appPublicId, providerConfigId }, "App not found in the payment account's project");
			throw new Error("App not found");
		}

		// Get user internal ID
		const user = await db.query.users.findFirst({
			where: eq(users.public_id, userPublicId),
			columns: { id: true },
		});

		if (!user) {
			log.error({ userPublicId }, "User not found");
			throw new Error("User not found");
		}

		// Get plan internal ID
		const plan = await db.query.plans.findFirst({
			where: eq(plans.public_id, planPublicId),
			columns: { id: true, app_id: true },
		});

		if (!plan || plan.app_id !== app.id) {
			log.error({ planPublicId }, "Plan not found");
			throw new Error("Plan not found");
		}

		// Find the price record — prefer the priceId stored in metadata (set at checkout time)
		// since there can be multiple prices per plan+provider (monthly/yearly).
		// Fall back to plan+provider lookup for backwards-compat with older webhook events.
		let price:
			| {
					id: number;
					public_id: string;
					app_id: number;
					interval: string | null;
					amount_cents: number;
					currency: string;
					duration_days: number | null;
					billing_type: string | null;
					metadata: unknown;
			  }
			| undefined;
		if (pricePublicId) {
			price = (await priceQueries.findByPublicId(db, pricePublicId)) as typeof price;
		}
		if (!price) {
			price = await db.query.prices.findFirst({
				where: (p, { and, eq: eqCol }) =>
					and(eqCol(p.plan_id, plan.id), eqCol(p.external_provider, provider), eqCol(p.is_active, true)),
				columns: {
					id: true,
					public_id: true,
					app_id: true,
					interval: true,
					amount_cents: true,
					currency: true,
					duration_days: true,
					billing_type: true,
					metadata: true,
				},
			});
		}

		if (!price || price.app_id !== app.id) {
			throw new Error("Price not found for plan and provider");
		}

		// Dodo sends the gross charge and the tax in the payment currency. Compare the
		// pre-tax charge to the catalog price and preserve the gross amount for accounting.
		if (paymentDetails.status === "succeeded" && paymentDetails.amount > 0) {
			const taxAmount = provider === "dodo" ? (paymentDetails.taxAmount ?? 0) : 0;
			const amountBeforeTax = paymentDetails.amount - taxAmount;
			const currencyMatch = paymentDetails.currency.toLowerCase() === price.currency.toLowerCase();
			const amountRatio = amountBeforeTax / price.amount_cents;
			// Preserve the existing rounding and promotion tolerance.
			const amountWithinTolerance = amountRatio >= 0.01 && amountRatio <= 1.05;
			if (!currencyMatch) {
				log.error(
					{
						expected: price.currency,
						received: paymentDetails.currency,
						transactionId: paymentDetails.transactionId,
					},
					"Currency mismatch between webhook and price record — rejecting fulfillment",
				);
				throw new Error(`Currency mismatch: expected ${price.currency}, received ${paymentDetails.currency}`);
			}
			if (!amountWithinTolerance) {
				log.error(
					{
						expected: price.amount_cents,
						received: amountBeforeTax,
						grossAmount: paymentDetails.amount,
						taxAmount,
						ratio: amountRatio,
						transactionId: paymentDetails.transactionId,
					},
					"Amount mismatch between webhook and price record — rejecting fulfillment",
				);
				throw new Error(
					`Amount mismatch: expected ~${price.amount_cents} cents, received ${amountBeforeTax} before tax`,
				);
			}
		}

		// If a purchaseId was embedded in the checkout metadata, update that pending record.
		// Otherwise create a new one. This prevents duplicates when the pending record was
		// already created at checkout initiation time.
		const pendingPurchaseId = paymentDetails.metadata?.["purchaseId"] as string | undefined;
		const webhookStatus =
			paymentDetails.status === "succeeded"
				? "completed"
				: paymentDetails.status === "failed"
					? "failed"
					: "pending";
		const providerSessionId = paymentDetails.metadata?.["sessionId"] || paymentDetails.transactionId;

		let purchase: typeof purchases.$inferSelect;
		const existingPurchase = pendingPurchaseId
			? await purchaseQueries.findByPublicId(db, pendingPurchaseId)
			: undefined;
		if (
			existingPurchase &&
			(existingPurchase.app_id !== app.id || existingPurchase.provider_config_id !== providerConfigId)
		) {
			throw new Error("Purchase belongs to another app or payment account");
		}

		if (existingPurchase) {
			// Update the pending record created at checkout time
			const [updatedPurchase] = await db
				.update(purchases)
				.set({
					status: webhookStatus,
					provider_session_id: providerSessionId || existingPurchase.provider_session_id,
					updated_at: new Date(),
				})
				.where(eq(purchases.id, existingPurchase.id))
				.returning();
			if (!updatedPurchase) throw new Error("Failed to update pending purchase record");
			purchase = updatedPurchase;
			log.info(
				{ purchaseId: purchase.public_id, status: webhookStatus },
				"Pending purchase record updated by webhook",
			);
		} else {
			// No pre-existing pending record — create one now (backwards compat / webhook-only flow)
			const [newPurchase] = await db
				.insert(purchases)
				.values({
					public_id: pendingPurchaseId ?? id.request(),
					app_id: app.id,
					subject_type: "user",
					subject_id: user.id,
					price_id: price.id,
					provider_config_id: providerConfigId,
					provider_session_id: providerSessionId,
					status: webhookStatus,
				})
				.returning();
			if (!newPurchase) throw new Error("Failed to create purchase record");
			purchase = newPurchase;
			log.info({ purchaseId: purchase.public_id }, "Purchase record created by webhook");
		}

		const existingSubscription = paymentDetails.subscriptionId
			? await db.query.subscriptions.findFirst({
					where: (s, { and, eq: eqCol }) =>
						and(
							eqCol(s.provider_config_id, providerConfigId),
							eqCol(s.provider_subscription_id, paymentDetails.subscriptionId!),
						),
					columns: { id: true, billing_period_end: true },
				})
			: undefined;
		const periodEnd = periodEndOf(price, paymentDetails.periodEnd, existingSubscription?.billing_period_end);
		const validUntil = periodEnd ? new Date(periodEnd.getTime() + RENEWAL_SLACK_MS) : ONE_TIME_EXPIRY;

		// Which license this payment belongs to.
		// - Apps with one license per user: always that license (sourceRef '').
		// - Apps with multiple licenses: one license per subscription, or per one-time purchase.
		//   A retried webhook for a payment already recorded goes to the license it was recorded on.
		let sourceRef = "";
		if (app.multiple_licenses) {
			sourceRef = paymentDetails.subscriptionId
				? `subscription:${providerConfigId}:${paymentDetails.subscriptionId}`
				: `purchase:${purchase.public_id}`;
			const recorded = await db.query.payment_transactions.findFirst({
				where: (t, { and, eq: eqCol }) =>
					and(
						eqCol(t.provider_config_id, providerConfigId),
						eqCol(t.provider_transaction_id, paymentDetails.transactionId),
					),
				columns: { license_id: true },
			});
			if (recorded) {
				const recordedLicense = await db.query.licenses.findFirst({
					where: eq(licenses.id, recorded.license_id),
					columns: { source_ref: true },
				});
				if (recordedLicense) sourceRef = recordedLicense.source_ref;
			}
		}

		const findLicense = () =>
			db.query.licenses.findFirst({
				where: sql`${licenses.user_id} = ${user.id} AND ${licenses.app_id} = ${app.id} AND ${licenses.source_ref} = ${sourceRef}`,
			});

		const updateLicense = async (licenseId: number) => {
			const [updated] = await db
				.update(licenses)
				.set({
					plan_id: plan.id,
					price_id: price.id,
					status: "active",
					valid_until: validUntil,
					deleted_at: null,
					updated_at: new Date(),
				})
				.where(eq(licenses.id, licenseId))
				.returning();
			if (!updated) throw new Error("Failed to update license");
			return updated;
		};

		const existingLicense = await findLicense();

		let license: typeof licenses.$inferSelect;
		let createdLicense = false;

		if (existingLicense) {
			license = await updateLicense(existingLicense.id);
			log.info(
				{ licenseId: license.public_id, userId: userPublicId, appId: appPublicId, sourceRef },
				"License updated via purchase",
			);
		} else {
			// Create new license - handle race condition where another webhook creates it first
			try {
				const [newLicense] = await db
					.insert(licenses)
					.values({
						public_id: id.license(),
						user_id: user.id,
						app_id: app.id,
						plan_id: plan.id,
						price_id: price.id,
						status: "active",
						valid_until: validUntil,
						source_ref: sourceRef,
					})
					.returning();

				if (!newLicense) {
					throw new Error("Failed to create license");
				}

				license = newLicense;
				createdLicense = true;

				log.info(
					{ licenseId: license.public_id, userId: userPublicId, appId: appPublicId, sourceRef },
					"License created",
				);
			} catch (error) {
				// Handle unique constraint violation (race condition with parallel webhooks)
				if (isUniqueViolation(error, "licenses")) {
					log.info(
						{ userId: userPublicId, appId: appPublicId, sourceRef },
						"License already exists (created by parallel webhook), updating it",
					);
					const raceLicense = await findLicense();
					if (!raceLicense) {
						throw new Error("License not found after race condition");
					}
					license = await updateLicense(raceLicense.id);
				} else {
					throw error;
				}
			}
		}

		// Resolve promotion from the pending purchase (stored at checkout initiation time)
		let promoCodeRow: { id: number; promotion_id: number; code: string } | undefined;
		let discountAppliedCents = 0;
		if (purchase.promotion_code_id) {
			promoCodeRow = (await promotionCodeQueries.findByInternalId_(
				db,
				purchase.promotion_code_id,
			)) as typeof promoCodeRow;
		}

		if (promoCodeRow) {
			const promo = await promotionQueries.findByInternalId_(db, promoCodeRow.promotion_id);
			if (promo && price) {
				discountAppliedCents =
					promo.discount_type === "percent"
						? Math.round((price.amount_cents * promo.discount_value) / 100)
						: promo.discount_value;
				discountAppliedCents = Math.min(discountAppliedCents, price.amount_cents);
			}
		}

		const [paymentTransaction] = await db
			.insert(payment_transactions)
			.values({
				public_id: id.request(),
				purchase_id: purchase.id,
				license_id: license.id,
				provider_config_id: providerConfigId,
				provider,
				provider_transaction_id: paymentDetails.transactionId,
				provider_customer_id: paymentDetails.customerId || null,
				type: paymentDetails.subscriptionId ? "renewal" : "purchase",
				// Normalize provider status values to the DB enum: 'success' | 'failed' | 'pending' | 'disputed'
				status:
					paymentDetails.status === "succeeded"
						? "success"
						: paymentDetails.status === "failed"
							? "failed"
							: "pending",
				amount_cents: paymentDetails.amount,
				currency: paymentDetails.currency,
				discount_applied_cents: discountAppliedCents,
				discount_applied: discountAppliedCents > 0,
				promotion_id: promoCodeRow ? promoCodeRow.promotion_id : null,
				promotion_code_id: promoCodeRow ? promoCodeRow.id : null,
				provider_discount_id: paymentDetails.metadata?.["discountId"] || null,
				description: `Purchase - ${interval || "one-time"}`,
				metadata: {
					...(paymentDetails.metadata || {}),
					...(paymentDetails.taxAmount != null ? { tax_amount_cents: paymentDetails.taxAmount } : {}),
				},
				transaction_date: new Date(),
			})
			// Idempotency guard: if a duplicate webhook arrives for the same provider transaction
			// (e.g. a retry of a subscription.renewed event), return the existing record instead
			// of throwing a unique-constraint violation on (provider_config_id, provider_transaction_id).
			.onConflictDoUpdate({
				target: [payment_transactions.provider_config_id, payment_transactions.provider_transaction_id],
				set: { notes: sql`COALESCE(${payment_transactions.notes}, '') || ' (duplicate webhook)'` },
			})
			.returning();

		if (!paymentTransaction) {
			throw new Error("Failed to create payment transaction record");
		}

		await db
			.update(purchases)
			.set({ payment_transaction_id: paymentTransaction.id })
			.where(eq(purchases.id, purchase.id));

		// Record promotion redemption and increment usage counters. An event that is run again, or a
		// renewal that names the first purchase, does not redeem the code a second time.
		const redeemed = promoCodeRow
			? await db.query.promotion_redemptions.findFirst({
					where: eq(promotion_redemptions.purchase_id, purchase.id),
					columns: { id: true },
				})
			: undefined;
		if (promoCodeRow && !redeemed && paymentDetails.status === "succeeded") {
			try {
				await db.insert(promotion_redemptions).values({
					public_id: id.request(),
					promotion_code_id: promoCodeRow.id,
					purchase_id: purchase.id,
					app_id: app.id,
					subject_type: "user",
					subject_id: user.id,
					discount_cents: discountAppliedCents,
				});
				await promotionCodeQueries.incrementUses(db, promoCodeRow.id);
				await promotionQueries.incrementRedemptions(db, promoCodeRow.promotion_id);
				log.info(
					{
						promotionCodeId: promoCodeRow.id,
						discountCents: discountAppliedCents,
						purchaseId: purchase.public_id,
					},
					"Promotion redemption recorded",
				);
			} catch (redeemErr) {
				// Non-fatal: transaction is already committed
				log.error(
					{ err: serializeError(redeemErr as Error), promotionCodeId: promoCodeRow.id },
					"Failed to record promotion redemption",
				);
			}
		}

		if (paymentDetails.subscriptionId) {
			const status = paymentDetails.trialEnd ? "trialing" : "active";

			// Upsert subscription: create on first payment, update billing dates on renewal.
			// A plain INSERT would violate the unique(provider_config_id, provider_subscription_id)
			// constraint on every renewal since the subscription ID never changes.
			const [subscription] = await db
				.insert(subscriptions)
				.values({
					public_id: id.subscription(),
					user_id: user.id,
					app_id: app.id,
					license_id: license.id,
					price_id: price.id,
					provider_config_id: providerConfigId,
					provider,
					provider_subscription_id: paymentDetails.subscriptionId,
					provider_customer_id: paymentDetails.customerId || null,
					status,
					billing_interval: price.interval || "month",
					billing_period_start: new Date(),
					billing_period_end: periodEnd,
					next_billing_date: periodEnd,
					cancel_at_period_end: false,
					canceled_at: null,
					ended_at: null,
					amount_cents: price.amount_cents,
					currency: price.currency || "usd",
					metadata: paymentDetails.metadata || {},
					trial_start: paymentDetails.trialEnd ? new Date() : null,
					trial_end: paymentDetails.trialEnd ?? null,
				})
				.onConflictDoUpdate({
					target: [subscriptions.provider_config_id, subscriptions.provider_subscription_id],
					set: {
						status,
						billing_period_start: new Date(),
						billing_period_end: periodEnd,
						next_billing_date: periodEnd,
						grace_period_end: null,
						license_id: license.id,
						updated_at: new Date(),
					},
				})
				.returning();

			if (subscription) {
				log.info(
					{ subscriptionId: subscription.public_id, providerSubId: paymentDetails.subscriptionId },
					"Subscription record upserted (created or renewed)",
				);

				const subscriptionEvent = existingSubscription ? "subscription.renewed" : "subscription.created";
				try {
					await fireWebhookEvent(db, app.id, subscriptionEvent, {
						subscriptionId: subscription.public_id,
						providerSubscriptionId: paymentDetails.subscriptionId,
						licenseId: license.public_id,
						appId: appPublicId,
						userId: userPublicId,
						planId: planPublicId,
						priceId: price.public_id,
						priceMetadata: price.metadata ?? {},
						purchaseId: purchase.public_id,
						status: subscription.status,
						billingInterval: subscription.billing_interval,
						billingPeriodStart: subscription.billing_period_start
							? new Date(subscription.billing_period_start).toISOString()
							: null,
						billingPeriodEnd: subscription.billing_period_end
							? new Date(subscription.billing_period_end).toISOString()
							: null,
						nextBillingDate: subscription.next_billing_date
							? new Date(subscription.next_billing_date).toISOString()
							: null,
						transactionId: paymentDetails.transactionId,
						amountCents: paymentDetails.amount,
						currency: paymentDetails.currency,
					});
				} catch (webhookEventError) {
					log.error(
						{
							err: serializeError(webhookEventError as Error),
							event: subscriptionEvent,
							appId: appPublicId,
						},
						"Failed to emit outbound subscription webhook event",
					);
				}
			}
		}

		// Not for renewals: the payment provider sends the receipts.
		if (!existingSubscription) {
			await emailCustomer(
				db,
				{
					userId: user.id,
					appId: app.id,
					planId: plan.id,
					key: `purchase-email:${providerConfigId}:${paymentDetails.transactionId}`,
				},
				(to) =>
					paymentDetails.subscriptionId
						? subscriptionStarted(to, {
								amount: price.amount_cents,
								currency: price.currency || "usd",
								interval: price.interval || "month",
								next: periodEnd,
								trialEnd: paymentDetails.trialEnd ?? null,
							})
						: purchaseConfirmed(to, {
								id: purchase.public_id,
								amount: paymentDetails.amount,
								currency: paymentDetails.currency,
							}),
			);
		}

		const licenseEvent = createdLicense ? "license.created" : "license.renewed";
		try {
			await fireWebhookEvent(db, app.id, licenseEvent, {
				licenseId: license.public_id,
				appId: appPublicId,
				userId: userPublicId,
				planId: planPublicId,
				priceId: price.public_id,
				priceMetadata: price.metadata ?? {},
				purchaseId: purchase.public_id,
				status: "active",
				validUntil: validUntil.toISOString(),
				transactionId: paymentDetails.transactionId,
				subscriptionId: paymentDetails.subscriptionId || null,
				amountCents: paymentDetails.amount,
				currency: paymentDetails.currency,
			});
		} catch (webhookEventError) {
			log.error(
				{ err: serializeError(webhookEventError as Error), event: licenseEvent, appId: appPublicId },
				"Failed to emit outbound license webhook event",
			);
		}

		if (createdLicense) {
			await db.insert(license_history).values({
				public_id: id.auditLog(),
				license_id: license.id,
				change_type: "created",
				reason: "purchase",
				old_value: null,
				new_value: {
					plan_id: plan.id,
					status: "active",
					valid_until: validUntil?.toISOString() || null,
				},
				changed_by_system: true,
				payment_transaction_id: paymentTransaction.id,
				notes: `License created via purchase - ${interval || "one-time"}`,
			});
		}
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to create purchase records");
		throw error;
	}
}
