/**
 * Refunds a purchase through the provider that took the payment.
 *
 * The license is not touched here: the provider's refund webhook ends it, so a refund made in the
 * provider's own dashboard has the same effect as one made through this API.
 */

import { id, serializeError } from "@nube-auth/shared";
import { and, type Database, desc, eq, inArray, payment_transactions, purchases } from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";
import { adapterForProviderConfig } from "./provider-adapter-for-config.js";

const log = createLogger("refunds");

type Transaction = typeof payment_transactions.$inferSelect;

/** A refund that could not be made. The message is written for the person asking for it. */
export class RefundError extends Error {
	constructor(
		message: string,
		readonly status: 400 | 409 | 502,
	) {
		super(message);
		this.name = "RefundError";
	}
}

/** The payment a purchase was completed by, and what is left of it to refund. */
async function refundableOf(db: Database, purchase: typeof purchases.$inferSelect) {
	const transactions = await db
		.select()
		.from(payment_transactions)
		.where(eq(payment_transactions.purchase_id, purchase.id))
		.orderBy(desc(payment_transactions.id));

	// A subscription's payments are all recorded as renewals, including the first.
	const payments = transactions.filter(
		(t) => (t.type === "purchase" || t.type === "renewal") && t.status === "success",
	);
	const payment = payments.find((t) => t.id === purchase.payment_transaction_id) ?? payments[0];
	if (!payment) return undefined;

	const refunded = transactions
		.filter((t) => t.type === "refund" && t.status !== "failed" && isRefundOf(t, payment))
		.reduce((sum, t) => sum + t.amount_cents, 0);
	return { payment, refunded, remaining: payment.amount_cents - refunded };
}

/** Refunds recorded before the payment was noted on them count against any payment of the purchase. */
function isRefundOf(refund: Transaction, payment: Transaction): boolean {
	const original = (refund.metadata as { originalTransactionId?: string } | null)?.originalTransactionId;
	return !original || original === payment.public_id;
}

/** Why a purchase can't be refunded, or null if it can. */
export async function refundBlocker(db: Database, purchase: typeof purchases.$inferSelect): Promise<string | null> {
	if (purchase.status === "refunded") return "This purchase has already been refunded";
	if (purchase.status !== "completed") return "Only completed purchases can be refunded";
	const refundable = await refundableOf(db, purchase);
	if (!refundable) return "No successful payment found for this purchase";
	if (refundable.payment.provider === "lemonsqueezy") {
		return "Lemon Squeezy refunds are made in the Lemon Squeezy dashboard";
	}
	if (refundable.remaining <= 0) return "This purchase has already been refunded";
	return null;
}

/** Whether the provider turned the request down, as opposed to not answering it. */
function wasRejected(error: unknown): boolean {
	const { statusCode, status } = (error ?? {}) as { statusCode?: unknown; status?: unknown };
	const code = typeof statusCode === "number" ? statusCode : status;
	return typeof code === "number" && code >= 400 && code < 500 && code !== 408 && code !== 409;
}

/**
 * Refund a purchase, in full or in part. Without an amount, everything not yet refunded goes back.
 * Throws RefundError when the refund can't be made.
 */
export async function refundPurchase(
	db: Database,
	purchase: typeof purchases.$inferSelect,
	options: { amountCents?: number | undefined; reason?: string | undefined } = {},
): Promise<Transaction> {
	const blocker = await refundBlocker(db, purchase);
	if (blocker) throw new RefundError(blocker, 400);
	const refundable = await refundableOf(db, purchase);
	if (!refundable) throw new RefundError("No successful payment found for this purchase", 400);

	const { payment } = refundable;
	const amount = options.amountCents ?? refundable.remaining;
	if (amount <= 0) throw new RefundError("The refund must be more than zero", 400);
	if (amount > refundable.remaining) throw new RefundError("The refund is more than what is left to refund", 400);

	const adapter = await adapterForProviderConfig(db, payment.provider_config_id);

	// Reserve the amount before asking the provider, so two requests at once can't both go through.
	const publicId = id.request();
	const [reserved] = await db
		.insert(payment_transactions)
		.values({
			public_id: publicId,
			purchase_id: purchase.id,
			license_id: payment.license_id,
			provider_config_id: payment.provider_config_id,
			provider: payment.provider,
			provider_transaction_id: `refund_${publicId}`,
			provider_customer_id: payment.provider_customer_id,
			type: "refund",
			status: "pending",
			amount_cents: amount,
			currency: payment.currency,
			description: options.reason || "Refund",
			metadata: { originalTransactionId: payment.public_id },
			transaction_date: new Date(),
		})
		.returning();
	if (!reserved) throw new Error("Failed to record the refund");

	const settle = async (changes: Partial<typeof payment_transactions.$inferInsert>): Promise<Transaction> => {
		const [row] = await db
			.update(payment_transactions)
			.set(changes)
			.where(eq(payment_transactions.id, reserved.id))
			.returning();
		return row ?? reserved;
	};

	const after = await refundableOf(db, purchase);
	if (!after || after.remaining < 0) {
		await settle({ status: "failed", notes: "Another refund of this purchase was in progress" });
		throw new RefundError("Another refund of this purchase is in progress", 409);
	}

	let result: Awaited<ReturnType<typeof adapter.createRefund>>;
	try {
		result = await adapter.createRefund({
			paymentId: payment.provider_transaction_id,
			...(amount < payment.amount_cents ? { amount } : {}),
			...(options.reason ? { reason: options.reason } : {}),
			idempotencyKey: publicId,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error), purchaseId: purchase.public_id }, "Provider refund failed");
		if (wasRejected(error)) {
			await settle({ status: "failed", notes: "Rejected by the payment provider" });
			throw new RefundError("The payment provider rejected the refund", 502);
		}
		// The money may have gone back. Leaving it pending keeps a retry from paying out twice.
		await settle({ notes: "The payment provider did not confirm this refund" });
		throw new RefundError(
			"The payment provider did not confirm the refund. Check its dashboard before trying again",
			502,
		);
	}

	const refund = await settle({
		provider_transaction_id: result.refundId,
		status: result.status === "succeeded" ? "success" : result.status,
	});
	if (result.status === "failed") throw new RefundError("The payment provider could not make the refund", 502);

	if (after.remaining === 0) {
		await db
			.update(purchases)
			.set({ status: "refunded", updated_at: new Date() })
			.where(and(eq(purchases.id, purchase.id), inArray(purchases.status, ["completed"])));
	}

	log.info({ purchaseId: purchase.public_id, refundId: result.refundId, amount }, "Refund made");
	return refund;
}
