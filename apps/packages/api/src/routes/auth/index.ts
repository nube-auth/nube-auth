import { Hono } from "hono";
import { loginRoutes } from "./login.ts";
import { oauthRoutes } from "./oauth.ts";
import { sessionRoutes } from "./sessions.ts";

export const authRoutes = new Hono();

authRoutes.route("/", oauthRoutes);
authRoutes.route("/", loginRoutes);
authRoutes.route("/", sessionRoutes);
