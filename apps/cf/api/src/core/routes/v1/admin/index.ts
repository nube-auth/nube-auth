// Ported from apps/services/core/src/routes/v1/admin/index.ts. Mounted so far: projects, apps,
// members, stats, plans, licenses, subscriptions and webhooks. Promotions, providers, routing
// rules, billing and the payment playground arrive with the billing port.

import { Hono } from "hono";
import { enforceAdminAccess } from "../../../middleware/admin-access.js";
import { appsRouter } from "./apps/index.js";
import { globalLicensesRouter } from "./global-licenses.js";
import { licenseManagementRouter } from "./license-management.js";
import { adminMeRouter } from "./me.js";
import { membersRouter } from "./members.js";
import { plansRouter } from "./plans.js";
import { projectsRouter } from "./projects.js";
import { statsRouter } from "./stats.js";
import { subscriptionsRouter } from "./subscriptions.js";
import { webhooksRouter } from "./webhooks/index.js";

const router = new Hono();

router.use("*", enforceAdminAccess);

router.route("/", adminMeRouter);

router.route("/projects", statsRouter);
router.route("/projects", projectsRouter);
router.route("/projects", appsRouter);
router.route("/projects", membersRouter);

router.route("/licenses", globalLicensesRouter);

// App-scoped routes
router.route("/apps/:appId/plans", plansRouter);
router.route("/apps/:appId/licenses", licenseManagementRouter);
router.route("/apps/:appId/subscriptions", subscriptionsRouter);
router.route("/apps/:appId/webhooks", webhooksRouter);

// Project-scoped app routes (for frontend compatibility)
router.route("/projects/:projectId/apps/:appId/plans", plansRouter);
router.route("/projects/:projectId/apps/:appId/licenses", licenseManagementRouter);
router.route("/projects/:projectId/apps/:appId/subscriptions", subscriptionsRouter);

export const adminRoutes = router;
