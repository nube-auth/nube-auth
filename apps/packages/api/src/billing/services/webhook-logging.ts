/**
 * Webhook Logging Service
 *
 * Logs webhook events for debugging, idempotency, and audit trail.
 */

import { id, serializeError } from "@nube-auth/shared";
import { and, eq, getDb, inArray, webhook_logs } from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";

const log = createLogger("webhook-logging");

interface CreateWebhookLogParams {
	provider: string;
	eventType: string;
	eventId?: string;
	requestBody: unknown;
	requestHeaders?: Record<string, string>;
	signature?: string;
	ipAddress?: string;
	metadata?: Record<string, unknown>;
}

interface MarkCompletedParams {
	paymentTransactionId?: number;
	licenseId?: number;
	responseStatus?: number;
	responseBody?: unknown;
}

interface MarkProcessingStartedParams {
	eventType?: string;
	metadata?: Record<string, unknown>;
}

/**
 * The value kept in webhook_logs.event_id. (provider, event_id) is unique, and event IDs are only
 * unique within one payment account, so an event sent to an account's own URL carries that
 * account's config ID.
 */
export function scopedEventId(eventId: string, providerConfigPublicId?: string | null): string {
	return providerConfigPublicId ? `${providerConfigPublicId}:${eventId}` : eventId;
}

/** The provider's own event ID, without the config it was scoped to. */
export function providerEventId(stored: string | null): string | null {
	return stored?.replace(/^CFG[^:]*:/, "") ?? null;
}

export class WebhookLoggingService {
	private static async getProcessingDurationMs(webhookLogId: number, completedAt: Date): Promise<number | null> {
		const db = getDb();
		const existing = await db.query.webhook_logs.findFirst({
			where: and(eq(webhook_logs.id, webhookLogId)),
			columns: { processing_started_at: true },
		});

		const startedAt = existing?.processing_started_at;
		if (!startedAt) return null;

		return Math.max(0, completedAt.getTime() - startedAt.getTime());
	}

	static async createWebhookLog(params: CreateWebhookLogParams): Promise<number> {
		try {
			const db = getDb();
			const [record] = await db
				.insert(webhook_logs)
				.values({
					public_id: id.webhookLog(),
					provider: params.provider,
					event_type: params.eventType,
					event_id: params.eventId ?? null,
					request_body: params.requestBody,
					request_headers: params.requestHeaders ?? null,
					signature: params.signature ?? null,
					ip_address: params.ipAddress ?? null,
					status: "not_started",
					metadata: params.metadata ?? null,
				})
				.onConflictDoNothing({
					target: [webhook_logs.provider, webhook_logs.event_id],
				})
				.returning({ id: webhook_logs.id });

			if (record?.id) return record.id;

			if (params.eventId) {
				const existing = await db.query.webhook_logs.findFirst({
					where: and(eq(webhook_logs.provider, params.provider), eq(webhook_logs.event_id, params.eventId)),
					columns: { id: true },
				});
				if (existing?.id) return existing.id;
			}

			return 0;
		} catch (error) {
			log.error({ err: serializeError(error as Error) }, "Failed to create webhook log");
			return 0;
		}
	}

	/** Whether this payment account's event was already handled, whichever webhook URL it came to. */
	static async isEventProcessed(provider: string, eventId: string, configPublicId: string): Promise<boolean> {
		if (!eventId) return false;

		try {
			const scoped = scopedEventId(eventId, configPublicId);
			const handled = await getDb()
				.select({ event_id: webhook_logs.event_id, metadata: webhook_logs.metadata })
				.from(webhook_logs)
				.where(
					and(
						eq(webhook_logs.provider, provider),
						inArray(webhook_logs.event_id, [eventId, scoped]),
						eq(webhook_logs.status, "completed"),
					),
				);
			return handled.some(
				(row) =>
					row.event_id === scoped ||
					(row.metadata as { providerConfigId?: string } | null)?.providerConfigId === configPublicId,
			);
		} catch (error) {
			log.error({ err: serializeError(error as Error) }, "Failed to check event idempotency");
			return false;
		}
	}

