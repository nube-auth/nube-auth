import { Hono } from "hono";
import { codeRoutes } from "./codes.ts";
import { providerRefRoutes } from "./provider-refs.ts";
import { recordRoutes } from "./record.ts";
import { redemptionRoutes } from "./redemptions.ts";

export const promotionsRouter = new Hono();

promotionsRouter.route("/", recordRoutes);
promotionsRouter.route("/", codeRoutes);
promotionsRouter.route("/", providerRefRoutes);
promotionsRouter.route("/", redemptionRoutes);
