import { app } from "./app.ts";
import { createDb } from "./db/client.ts";
import { gatewayApp } from "./gateway/index.ts";
import { handlers } from "./handlers.ts";
import { processDue } from "./jobs.ts";
import { purgeExpiredSessions } from "./platform/app-sessions.ts";
import { purgeExpiredCodes } from "./platform/one-time-codes.ts";
import { purgeExpiredCounters } from "./platform/rate-limit.ts";

/** Paths served by the provider-webhook app; every other request goes through the gateway. */
const WEBHOOK_PATHS = new Set(["/v1/webhooks/stripe"]);

export default {
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		const { pathname } = new URL(request.url);
		return WEBHOOK_PATHS.has(pathname) ? app.fetch(request, env, ctx) : gatewayApp.fetch(request, env, ctx);
	},

	/**
	 * Every minute: retry failed jobs and run anything the immediate attempt did not finish, then
	 * delete expired sessions, single-use codes and rate-limit windows (Redis expired them itself).
	 */
	async scheduled(controller, env) {
		const result = await processDue(env, createDb(env.DB), handlers, controller.scheduledTime);
		if (result.claimed > 0) console.log(JSON.stringify({ msg: "jobs tick", ...result }));

		const now = new Date(controller.scheduledTime);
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
