import { createId, serializeError } from "@nube-auth/shared";
import { appQueries, type Database, licenseQueries, planQueries, priceQueries } from "../db/index.ts";
import { createLogger } from "../platform/logger.ts";

const log = createLogger("license-utils");

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A license's status right now. The stored one turns to "expired" only when the next upkeep runs
 * (billing/jobs/expire-licenses.ts), so anything that decides about access asks this instead.
 */
export function licenseStatus(license: { status: string; valid_until: Date | null }): string {
	const over = license.valid_until !== null && license.valid_until <= new Date();
	return over && ["active", "trialing"].includes(license.status) ? "expired" : license.status;
}

export const isLicenseLive = (license: { status: string; valid_until: Date | null }): boolean =>
	["active", "trialing"].includes(licenseStatus(license));

/**
 * Auto-provision a license for a user on their first login to an app.
 * Uses the app's defaultPlanId from plan_settings JSONB.
 * No-op if the user already has a license, or if the app has no default plan.
 */
export async function ensureLicenseForApp(db: Database, userId: number, appPublicId?: string): Promise<void> {
	if (!appPublicId) return;

	try {
		const app = await appQueries.findByPublicId(db, appPublicId);
		if (!app) return;

		if (app.licensing_required === false) return;

		const existing = await licenseQueries.findByUserAndApp(db, userId, app.id);
		if (existing) return;

		const existingAny = await licenseQueries.findAnyByUserAndApp(db, userId, app.id);

		if (!app.default_plan_id) {
			log.warn({ appId: appPublicId }, "Auto-license skipped: default plan is not set");
			return;
		}

		const plan = await planQueries.findByInternalId_(db, app.default_plan_id);
		if (!plan || plan.app_id !== app.id || plan.status !== "active" || plan.deleted_at) {
			log.warn(
				{ appId: appPublicId, planId: app.default_plan_id },
				"Auto-license skipped: default plan invalid or inactive",
			);
			return;
		}

		const now = new Date();
		let validUntil: Date | null = null;

		const activePrices = await priceQueries.findActiveByPlanId(db, plan.id);
		const defaultPrice = activePrices[0] ?? null;

		if (defaultPrice?.trial_enabled && defaultPrice.trial_days) {
			validUntil = new Date(now.getTime() + defaultPrice.trial_days * ONE_DAY_MS);
		} else if (defaultPrice?.duration_days) {
			validUntil = new Date(now.getTime() + defaultPrice.duration_days * ONE_DAY_MS);
		}

		if (existingAny) {
			await licenseQueries.update(db, existingAny.id, {
				plan_id: plan.id,
				price_id: null,
				status: "active",
				valid_until: validUntil,
				source: "auto_free",
				max_activations: null,
				metadata: null,
				deleted_at: null,
				updated_at: now,
			});
		} else {
			await licenseQueries.create(db, {
				public_id: createId("license"),
				user_id: userId,
				app_id: app.id,
				plan_id: plan.id,
				status: "active",
				valid_until: validUntil,
				created_at: now,
				updated_at: now,
			});
		}

		log.info({ appId: appPublicId, userId, planId: plan.public_id }, "Auto-license created");
	} catch (licenseError) {
		log.error({ appId: appPublicId, err: serializeError(licenseError as Error) }, "Auto-license creation failed");
	}
}
