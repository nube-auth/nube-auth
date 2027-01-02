/**
 * Refund Routes
 *
 * API endpoints for refund management:
 * - POST /billing/refunds - Initiate a refund
 * - GET /billing/refunds/:id/status - Get refund status
 * - GET /billing/purchases/:purchaseId/refunds - List refunds for a purchase
 * - GET /billing/purchases/:purchaseId/can-refund - Check refund eligibility
 */

import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { RefundError, refundBlocker, refundPurchase } from "../../../../billing/index.ts";
import {
	and,
	appQueries,
	eq,
	getDb,
	payment_transactions,
	projectMemberQueries,
	purchases,
	sql,
} from "../../../../db/index.ts";
import { createLogger } from "../../../../platform/logger.ts";
import { requireMatchingSession } from "../../../middleware/forwarded-session.js";
import { requiredParam } from "../../../utils/route-param.js";

const log = createLogger("refund-routes");

export const refundRoutes = new Hono();

const RefundRequestSchema = z.object({
	purchaseId: z.string(), // Purchase public_id
	reason: z.string().max(3000).optional(),
});

/** Whether the caller is an owner or admin of the project this purchase was made in. */
async function canManagePurchase(c: Context, purchase: { app_id: number }): Promise<boolean> {
	const user = await requireMatchingSession(c);
	if (!user) return false;
	const db = getDb();
	const app = await appQueries.findByInternalId_(db, purchase.app_id);
	if (!app) return false;
	const [member] = await projectMemberQueries.findByProjectAndUser(db, app.project_id, user.id);
	return member?.role === "owner" || member?.role === "admin";
}

/**
 * POST /billing/refunds
 * Initiate a refund for a purchase.
 */
refundRoutes.post("/", async (c: Context) => {
	try {
		const body = await c.req.json();
		const validated = RefundRequestSchema.parse(body);

		const db = getDb();

		// Find the purchase
		const purchase = await db.query.purchases.findFirst({
			where: eq(purchases.public_id, validated.purchaseId),
		});

		if (!purchase || !(await canManagePurchase(c, purchase))) {
			return c.json({ error: "Purchase not found" }, 404);
		}

		const refund = await refundPurchase(db, purchase, { reason: validated.reason });

		return c.json({
			success: true,
			refundId: refund.public_id,
			providerRefundId: refund.provider_transaction_id,
			status: refund.status,
			amount: refund.amount_cents / 100,
			currency: refund.currency,
		});
	} catch (error) {
		if (error instanceof z.ZodError) {
			return c.json({ error: "Invalid request", details: error.issues }, 400);
		}
		if (error instanceof RefundError) return c.json({ error: error.message }, error.status);

		log.error({ err: serializeError(error as Error) }, "Refund initiation failed");
		return c.json({ error: "Failed to initiate refund" }, 500);
	}
});

/**
 * GET /billing/refunds/:id/status
 * Get refund status.
 */
refundRoutes.get("/:id/status", async (c: Context) => {
	try {
		const refundPublicId = requiredParam(c, "id");
		const db = getDb();

		const refundTx = await db.query.payment_transactions.findFirst({
			where: and(eq(payment_transactions.public_id, refundPublicId), eq(payment_transactions.type, "refund")),
		});

		const purchase = refundTx
			? await db.query.purchases.findFirst({ where: eq(purchases.id, refundTx.purchase_id) })
			: undefined;
		if (!refundTx || !purchase || !(await canManagePurchase(c, purchase))) {
			return c.json({ error: "Refund not found" }, 404);
		}

		return c.json({
			refundId: refundTx.public_id,
			status: refundTx.status,
			amount: (refundTx.amount_cents ?? 0) / 100,
			currency: refundTx.currency,
			createdAt: refundTx.created_at,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to get refund status");
		return c.json({ error: "Failed to get refund status" }, 500);
	}
});

/**
 * GET /billing/refunds/purchase/:purchaseId
 * List refunds for a purchase.
 */
refundRoutes.get("/purchase/:purchaseId", async (c: Context) => {
	try {
		const purchasePublicId = requiredParam(c, "purchaseId");
		const db = getDb();

		const purchase = await db.query.purchases.findFirst({
			where: eq(purchases.public_id, purchasePublicId),
			columns: { id: true, app_id: true },
		});

		if (!purchase || !(await canManagePurchase(c, purchase))) {
			return c.json({ refunds: [] }, 200);
		}

		const refunds = await db
			.select({
				refundId: payment_transactions.public_id,
				status: payment_transactions.status,
				amount: sql<number>`${payment_transactions.amount_cents} / 100.0`,
				currency: payment_transactions.currency,
				createdAt: payment_transactions.created_at,
			})
			.from(payment_transactions)
			.where(and(eq(payment_transactions.purchase_id, purchase.id), eq(payment_transactions.type, "refund")));

		return c.json({ refunds });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to list refunds");
		return c.json({ error: "Failed to list refunds" }, 500);
	}
});

/**
 * GET /billing/refunds/purchase/:purchaseId/can-refund
 * Check if a purchase is eligible for a refund.
 */
refundRoutes.get("/purchase/:purchaseId/can-refund", async (c: Context) => {
	try {
		const purchasePublicId = requiredParam(c, "purchaseId");
		const db = getDb();

		const purchase = await db.query.purchases.findFirst({
			where: eq(purchases.public_id, purchasePublicId),
		});

		if (!purchase || !(await canManagePurchase(c, purchase))) {
			return c.json({ canRefund: false, reason: "Purchase not found" }, 200);
		}

		const reason = await refundBlocker(db, purchase);
		return c.json(reason ? { canRefund: false, reason } : { canRefund: true }, 200);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to check refund eligibility");
		return c.json({ error: "Failed to check refund eligibility" }, 500);
	}
});
