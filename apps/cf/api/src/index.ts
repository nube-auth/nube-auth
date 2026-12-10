import { app } from "./app.ts";
import { createDb } from "./db/client.ts";
import { handlers } from "./handlers.ts";
import { processDue } from "./jobs.ts";

export default {
	fetch: app.fetch,

	/** Every minute: retry failed jobs and run anything the immediate attempt did not finish. */
	async scheduled(controller, env) {
		const result = await processDue(env, createDb(env.DB), handlers, controller.scheduledTime);
		if (result.claimed > 0) console.log(JSON.stringify({ msg: "jobs tick", ...result }));
	},
} satisfies ExportedHandler<Env>;
