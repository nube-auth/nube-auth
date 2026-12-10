import { sendTemplateEmail, type TemplateEmail } from "./email.ts";
import type { JobHandlers } from "./jobs.ts";
import { deliverWebhook, fanOutWebhookEvent } from "./platform/outbound-webhooks.ts";

export const handlers: JobHandlers = {
	"email.send": async (env, job) => {
		const message = job.payload as unknown as TemplateEmail;
		await sendTemplateEmail(env, message);
		// Keep a record of the send, but not the code or link it carried.
		return { to: message.to, templateSlug: message.templateSlug };
	},
	"webhook.outbound": fanOutWebhookEvent,
	"webhook.deliver": deliverWebhook,
	"plan.sync": async (_env, job) => {
		// Payment providers are configured through admin routes that arrive with the billing port,
		// so no plan has anything to sync yet. The handler is replaced there.
		console.log(JSON.stringify({ msg: "plan sync skipped: no providers ported", planId: job.payload.planId }));
		return undefined;
	},
	"stripe.event": async (_env, job) => {
		// Spike only: the real processing arrives with the billing port.
		console.log(
			JSON.stringify({ msg: "stripe event processed", eventId: job.payload.eventId, type: job.payload.type }),
		);
		return undefined;
	},
};
