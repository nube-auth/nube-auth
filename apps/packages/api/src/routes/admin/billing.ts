import { serializeError } from "@nube-auth/shared";
import { type Context, Hono } from "hono";
import { z } from "zod";
import {
	isCleared,
	providerEventId,
	RefundError,
	refundableOf,
	refundBlocker,
	refundPurchase,
	requeueWebhook,
} from "../../billing/index.ts";
import {
	and,
	appQueries,
	apps,
	eq,
	getDb,
	inArray,
	inIds,
	isNull,
	payment_provider_configs,
	paymentProviderConfigQueries,
	paymentTransactionQueries,
	projectMemberQueries,
	projects,
	purchaseQueries,
	sql,
	subscriptions,
	userQueries,
	webhookLogQueries,
} from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";
import { requireTwoFactor } from "../../platform/two-factor.ts";

const log = createLogger("admin-billing-routes");

/**
 * Admin billing routes.
 * Mounted at: /v1/admin/billing
 */
export const billingRouter = new Hono();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type PurchaseRow = NonNullable<Awaited<ReturnType<typeof purchaseQueries.findByPublicId>>>;

interface PurchaseDetails {
	app?: { public_id: string; name: string } | undefined;
	user?: { public_id: string; primary_email: string | null; name: string | null } | undefined;
	config?: { provider: string; environment: string } | undefined;
}

/** The app, customer and payment account of each purchase, by purchase id. */
async function detailsOf(db: ReturnType<typeof getDb>, rows: PurchaseRow[]): Promise<Map<number, PurchaseDetails>> {
	const ids = (pick: (row: PurchaseRow) => number | null) => [
		...new Set(rows.map(pick).filter((id): id is number => id !== null)),
	];
	const [appIds, userIds, configIds] = [
		ids((row) => row.app_id),
		ids((row) => row.subject_id),
		ids((row) => row.provider_config_id),
	];
	const [appRows, userRows, configRows] = await Promise.all([
		appIds.length ? db.select().from(apps).where(inIds(apps.id, appIds)) : [],
		userQueries.findByInternalIds_(db, userIds),
		configIds.length
			? db.select().from(payment_provider_configs).where(inIds(payment_provider_configs.id, configIds))
			: [],
	]);
	const appsById = new Map(appRows.map((app) => [app.id, app]));
	const usersById = new Map(userRows.map((user) => [user.id, user]));
	const configsById = new Map(configRows.map((config) => [config.id, config]));
	return new Map(
		rows.map((row) => [
			row.id,
			{
				app: appsById.get(row.app_id),
				user: row.subject_id === null ? undefined : usersById.get(row.subject_id),
				config: row.provider_config_id === null ? undefined : configsById.get(row.provider_config_id),
			},
		]),
	);
}

function formatPurchase(purchase: PurchaseRow, { app, user, config }: PurchaseDetails = {}) {
	return {
		id: purchase.public_id,
		app_id: app?.public_id ?? null,
		user_id: user?.public_id ?? null,
		provider: config?.provider ?? null,
		/** Paid through an account in test mode. */
		test: config?.environment === "test",
		provider_purchase_id: purchase.provider_session_id,
		amount: purchase.amount_cents === null ? null : purchase.amount_cents / 100,
		currency: purchase.currency,
		status: purchase.status,
		created_at: new Date(purchase.created_at).toISOString(),
		updated_at: new Date(purchase.updated_at).toISOString(),
		app: app ? { id: app.public_id, name: app.name } : undefined,
		user: user ? { id: user.public_id, email: user.primary_email, name: user.name } : undefined,
	};
}

/** The purchases these payments or refunds belong to, ready to send, by purchase id. */
async function purchasesFor(db: ReturnType<typeof getDb>, rows: { purchase_id: number }[]) {
	const found = await purchaseQueries.findByInternalIds_(db, [...new Set(rows.map((row) => row.purchase_id))]);
	const details = await detailsOf(db, found);
	return new Map(found.map((purchase) => [purchase.id, formatPurchase(purchase, details.get(purchase.id))]));
}

function formatTransaction(
	tx: {
		public_id: string;
		type: string;
		status: string;
		amount_cents: number | null;
		currency: string | null;
		provider: string | null;
		created_at: Date | string;
		transaction_date: Date | string | null;
		metadata?: unknown;
	},
	purchase?: ReturnType<typeof formatPurchase>,
) {
	const amountCents = tx.amount_cents ?? 0;
	const taxAmountCents =
		tx.metadata && typeof tx.metadata === "object" && "tax_amount_cents" in tx.metadata
			? Number((tx.metadata as Record<string, unknown>).tax_amount_cents)
			: 0;
	return {
		id: tx.public_id,
		purchase_id: purchase?.id ?? null,
		type: tx.type,
		status: tx.status,
		amount: amountCents / 100,
		gross_amount: amountCents / 100,
		net_amount: (amountCents - taxAmountCents) / 100,
		currency: tx.currency,
		provider: tx.provider,
		created_at: new Date(tx.created_at).toISOString(),
		updated_at: tx.transaction_date ? new Date(tx.transaction_date).toISOString() : null,
		purchase,
	};
}

