import { createId, serializeError } from "@nube-auth/shared";
import {
	and,
	getDb,
	inArray,
	isNull,
	licenseHistoryQueries,
	licenses,
	lte,
	planQueries,
	userQueries,
} from "../../db/index.ts";
import { createLogger } from "../../platform/logger.ts";
import { fireWebhookEvent } from "../../platform/outbound-webhooks.ts";

const log = createLogger("expire-licenses");

/** Each one takes a few queries, and a Worker may make only so many. The rest wait for the next run. */
const BATCH_SIZE = 50;

/** Marks licenses whose time is over as expired, and tells their apps. */
export async function expireLicenses(now = new Date()): Promise<void> {
	const db = getDb();
	const over = and(
		inArray(licenses.status, ["active", "trialing"]),
		lte(licenses.valid_until, now),
		isNull(licenses.deleted_at),
	);
	try {
		const due = db.select({ id: licenses.id }).from(licenses).where(over).limit(BATCH_SIZE);
		const expired = await db
			.update(licenses)
			.set({ status: "expired", updated_at: now })
			// Checked again with the update, in case a renewal has come in between.
			.where(and(inArray(licenses.id, due), over))
			.returning();

		for (const license of expired) {
			await licenseHistoryQueries.create(db, {
				public_id: createId("licenseHistory"),
				license_id: license.id,
				change_type: "expired",
				old_value: { status: "active" },
				new_value: { status: "expired" },
				reason: "end_date_passed",
				changed_by_system: true,
			});
			const [user, plan] = await Promise.all([
				userQueries.findByInternalId_(db, license.user_id),
				planQueries.findByInternalId_(db, license.plan_id),
			]);
			await fireWebhookEvent(db, license.app_id, "license.expired", {
				licenseId: license.public_id,
				userId: user?.public_id ?? null,
				planName: plan?.name ?? null,
				expiredAt: license.valid_until?.toISOString() ?? now.toISOString(),
			});
		}
		if (expired.length > 0) log.info({ expired: expired.length }, "Licenses expired");
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Expiring licenses failed");
	}
}
