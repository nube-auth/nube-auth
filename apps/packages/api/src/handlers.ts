import { processWebhook, WebhookLoggingService } from "./billing/index.ts";
import { syncPlanToProviders } from "./billing/jobs/sync-plan.ts";
import { sendTemplateEmail, type TemplateEmail } from "./email.ts";
import type { ProcessWebhookJobData } from "./platform/background.ts";
import type { JobHandlers } from "./platform/jobs.ts";
import { deliverWebhook, fanOutWebhookEvent } from "./platform/outbound-webhooks.ts";

export const handlers: JobHandlers = {
	"email.send": async (job) => {
		const message = job.payload as unknown as TemplateEmail;
		await sendTemplateEmail(message);
		// Keep a record of the send, but not the code or link it carried.
		return { to: message.to, templateSlug: message.templateSlug };
	},
	"webhook.outbound": fanOutWebhookEvent,
	"webhook.deliver": deliverWebhook,
	"plan.sync": async (job) => {
		const planId = String(job.payload.planId);
		const result = await syncPlanToProviders({
			planId,
			reconcileStatus: job.payload.reconcileStatus === true,
			statusPriceId: typeof job.payload.statusPriceId === "string" ? job.payload.statusPriceId : undefined,
		});
		return { planId, synced: result.synced.map((s) => s.provider) };
	},
	"billing.webhook": async (job) => {
		const data = job.payload as unknown as ProcessWebhookJobData;
		if (data.webhookLogId != null) await WebhookLoggingService.markPicked(data.webhookLogId);
		const ok = await processWebhook({
			provider: data.provider,
			rawBody: data.rawBody,
			signature: data.signature,
			ipAddress: data.ipAddress,
			...(data.webhookLogId != null ? { webhookLogId: data.webhookLogId } : {}),
			...(data.providerConfigPublicId ? { providerConfigPublicId: data.providerConfigPublicId } : {}),
		});
		// processWebhook has already written the outcome to the webhook log.
		if (!ok) throw new Error("Webhook processing returned false");
		return { provider: data.provider, webhookLogId: data.webhookLogId ?? null };
	},
};
