import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { ADMIN_INACTIVITY_TIMEOUT } from "../../config/constants.ts";
import { env } from "../../config/env.ts";
import { getDb, userQueries } from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";
import { isTwoFactorOn } from "../../platform/two-factor.ts";
import { myInvitationsRouter } from "./my-invitations.ts";
import { twoFactorRouter } from "./two-factor.ts";

const log = createLogger("admin-me");
export const adminMeRouter = new Hono();

adminMeRouter.route("/me/two-factor", twoFactorRouter);
adminMeRouter.route("/me/invitations", myInvitationsRouter);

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
			paymentPlayground: env.ENABLE_PAYMENT_PLAYGROUND,
			twoFactor: await isTwoFactorOn(user.id),
			/** What is left before the next sign-in, and how long without a request ends it sooner. */
			session: {
				endsInSeconds: Math.floor(((c.get("auth")?.endsAt ?? 0) - Date.now()) / 1000),
				idleSeconds: ADMIN_INACTIVITY_TIMEOUT,
			},
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get admin profile error");
		return c.json({ error: "Failed to get profile" }, 500);
	}
});

const UpdateMeSchema = z.object({ name: z.string().trim().min(1).max(255) });

adminMeRouter.patch("/me", async (c: Context) => {
	try {
		const user = c.get("auth")?.user;
		if (!user) return c.json({ error: "Unauthorized" }, 401);
		const body = UpdateMeSchema.safeParse(await c.req.json().catch(() => null));
		if (!body.success) return c.json({ error: "Invalid request", details: body.error.issues }, 400);

		await userQueries.update(getDb(), user.id, body.data);
		return c.json({ id: user.public_id, email: user.primary_email, name: body.data.name });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Update admin profile error");
		return c.json({ error: "Failed to update profile" }, 500);
	}
});