	static async markPicked(webhookLogId: number): Promise<boolean> {
		if (!webhookLogId) return true;

		try {
			const db = getDb();
			const now = new Date();
			await db
				.update(webhook_logs)
				.set({
					status: "picked",
					updated_at: now,
				})
				.where(eq(webhook_logs.id, webhookLogId));
			return true;
		} catch (error) {
			log.error({ err: serializeError(error as Error) }, "Failed to mark webhook as picked");
			return false;
		}
	}

	static async markProcessingStarted(webhookLogId: number, params?: MarkProcessingStartedParams): Promise<boolean> {
		if (!webhookLogId) return true;

		try {
			const db = getDb();
			const now = new Date();
			const updateData: Record<string, unknown> = {
				status: "processing",
				processing_started_at: now,
				updated_at: now,
			};

			if (params?.eventType) updateData["event_type"] = params.eventType;
			if (params?.metadata) updateData["metadata"] = params.metadata;

			await db
				.update(webhook_logs)
				.set(updateData as any)
				.where(eq(webhook_logs.id, webhookLogId));
			return true;
		} catch (error) {
			log.error({ err: serializeError(error as Error) }, "Failed to mark processing started");
			return false;
		}
	}

	static async markProcessingCompleted(webhookLogId: number, params?: MarkCompletedParams): Promise<boolean> {
		if (!webhookLogId) return true;

		try {
			const db = getDb();
			const now = new Date();
			const processingDurationMs = await WebhookLoggingService.getProcessingDurationMs(webhookLogId, now);
			await db
				.update(webhook_logs)
				.set({
					status: "completed",
					processing_completed_at: now,
					processing_duration_ms: processingDurationMs,
					payment_transaction_id: params?.paymentTransactionId ?? null,
					license_id: params?.licenseId ?? null,
					response_status: params?.responseStatus ?? null,
					response_body: params?.responseBody ?? null,
					updated_at: now,
				})
				.where(eq(webhook_logs.id, webhookLogId));
			return true;
		} catch (error) {
			log.error({ err: serializeError(error as Error) }, "Failed to mark processing completed");
			return false;
		}
	}

	static async markProcessingFailed(
		webhookLogId: number,
		errorMessage: string,
		errorStack?: string,
	): Promise<boolean> {
		if (!webhookLogId) return true;

		try {
			const db = getDb();
			const now = new Date();
			const processingDurationMs = await WebhookLoggingService.getProcessingDurationMs(webhookLogId, now);
			await db
				.update(webhook_logs)
				.set({
					status: "failed",
					processing_completed_at: now,
					processing_duration_ms: processingDurationMs,
					error_message: errorMessage,
					error_stack: errorStack ?? null,
					updated_at: now,
				})
				.where(eq(webhook_logs.id, webhookLogId));
			return true;
		} catch (error) {
			log.error({ err: serializeError(error as Error) }, "Failed to mark processing failed");
			return false;
		}
	}

	static async markSignatureFailed(webhookLogId: number, errorMessage: string): Promise<boolean> {
		if (!webhookLogId) return true;

		try {
			const db = getDb();
			const now = new Date();
			const processingDurationMs = await WebhookLoggingService.getProcessingDurationMs(webhookLogId, now);
			await db
				.update(webhook_logs)
				.set({
					status: "signature_failed",
					processing_completed_at: now,
					processing_duration_ms: processingDurationMs,
					error_message: errorMessage,
					updated_at: now,
				})
				.where(eq(webhook_logs.id, webhookLogId));
			return true;
		} catch (error) {
			log.error({ err: serializeError(error as Error) }, "Failed to mark signature failed");
			return false;
		}
	}

	static async markSkipped(webhookLogId: number, note: string): Promise<boolean> {
		if (!webhookLogId) return true;

		try {
			const db = getDb();
			const now = new Date();
			const processingDurationMs = await WebhookLoggingService.getProcessingDurationMs(webhookLogId, now);
			await db
				.update(webhook_logs)
				.set({
					status: "skipped",
					processing_completed_at: now,
					processing_duration_ms: processingDurationMs,
					notes: note,
					updated_at: now,
				})
				.where(eq(webhook_logs.id, webhookLogId));
			return true;
		} catch (error) {
			log.error({ err: serializeError(error as Error) }, "Failed to mark webhook skipped");
			return false;
		}
	}
}
