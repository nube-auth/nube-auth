import { app } from "@nube-auth/api/app.ts";
import { expireLicenses } from "@nube-auth/api/billing/jobs/expire-licenses.ts";
import { rescueDue, rescueWebhookLogs } from "@nube-auth/api/billing/jobs/webhook-rescue.ts";
import { clearOldWebhookContent } from "@nube-auth/api/billing/services/webhook-logging.ts";
import { handlers } from "@nube-auth/api/handlers.ts";
import { purgeExpiredSessions } from "@nube-auth/api/platform/app-sessions.ts";
import { purgeExpiredCodes } from "@nube-auth/api/platform/one-time-codes.ts";
import { createDb } from "@nube-auth/api/runtime/cloudflare/db.ts";
import { processDue, purgeOldJobs } from "@nube-auth/api/runtime/cloudflare/jobs.ts";
import { purgeExpiredCounters } from "@nube-auth/api/runtime/cloudflare/rate-limit.ts";

export default {
	/** Every request goes through the gateway, provider webhooks included (/v1/payment/webhooks). */
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		return app.fetch(request, env, ctx);
	},

	/**
	 * Every minute: retry failed jobs and run anything the immediate attempt did not finish, then
	 * delete old jobs and expired sessions, single-use codes and rate-limit windows.
	 * Every ten minutes it also rescues stuck provider webhooks and expires licenses, and once a day it
	 * clears the content of provider webhooks older than 90 days.
	 */
	async scheduled(controller, env) {
		const db = createDb(env.DB);
		const result = await processDue(db, handlers, controller.scheduledTime);
		if (result.claimed > 0) console.log(JSON.stringify({ msg: "jobs tick", ...result }));

		const now = new Date(controller.scheduledTime);
		// Provider webhooks stuck in their log (for example after a failed run) are queued again.
		if (rescueDue(controller.scheduledTime)) {
			await rescueWebhookLogs();
			await expireLicenses(now);
		}
		const purged = await Promise.allSettled([
			purgeExpiredSessions(now),
			purgeExpiredCodes(now),
			purgeExpiredCounters(now.getTime()),
			purgeOldJobs(db, now),
			// Once a day: it reads every old event, and D1 counts the rows.
			...(now.getUTCHours() === 3 && now.getUTCMinutes() === 0 ? [clearOldWebhookContent(now)] : []),
		]);
		for (const outcome of purged) {
			if (outcome.status === "rejected") {
				console.error(JSON.stringify({ msg: "purge failed", error: String(outcome.reason) }));
			}
		}
	},
} satisfies ExportedHandler<Env>;
