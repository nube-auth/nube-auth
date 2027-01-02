/** /v1/payment: checkout, promo codes, refunds, and the webhooks payment providers send. */

import { createId, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { getDb, identityQueries, userQueries } from "../../db/index.ts";
import { serviceTokenMiddleware } from "../../middleware/app-credentials.ts";
import { getAuth } from "../../middleware/auth.ts";
import { createLogger } from "../../platform/logger.ts";
import { ensureLicenseForApp } from "../../utils/license.ts";
import { CheckoutSchema, startCheckout } from "./checkout.ts";
import { promoRoutes } from "./promo.ts";
import { refundRoutes } from "./refunds.ts";
import { MAX_WEBHOOK_BODY_BYTES, webhookRoutes } from "./webhooks.ts";

const log = createLogger("payment-routes");

export const paymentRoutes = new Hono();

// Anyone can post here, so the limit applies while the body arrives.
paymentRoutes.use(
	"/webhooks/*",
	bodyLimit({
		maxSize: MAX_WEBHOOK_BODY_BYTES,
		onError: (c) => c.json({ error: "Webhook body is too large" }, 413),
	}),
);
paymentRoutes.route("/webhooks", webhookRoutes);
paymentRoutes.route("/", promoRoutes);
paymentRoutes.route("/refunds", refundRoutes);

/** Answers with the checkout, or with why there is none. */
async function respond(c: Context, start: () => ReturnType<typeof startCheckout>) {
	try {
		const result = await start();
		if (result.ok) return c.json(result.body);
		return c.json({ error: result.error, ...(result.details ? { details: result.details } : {}) }, result.status);
	} catch (error) {
		if (error instanceof z.ZodError) return c.json({ error: "Invalid request", details: error.issues }, 400);
		log.error({ err: serializeError(error as Error) }, "Checkout creation failed");
		return c.json({ error: "Failed to create checkout session" }, 500);
	}
}

/**
 * POST /v1/payment/checkout — the signed-in user pays. Who pays always comes from the session, and a
 * provider's customer record can hold saved payment details, so neither can be chosen here.
 */
paymentRoutes.post("/checkout", (c) =>
	respond(c, async () => {
		const { user } = getAuth(c);
		const request = CheckoutSchema.parse(await c.req.json().catch(() => null));
		const email = z.string().email().parse(user.primary_email);
		return startCheckout({ payer: { id: user.id, public_id: user.public_id, email }, request });
	}),
);

const GuestSchema = CheckoutSchema.omit({ appId: true, quantity: true }).extend({
	email: z.string().email(),
	name: z.string().min(1).max(255),
});

/**
 * POST /v1/payment/checkout-guest — an app's backend starts a checkout for someone without a session.
 * Authenticated by the app's service token: the checkout is for that app, whatever the body names.
 */
paymentRoutes.post("/checkout-guest", serviceTokenMiddleware, (c) =>
	respond(c, async () => {
		const { email, name, ...rest } = GuestSchema.parse(await c.req.json().catch(() => null));
		const appId = c.get("serviceApp").publicId;
		const db = getDb();

		let user = await userQueries.findByEmail(db, email);
		if (!user) {
			user = await userQueries.create(db, { public_id: createId("user"), primary_email: email, name });
			await identityQueries.create(db, {
				public_id: createId("identity"),
				user_id: user.id,
				provider: "email",
				provider_user_id: email,
				email,
			});
		}
		await ensureLicenseForApp(db, user.id, appId);

		return startCheckout({
			payer: { id: user.id, public_id: user.public_id, email },
			request: { ...rest, appId, quantity: 1, metadata: { ...rest.metadata, source: "guest_checkout" } },
		});
	}),
);
