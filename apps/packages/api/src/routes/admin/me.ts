import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { createLogger } from "../../platform/logger.ts";

const log = createLogger("admin-me");
export const adminMeRouter = new Hono();

adminMeRouter.get("/me", async (c: Context) => {
	try {
		const userId = c.get("auth")?.userId;
		if (!userId) return c.json({ error: "Unauthorized" }, 401);

		const user = c.get("auth")?.user;
		if (!user) return c.json({ error: "User not found" }, 404);

		return c.json({
			id: user.public_id,
			email: user.primary_email,
			name: user.name,
			createdAt: user.created_at ? new Date(user.created_at).toISOString() : null,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get admin profile error");
		return c.json({ error: "Failed to get profile" }, 500);
	}
});
