// /v1/s2s/... — for a trusted backend that holds the app's service token (checked in app.ts).

import { createId, serializeError } from "@nube-auth/shared";
import { Hono } from "hono";
import { appQueries, appUserQueries, getDb, userQueries } from "../db/index.ts";
import { createLogger } from "../platform/logger.ts";

const log = createLogger("s2s-routes");

export const s2sRoutes = new Hono<{ Variables: { serviceApp: { publicId: string } } }>();

/** POST /v1/s2s/users/provision — find or create a user by email, as a user of the token's app */
s2sRoutes.post("/users/provision", async (c) => {
	try {
		const body = await c.req.json<{ email?: unknown; name?: string; avatarUrl?: string }>();
		if (!body.email || typeof body.email !== "string") {
			return c.json({ ok: false, error: "email is required" }, 400);
		}
		const db = getDb();
		const app = await appQueries.findByPublicId(db, c.get("serviceApp").publicId);
		if (!app) return c.json({ ok: false, error: "App not found" }, 404);

		let user = await userQueries.findByEmail(db, body.email);
		const created = !user;
		user ??= await userQueries.create(db, {
			public_id: createId("user"),
			primary_email: body.email.toLowerCase(),
			// The app vouches for this address, the user hasn't shown it is theirs. Signing in does that.
			primary_email_verified: false,
			name: body.name ?? null,
			avatar_url: body.avatarUrl ?? null,
		});
		await appUserQueries.upsert(db, app.id, user.id);
		return c.json({ ok: true, data: { userId: user.public_id } }, created ? 201 : 200);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Provision user error");
		return c.json({ ok: false, error: "Failed to provision user" }, 500);
	}
});
