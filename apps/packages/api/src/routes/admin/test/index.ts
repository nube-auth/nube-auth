/**
 * Payment Testing Playground Routes
 * Admin-only endpoints for testing payment flows without manual setup
 */
import { Hono } from "hono";
import { cleanupRoutes } from "./cleanup.ts";
import { initializeRoutes } from "./initialize.ts";
import { providerRoutes } from "./providers.ts";
import { simulateRoutes } from "./simulate-webhook.ts";
import { statusRoutes } from "./status.ts";

export const testRouter = new Hono();

testRouter.route("/", initializeRoutes);
testRouter.route("/", simulateRoutes);
testRouter.route("/", statusRoutes);
testRouter.route("/", cleanupRoutes);
testRouter.route("/", providerRoutes);