function formatWebhookLog(wh: {
	public_id: string;
	provider: string | null;
	event_type: string | null;
	event_id: string | null;
	status: string | null;
	ip_address: string | null;
	processing_duration_ms: number | null;
	error_message: string | null;
	retry_count: number | null;
	received_at: Date | string;
	processing_completed_at: Date | string | null;
}) {
	return {
		id: wh.public_id,
		provider: wh.provider,
		event_type: wh.event_type,
		event_id: providerEventId(wh.event_id),
		status: wh.status,
		ip_address: wh.ip_address,
		processing_duration_ms: wh.processing_duration_ms,
		error_message: wh.error_message ?? undefined,
		retry_count: wh.retry_count,
		received_at: new Date(wh.received_at).toISOString(),
		processing_completed_at: wh.processing_completed_at
			? new Date(wh.processing_completed_at).toISOString()
			: undefined,
	};
}

function formatWebhookDetail(
	wh: {
		public_id: string;
		provider: string | null;
		event_type: string | null;
		event_id: string | null;
		status: string | null;
		ip_address: string | null;
		processing_duration_ms: number | null;
		error_message: string | null;
		retry_count: number | null;
		received_at: Date | string;
		processing_completed_at: Date | string | null;
		request_body: unknown;
		request_headers: unknown;
		signature: string | null;
		error_stack: string | null;
		processing_started_at: Date | string | null;
		last_retry_at: Date | string | null;
		metadata: unknown;
	},
	/** The content names customers, so only those who may change the project read it. */
	showContent: boolean,
) {
	return {
		...formatWebhookLog(wh),
		content: !showContent ? "hidden" : isCleared(wh) ? "cleared" : "shown",
		request_body: showContent ? wh.request_body : null,
		request_headers: showContent ? wh.request_headers : null,
		signature: showContent ? wh.signature : null,
		error_stack: wh.error_stack ?? undefined,
		processing_started_at: wh.processing_started_at ? new Date(wh.processing_started_at).toISOString() : undefined,
		last_retry_at: wh.last_retry_at ? new Date(wh.last_retry_at).toISOString() : undefined,
	};
}

function formatRefund(
	tx: {
		public_id: string;
		provider: string | null;
		amount_cents: number | null;
		currency: string | null;
		status: string | null;
		description: string | null;
		notes: string | null;
		created_at: Date | string;
		resolved_at: Date | string | null;
		provider_transaction_id: string | null;
		dispute_reason: string | null;
	},
	purchase?: ReturnType<typeof formatPurchase>,
) {
	const amountCents = tx.amount_cents ?? 0;
	return {
		id: tx.public_id,
		provider: tx.provider,
		purchase_id: purchase?.id ?? null,
		amount: amountCents / 100,
		currency: tx.currency,
		status: tx.status,
		reason: tx.description ?? tx.notes ?? "",
		created_at: new Date(tx.created_at).toISOString(),
		completed_at: tx.resolved_at ? new Date(tx.resolved_at).toISOString() : undefined,
		provider_refund_id: tx.provider_transaction_id,
		error_message: tx.dispute_reason ?? undefined,
		purchase,
	};
}

function parsePagination(query: Record<string, string | undefined>) {
	const limit = Math.min(Math.max(Number(query["limit"]) || 20, 1), 100);
	const offset = Math.max(Number(query["offset"]) || 0, 0);
	return { limit, offset };
}

function parseDateFilters(query: Record<string, string | undefined>) {
	const startDate = query["start_date"] ? new Date(query["start_date"]) : undefined;
	const endDate = query["end_date"] ? new Date(query["end_date"]) : undefined;
	// A date alone means all of that day.
	if (endDate && query["end_date"]?.length === 10) endDate.setUTCHours(23, 59, 59, 999);
	return { startDate, endDate };
}

interface BillingScope {
	/** The caller's role in each of their projects, by project id. */
	roles: Map<number, string>;
	appIds: number[];
	canWrite: (appId: number) => boolean;
}

