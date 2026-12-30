/**
 * Process Refund Worker
 *
 * Makes refunds in the background, with the same rules as the refund routes. The provider's refund
 * webhook then ends the license.
 */

import { RefundError, refundPurchase } from "@nube-auth/billing";
import { eq, getDb, purchases } from "@nube-auth/db";
import { QueueClient } from "@nube-auth/queue";
import { createLogger, serializeError } from "@nube-auth/shared";
import { type Job, UnrecoverableError, Worker } from "bullmq";

const log = createLogger("process-refund-worker");

export interface ProcessRefundJobData {
	purchaseId: number;
	refundAmount?: number; // Amount in cents, undefined = full refund
}

async function processRefundJob(job: Job<ProcessRefundJobData>): Promise<void> {
	const { purchaseId, refundAmount } = job.data;

	log.info(
		{
			jobId: job.id,
			purchaseId,
			refundAmount,
			isFullRefund: !refundAmount,
		},
		"Processing refund job",
	);

	const db = getDb();

	try {
		const purchase = await db.query.purchases.findFirst({ where: eq(purchases.id, purchaseId) });
		if (!purchase) throw new UnrecoverableError(`Purchase not found: ${purchaseId}`);

		const refund = await refundPurchase(db, purchase, { amountCents: refundAmount, reason: "customer_request" });
		log.info({ jobId: job.id, purchaseId, refundId: refund.public_id, status: refund.status }, "Refund processed");
	} catch (error) {
		log.error(
			{
				err: serializeError(error as Error),
				jobId: job.id,
				purchaseId,
			},
			"Failed to process refund",
		);
		// A refund that isn't allowed won't be allowed later either.
		if (error instanceof RefundError && error.status === 400) throw new UnrecoverableError(error.message);
		throw error; // Re-throw to trigger retry
	}
}

/**
 * Start the refund processing worker
 */
export function startProcessRefundWorker(): Worker {
	log.info("Starting PROCESS_REFUND worker");

	const queueClient = new QueueClient();

	const worker = new Worker("PROCESS_REFUND", processRefundJob, {
		connection: queueClient.getConnectionOptions(),
		concurrency: 5, // Process up to 5 refunds concurrently
		limiter: {
			max: 10, // Max 10 jobs
			duration: 1000, // Per second (rate limiting)
		},
	});

	worker.on("completed", (job) => {
		log.info(
			{
				jobId: job.id,
				purchaseId: job.data.purchaseId,
			},
			"Refund job completed",
		);
	});

	worker.on("failed", (job, err) => {
		log.error(
			{
				err,
				jobId: job?.id,
				purchaseId: job?.data.purchaseId,
				attempts: job?.attemptsMade,
			},
			"Refund job failed",
		);
	});

	worker.on("error", (err) => {
		log.error({ err }, "Refund worker error");
	});

	return worker;
}
