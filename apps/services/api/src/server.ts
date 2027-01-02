// The API as a Node server.

import { serve } from "@hono/node-server";
import { app } from "@nube-auth/api/app.ts";
import { backgroundSettled } from "@nube-auth/api/runtime/node/context.ts";
import { closeDb } from "@nube-auth/api/runtime/node/db.ts";
import { closeQueues } from "@nube-auth/api/runtime/node/jobs.ts";
import { closeRedis } from "@nube-auth/api/runtime/node/redis.ts";
import { onShutdown } from "./shutdown.ts";

const port = Number(process.env["PORT"] ?? 8080);
const server = serve({ fetch: app.fetch, port }, () => console.log(JSON.stringify({ msg: "api listening", port })));

onShutdown(async () => {
	await new Promise((resolve) => server.close(resolve));
	await backgroundSettled();
	await closeQueues();
	await closeRedis();
	await closeDb();
});