async function loadBillingScope(c: Context): Promise<BillingScope | null> {
	const db = getDb();
	const user = c.get("auth")?.user;
	if (!user) return null;
	const memberships = await projectMemberQueries.findByUserId(db, user.id);
	const projectIds = memberships.map((membership) => membership.project_id);
	const appRows = projectIds.length
		? await db
				.select({ id: apps.id, project_id: apps.project_id })
				.from(apps)
				.where(and(inIds(apps.project_id, projectIds), isNull(apps.deleted_at)))
		: [];
	const roles = new Map(memberships.map((membership) => [membership.project_id, membership.role]));
	const appProject = new Map(appRows.map((app) => [app.id, app.project_id]));
	return {
		roles,
		appIds: appRows.map((app) => app.id),
		canWrite(appId: number) {
			const projectId = appProject.get(appId);
			if (projectId == null) return false;
			const role = roles.get(projectId);
			return role === "owner" || role === "admin";
		},
	};
}

/** The event, if it came from a payment account of one of the caller's projects. */
async function findWebhook(db: ReturnType<typeof getDb>, scope: BillingScope, publicId: string) {
	const webhook = await webhookLogQueries.findByPublicId(db, publicId);
	if (!webhook?.provider_config_id) return undefined;
	const config = await paymentProviderConfigQueries.findByInternalId_(db, webhook.provider_config_id);
	const role = config && scope.roles.get(config.project_id);
	return role ? { webhook, canWrite: role === "owner" || role === "admin" } : undefined;
}

// ---------------------------------------------------------------------------
// GET /stats
// ---------------------------------------------------------------------------
type Amounts = Record<string, number>;

/** Totals of one kind of money, per currency in whole units. */
function summarize(rows: Awaited<ReturnType<typeof paymentTransactionQueries.totals>>) {
	const paid: Amounts = {};
	const refunded: Amounts = {};
	const byProvider: Record<string, Amounts> = {};
	const byType: Record<string, Amounts> = {};
	let payments = 0;
	const add = (to: Amounts, row: (typeof rows)[number]) => {
		to[row.currency] = (to[row.currency] ?? 0) + row.cents / 100;
	};
	for (const row of rows) {
		if (row.type === "refund" || row.type === "chargeback") {
			add(refunded, row);
			continue;
		}
		payments += row.count;
		add(paid, row);
		byProvider[row.provider] ??= {};
		add(byProvider[row.provider]!, row);
		byType[row.type] ??= {};
		add(byType[row.type]!, row);
	}
	return { paid, refunded, byProvider, byType, payments };
}

