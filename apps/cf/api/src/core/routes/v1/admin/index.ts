// Ported from apps/services/core/src/routes/v1/admin/index.ts. This slice mounts the project,
// app, member and stats routers. Plans, licenses, subscriptions, promotions, webhooks, providers,
// routing rules, billing and the payment playground arrive with later slices.

import { Hono } from "hono";
import { enforceAdminAccess } from "../../../middleware/admin-access.js";
import { appsRouter } from "./apps/index.js";
import { adminMeRouter } from "./me.js";
import { membersRouter } from "./members.js";
import { projectsRouter } from "./projects.js";
import { statsRouter } from "./stats.js";

const router = new Hono();

router.use("*", enforceAdminAccess);

router.route("/", adminMeRouter);

router.route("/projects", statsRouter);
router.route("/projects", projectsRouter);
router.route("/projects", appsRouter);
router.route("/projects", membersRouter);

export const adminRoutes = router;
