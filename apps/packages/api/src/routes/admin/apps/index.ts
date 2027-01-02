import { Hono } from "hono";
import { credentialRoutes } from "./credentials.ts";
import { recordRoutes } from "./record.ts";
import { userRoutes } from "./users.ts";

export const appsRouter = new Hono();

appsRouter.route("/", recordRoutes);
appsRouter.route("/", userRoutes);
appsRouter.route("/", credentialRoutes);