billingRouter.get("/stats", async (c) => {
	try {
		const scope = await loadBillingScope(c);
		if (!scope) return c.json({ error: "Unauthorized" }, 401);
		const db = getDb();
		const [totals, subscriptionRows, webhookCounts] = await Promise.all([
			paymentTransactionQueries.totals(db, { ...parseDateFilters(c.req.query()), appIds: scope.appIds }),
			scope.appIds.length
				? db
						.select({
							appId: apps.public_id,
							appName: apps.name,
							projectId: projects.public_id,
							status: subscriptions.status,
							count: sql<number>`count(*)`,
						})
						.from(subscriptions)
						.innerJoin(apps, eq(apps.id, subscriptions.app_id))
						.innerJoin(projects, eq(projects.id, apps.project_id))
						.where(
							and(
								inArray(subscriptions.status, ["active", "trialing", "past_due"]),
								inIds(subscriptions.app_id, scope.appIds),
							),
						)
						.groupBy(apps.public_id, apps.name, projects.public_id, subscriptions.status)
				: [],
			webhookLogQueries.countByStatus(db, [...scope.roles.keys()]),
		]);
		const webhooks = Object.fromEntries(webhookCounts.map((row) => [row.status, Number(row.count)]));

		return c.json({
			data: {
				live: summarize(totals.filter((row) => row.mode !== "test")),
				/** Payments through accounts in test mode: no real money. */
				test: summarize(totals.filter((row) => row.mode === "test")),
				/** Subscriptions that are running, per app and status. */
				subscriptions: subscriptionRows.map((row) => ({ ...row, count: Number(row.count) })),
				webhooks: {
					success: webhooks["completed"] ?? 0,
					failed: (webhooks["failed"] ?? 0) + (webhooks["signature_failed"] ?? 0),
					processing: webhooks["processing"] ?? 0,
				},
			},
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to fetch billing stats");
		return c.json({ error: "Failed to fetch billing stats" }, 500);
	}
});

// ---------------------------------------------------------------------------
// GET /purchases
// ---------------------------------------------------------------------------
billingRouter.get("/purchases", async (c) => {
	try {
		const scope = await loadBillingScope(c);
		if (!scope) return c.json({ error: "Unauthorized" }, 401);
		const db = getDb();
		const query = c.req.query();
		const { limit, offset } = parsePagination(query);
		const { startDate, endDate } = parseDateFilters(query);

		// Resolve app_id filter
		let appId: number | undefined;
		if (query["app_id"]) {
			const app = await appQueries.findByPublicId(db, query["app_id"]);
			if (!app || !scope.appIds.includes(app.id)) {
				return c.json({
					data: [],
					pagination: { total: 0, limit, offset, hasMore: false },
				});
			}
			appId = app.id;
		}

		const { items, total } = await purchaseQueries.findAll(db, {
			appId,
			appIds: scope.appIds,
			status: query["status"] || undefined,
			customer: query["customer"]?.trim() || undefined,
			startDate,
			endDate,
			limit,
			offset,
		});

		const details = await detailsOf(db, items);
		const data = items.map((purchase) => ({
			...formatPurchase(purchase, details.get(purchase.id)),
			/** Owners and admins of the project may refund it. */
			can_refund: purchase.status === "completed" && scope.canWrite(purchase.app_id),
		}));

		return c.json({
			data,
			pagination: { total: Number(total), limit, offset, hasMore: offset + limit < Number(total) },
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to fetch purchases");
		return c.json({ error: "Failed to fetch purchases" }, 500);
	}
});

// ---------------------------------------------------------------------------
// GET /purchases/:purchaseId
// ---------------------------------------------------------------------------
billingRouter.get("/purchases/:purchaseId", async (c) => {
	try {
		const db = getDb();
		const purchaseId = c.req.param("purchaseId");

		const scope = await loadBillingScope(c);
		if (!scope) return c.json({ error: "Unauthorized" }, 401);
		const purchase = await purchaseQueries.findByPublicId(db, purchaseId);
		if (!purchase || !scope.appIds.includes(purchase.app_id)) {
			return c.json({ error: "Purchase not found" }, 404);
		}

		const details = await detailsOf(db, [purchase]);
		const refundable = await refundableOf(db, purchase);
		return c.json({
			data: {
				...formatPurchase(purchase, details.get(purchase.id)),
				/** What can still be refunded of the latest payment, in cents. */
				refundable_cents: (await refundBlocker(db, purchase)) ? 0 : (refundable?.remaining ?? 0),
			},
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to fetch purchase detail");
		return c.json({ error: "Failed to fetch purchase" }, 500);
	}
});

// ---------------------------------------------------------------------------
// GET /transactions
// ---------------------------------------------------------------------------
billingRouter.get("/transactions", async (c) => {
	try {
		const scope = await loadBillingScope(c);
		if (!scope) return c.json({ error: "Unauthorized" }, 401);
		const db = getDb();
		const query = c.req.query();
		const { limit, offset } = parsePagination(query);
		const { startDate, endDate } = parseDateFilters(query);

		const { items, total } = await paymentTransactionQueries.findAll(db, {
			type: query["type"] || undefined,
			status: query["status"] || undefined,
			provider: query["provider"] || undefined,
			customer: query["customer"]?.trim() || undefined,
			appIds: scope.appIds,
			startDate,
			endDate,
			limit,
			offset,
		});

		const purchasesById = await purchasesFor(db, items);
		const data = items.map((tx) => formatTransaction(tx, purchasesById.get(tx.purchase_id)));

		return c.json({
			data,
			pagination: { total: Number(total), limit, offset, hasMore: offset + limit < Number(total) },
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to fetch transactions");
		return c.json({ error: "Failed to fetch transactions" }, 500);
	}
});

// ---------------------------------------------------------------------------
// GET /webhooks
// ---------------------------------------------------------------------------
billingRouter.get("/webhooks", async (c) => {
	try {
		const scope = await loadBillingScope(c);
		if (!scope) return c.json({ error: "Unauthorized" }, 401);
		const db = getDb();
		const query = c.req.query();
		const { limit, offset } = parsePagination(query);
		const { startDate, endDate } = parseDateFilters(query);

		const { items, total } = await webhookLogQueries.findAll(db, {
			provider: query["provider"] || undefined,
			status: query["status"] || undefined,
			eventType: query["event_type"] || undefined,
			projectIds: [...scope.roles.keys()],
			startDate,
			endDate,
			limit,
			offset,
		});

		return c.json({
			webhooks: items.map(formatWebhookLog),
			pagination: { total: Number(total), limit, offset, hasMore: offset + limit < Number(total) },
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to fetch webhook logs");
		return c.json({ error: "Failed to fetch webhook logs" }, 500);
	}
});

// ---------------------------------------------------------------------------
// GET /webhooks/:webhookId
// ---------------------------------------------------------------------------
billingRouter.get("/webhooks/:webhookId", async (c) => {
	try {
		const db = getDb();
		const webhookId = c.req.param("webhookId");

		const scope = await loadBillingScope(c);
		if (!scope) return c.json({ error: "Unauthorized" }, 401);
		const found = await findWebhook(db, scope, webhookId);
		if (!found) return c.json({ error: "Webhook log not found" }, 404);

		return c.json(formatWebhookDetail(found.webhook, found.canWrite));
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to fetch webhook detail");
		return c.json({ error: "Failed to fetch webhook log" }, 500);
	}
});

// ---------------------------------------------------------------------------
// POST /webhooks/:webhookId/retry
// ---------------------------------------------------------------------------
billingRouter.post("/webhooks/:webhookId/retry", async (c) => {
	try {
		const db = getDb();
		const webhookId = c.req.param("webhookId");

		const scope = await loadBillingScope(c);
		if (!scope) return c.json({ error: "Unauthorized" }, 401);
		const found = await findWebhook(db, scope, webhookId);
		if (!found?.canWrite) return c.json({ error: "Webhook log not found" }, 404);
		const { webhook } = found;

		if (!(await requeueWebhook(db, webhook, ["failed"], "Queued again from the admin dashboard"))) {
			return c.json(
				{
					error: isCleared(webhook)
						? "The content of this event was cleared after 90 days. Send it again from the payment provider."
						: webhook.status === "signature_failed"
							? "This event was never verified. Check the signing secret, then send it again from the payment provider."
							: `Only failed webhooks can be retried. Current status: ${webhook.status}`,
				},
				400,
			);
		}

		return c.json({
			success: true,
			webhookId: webhook.public_id,
			status: "queued",
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to retry webhook");
		return c.json({ error: "Failed to retry webhook" }, 500);
	}
});

// ---------------------------------------------------------------------------
// GET /refunds
// ---------------------------------------------------------------------------
billingRouter.get("/refunds", async (c) => {
	try {
		const scope = await loadBillingScope(c);
		if (!scope) return c.json({ error: "Unauthorized" }, 401);
		const db = getDb();
		const query = c.req.query();
		const { limit, offset } = parsePagination(query);
		const { startDate, endDate } = parseDateFilters(query);

		const { items, total } = await paymentTransactionQueries.findAll(db, {
			type: "refund",
			status: query["status"] || undefined,
			provider: query["provider"] || undefined,
			customer: query["customer"]?.trim() || undefined,
			appIds: scope.appIds,
			startDate,
			endDate,
			limit,
			offset,
		});

		const purchasesById = await purchasesFor(db, items);
		const refunds = items.map((tx) => formatRefund(tx, purchasesById.get(tx.purchase_id)));

		return c.json({
			refunds,
			pagination: { total: Number(total), limit, offset, hasMore: offset + limit < Number(total) },
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to fetch refunds");
		return c.json({ error: "Failed to fetch refunds" }, 500);
	}
});

// ---------------------------------------------------------------------------
// POST /refunds
// ---------------------------------------------------------------------------
const CreateRefundSchema = z.object({
	purchase_id: z.string().min(1),
	amount: z.number().int().positive(),
	reason: z.string().min(1).max(1000),
});

billingRouter.post("/refunds", requireTwoFactor, async (c) => {
	try {
		const db = getDb();
		const body = await c.req.json();
		const parsed = CreateRefundSchema.safeParse(body);

		if (!parsed.success) {
			return c.json({ error: "Invalid request", details: parsed.error.issues }, 400);
		}

		const { purchase_id, amount, reason } = parsed.data;

		// Look up purchase
		const scope = await loadBillingScope(c);
		if (!scope) return c.json({ error: "Unauthorized" }, 401);
		const purchase = await purchaseQueries.findByPublicId(db, purchase_id);
		if (!purchase || !scope.canWrite(purchase.app_id)) {
			return c.json({ error: "Purchase not found" }, 404);
		}

		const refundTx = await refundPurchase(db, purchase, { amountCents: amount, reason });

		return c.json({ refund: formatRefund(refundTx, formatPurchase(purchase)) }, 201);
	} catch (error) {
		if (error instanceof z.ZodError) {
			return c.json({ error: "Invalid request", details: error.issues }, 400);
		}
		if (error instanceof RefundError) return c.json({ error: error.message }, error.status);
		log.error({ err: serializeError(error as Error) }, "Failed to create refund");
		return c.json({ error: "Failed to create refund" }, 500);
	}
});
