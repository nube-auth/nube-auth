// Core's Hono app, ported from apps/services/core/src/index.ts.
//
// In the Worker, core is not a server and has no public route: the gateway calls it in-process
// through platform/core-bridge.ts. That is why the S2S token check, CORS and the readiness
// endpoints are gone.

import { serializeError } from "@nube-auth/shared";
import { Hono } from "hono";
import { createLogger } from "../platform/logger.ts";
import { errorHandler } from "./middleware/error";
import { httpLogger, requestIdMiddleware } from "./middleware/logger";
import { adminRoutes } from "./routes/v1/admin";
import { authRoutes } from "./routes/v1/auth";
import { billingRoutes } from "./routes/v1/billing";
import { edgeRoutes } from "./routes/v1/edge";
import { emailRoutes } from "./routes/v1/email";
import { licenseRoutes } from "./routes/v1/license";
import { subscriptionRoutes } from "./routes/v1/subscription";

const log = createLogger("core");

export const coreApp = new Hono();

coreApp.use("*", httpLogger(log));
coreApp.use("*", requestIdMiddleware);

coreApp.route("/v1/admin", adminRoutes);
coreApp.route("/v1/auth", authRoutes);
coreApp.route("/v1/billing", billingRoutes);
coreApp.route("/v1/email", emailRoutes);
coreApp.route("/v1/edge", edgeRoutes);
coreApp.route("/v1/license", licenseRoutes);
coreApp.route("/v1/subscription", subscriptionRoutes);

coreApp.onError((err, c) => {
	log.error({ err: serializeError(err), path: c.req.path }, "Unhandled error");
	return errorHandler(err, c);
});
