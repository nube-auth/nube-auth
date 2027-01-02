import { serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { activationQueries, appQueries, getDb, licenseQueries, planQueries, priceQueries } from "../db/index.ts";
import { getAuth } from "../middleware/auth.ts";
import { createLogger } from "../platform/logger.ts";
import { requiredParam } from "../utils/route-param.ts";

const log = createLogger("license-routes");
export const licenseRoutes = new Hono();

/**
 * GET /v1/license/check?licenseId=&appId=&deviceId= — is this license good, and for which plan?
 * The license id is only a lookup key: plan and features come from here, never from the caller.
 */
licenseRoutes.get("/check", async (c: Context) => {
	const licensePublicId = c.req.query("licenseId");
	const appPublicId = c.req.query("appId");
	const deviceId = c.req.query("deviceId");

	if (!licensePublicId || !appPublicId || !deviceId) {
		return c.json({ valid: false, reason: "missing_params" }, 400);
	}

	try {
		const db = getDb();

		const app = await appQueries.findByPublicId(db, appPublicId);
		if (!app) return c.json({ valid: false, reason: "app_not_found" });

		const license = await licenseQueries.findByPublicId(db, licensePublicId);
		if (!license) return c.json({ valid: false, reason: "license_not_found" });

		// Verify this license belongs to the claimed app (prevent cross-app probing)
		if (license.app_id !== app.id) return c.json({ valid: false, reason: "app_mismatch" });

		const now = new Date();
		const isExpired = license.valid_until && new Date(license.valid_until) < now;
		if (isExpired || license.status === "expired") {
			return c.json({ valid: false, reason: "expired" });
		}
		if (license.status === "canceled") {
			return c.json({ valid: false, reason: "canceled" });
		}
		if (license.status === "suspended") {
			return c.json({ valid: false, reason: "suspended" });
		}
		if (license.status !== "active" && license.status !== "trialing") {
			return c.json({ valid: false, reason: license.status });
		}

		// Update last_seen_at on the matching device activation (best-effort)
		try {
			const activation = await activationQueries.findByLicenseAndDevice(db, license.id, deviceId);
			if (activation) {
				await activationQueries.updateLastSeen(db, activation.id);
			}
		} catch {
			// Non-fatal — don't fail the entire check if heartbeat fails
		}

		const plan = await planQueries.findByInternalId_(db, license.plan_id);

		log.info(
			{ licenseId: licensePublicId.substring(0, 12), appId: appPublicId, plan: plan?.slug },
			"License check OK",
		);

		return c.json({
			valid: true,
			license: {
				licenseId: license.public_id,
				plan: plan ? { slug: plan.slug, name: plan.name, features: plan.features } : null,
				validUntil: license.valid_until ? new Date(license.valid_until).toISOString() : null,
			},
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "License check error");
		return c.json({ valid: false, reason: "internal_error" }, 500);
	}
});

/** GET /v1/license/:appId — the signed-in user's license in this app */
licenseRoutes.get("/:appId", async (c: Context) => {
	const { user } = getAuth(c);
	const appId = requiredParam(c, "appId");
	try {
		const db = getDb();
		const app = await appQueries.findByPublicId(db, appId);
		if (!app) return c.json({ error: "Not found" }, 404);

		const license = await licenseQueries.findByUserAndApp(db, user.id, app.id);
		if (!license) return c.json({ error: "License not found" }, 404);

		const price = license.price_id ? await priceQueries.findByInternalId_(db, license.price_id) : null;
		const plan = price
			? await planQueries.findByInternalId_(db, price.plan_id)
			: await planQueries.findByInternalId_(db, license.plan_id);

		return c.json({
			licenseId: license.public_id,
			appId: app.public_id,
			status: license.status,
			source: license.source ?? null,
			maxActivations: license.max_activations ?? null,
			validFrom: Math.floor(license.created_at.getTime() / 1000),
			validUntil: license.valid_until ? Math.floor(new Date(license.valid_until).getTime() / 1000) : null,
			plan: plan
				? {
						planId: plan.public_id,
						slug: plan.slug,
						name: plan.name,
						features: (plan.features as Record<string, unknown>) ?? {},
					}
				: null,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "License for-user error");
		return c.json({ error: "Failed to get license" }, 500);
	}
});
