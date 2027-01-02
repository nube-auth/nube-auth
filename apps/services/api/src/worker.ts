// Background jobs: emails, provider webhooks, outbound webhooks and plan sync. Run as many as needed.

import { expireLicenses } from "@nube-auth/api/billing/jobs/expire-licenses.ts";
import { rescueWebhookLogs } from "@nube-auth/api/billing/jobs/webhook-rescue.ts";
import { clearOldWebhookContent } from "@nube-auth/api/billing/services/webhook-logging.ts";
import { handlers } from "@nube-auth/api/handlers.ts";
import { purgeExpiredSessions } from "@nube-auth/api/platform/app-sessions.ts";
import { purgeExpiredCodes } from "@nube-auth/api/platform/one-time-codes.ts";
import { closeDb } from "@nube-auth/api/runtime/node/db.ts";
import { closeQueues, startSchedule, startWorkers } from "@nube-auth/api/runtime/node/jobs.ts";
import { closeRedis } from "@nube-auth/api/runtime/node/redis.ts";
import { onShutdown } from "./shutdown.ts";

const TEN_MINUTES = 10 * 60_000;

const workers = startWorkers(handlers);
// Redis expires old jobs and rate limits by itself; these live in Postgres.
const upkeep = await startSchedule("upkeep", TEN_MINUTES, async () => {
	await rescueWebhookLogs();
	await expireLicenses();
	await purgeExpiredSessions();
	await purgeExpiredCodes();
	await clearOldWebhookContent();
});
console.log(JSON.stringify({ msg: "worker running", jobs: Object.keys(handlers) }));

onShutdown(async () => {
	await Promise.all([workers.close(), upkeep.close()]);
	await closeQueues();
	await closeRedis();
	await closeDb();
});
