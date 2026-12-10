import { rescueDue, rescueWebhookLogs } from "./billing/jobs/webhook-rescue.ts";
import { createDb } from "./db/client.ts";
import { gatewayApp } from "./gateway/index.ts";
import { handlers } from "./handlers.ts";
import { processDue } from "./jobs.ts";
import { purgeExpiredSessions } from "./platform/app-sessions.ts";
import { purgeExpiredCodes } from "./platform/one-time-codes.ts";
import { purgeExpiredCounters } from "./platform/rate-limit.ts";

export default {
	/** Every request goes through the gateway, provider webhooks included (/v1/payment/webhooks). */
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		return gatewayApp.fetch(request, env, ctx);
	},

	/**
	 * Every minute: retry failed jobs and run anything the immediate attempt did not finish, then
	 * delete expired sessions, single-use codes and rate-limit windows (Redis expired them itself).
	 * Every ten minutes it also rescues stuck provider webhooks.
	 */
	async scheduled(controller, env) {
		const result = await processDue(env, createDb(env.DB), handlers, controller.scheduledTime);
		if (result.claimed > 0) console.log(JSON.stringify({ msg: "jobs tick", ...result }));

		const now = new Date(controller.scheduledTime);
		// Provider webhooks stuck in their log (for example after a failed run) are queued again.
		if (rescueDue(controller.scheduledTime)) await rescueWebhookLogs();
		const purged = await Promise.allSettled([
			purgeExpiredSessions(now),
			purgeExpiredCodes(now),
			purgeExpiredCounters(now.getTime()),
		]);
		for (const outcome of purged) {
			if (outcome.status === "rejected") {
				console.error(JSON.stringify({ msg: "purge failed", error: String(outcome.reason) }));
			}
		}
	},
} satisfies ExportedHandler<Env>;
