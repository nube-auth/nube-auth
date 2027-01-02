// Ported from apps/services/core/src/routes/v1/admin/index.ts, with every route group mounted.

import { Hono } from "hono";
import { env } from "../../config/env.ts";
import { enforceAdminAccess } from "../../middleware/admin-access.ts";
import { appsRouter } from "./apps/index.ts";
import { billingRouter } from "./billing.ts";
import { globalLicensesRouter } from "./global-licenses.ts";
import { licenseManagementRouter } from "./license-management.ts";
import { adminMeRouter } from "./me.ts";
import { membersRouter } from "./members.ts";
import { plansRouter } from "./plans.ts";
import { projectsRouter } from "./projects.ts";
import { promotionsRouter } from "./promotions/index.ts";
import { providersRouter } from "./providers.ts";
import routingRulesRouter from "./routing-rules.ts";
import { statsRouter } from "./stats.ts";
import { subscriptionsRouter } from "./subscriptions.ts";
import { testRouter } from "./test/index.ts";
import { webhooksRouter } from "./webhooks/index.ts";

const router = new Hono();

router.use("*", enforceAdminAccess);

router.route("/", adminMeRouter);

router.route("/projects", statsRouter);
router.route("/projects", projectsRouter);
router.route("/projects", appsRouter);
router.route("/projects", membersRouter);
router.route("/providers", providersRouter);
router.route("/routing-rules", routingRulesRouter);

router.route("/billing", billingRouter);
router.route("/licenses", globalLicensesRouter);

// App-scoped routes
router.route("/apps/:appId/plans", plansRouter);
router.route("/apps/:appId/licenses", licenseManagementRouter);
router.route("/apps/:appId/subscriptions", subscriptionsRouter);
router.route("/apps/:appId/promotions", promotionsRouter);
router.route("/apps/:appId/webhooks", webhooksRouter);

// Project-scoped app routes (for frontend compatibility)
router.route("/projects/:projectId/apps/:appId/plans", plansRouter);
router.route("/projects/:projectId/apps/:appId/licenses", licenseManagementRouter);
router.route("/projects/:projectId/apps/:appId/subscriptions", subscriptionsRouter);

if (env.ENABLE_PAYMENT_PLAYGROUND) {
	router.route("/test", testRouter);
}

export const adminRoutes = router;
