import {
	appUserQueries,
	emailVerificationQueries,
	licenseQueries,
	paymentProviderConfigQueries,
	paymentTransactionQueries,
	projectQueries,
	promotionPlanQueries,
	promotionRedemptionQueries,
	purchaseQueries,
	testSessionQueries,
	webhookLogQueries,
} from "@nube-auth/api/db/queries.ts";
import {
	app_users,
	apps,
	license_activations,
	licenses,
	payment_provider_configs,
	plans,
	prices,
	project_members,
	projects,
	promotion_plans,
	promotions,
	sessions,
	subscriptions,
	users,
	webhook_logs,
} from "@nube-auth/api/runtime/cloudflare/schema.ts";
import { and, eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";
import { db, uniqueEmail } from "./helpers.ts";

let counter = 0;
const uid = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${counter++}`;

/** Ids that match no row, enough to pass D1's limit of 100 bound parameters. */
const manyIds = (count: number) => Array.from({ length: count }, (_, i) => 1_000_000 + i);

async function seedUser(extra: Partial<typeof users.$inferInsert> = {}) {
	const [user] = await db()
		.insert(users)
		.values({ public_id: uid("usr"), primary_email: uniqueEmail("user"), ...extra })
		.returning();
	return user!;
}

/** A user who owns a project with one app and a free plan. */
async function seedApp() {
	const d = db();
	const user = await seedUser();
	const [project] = await d
		.insert(projects)
		.values({ public_id: uid("prj"), name: "Project", slug: uid("project"), owner_user_id: user.id })
		.returning();
	const [app] = await d
		.insert(apps)
		.values({
			public_id: uid("app"),
			project_id: project!.id,
			name: "App",
			slug: uid("app"),
			client_secret_hash: "hash",
			client_secret_enc: "enc",
		})
		.returning();
	const [plan] = await d
		.insert(plans)
		.values({ public_id: uid("pln"), app_id: app!.id, name: "Free", slug: uid("free") })
		.returning();
	return { user, project: project!, app: app!, plan: plan! };
}

describe("ID lists longer than D1's 100 bound parameters", () => {
	it("a plain IN list of 150 ids fails on D1, which is why the queries bind lists as JSON", async () => {
		await expect(
			db()
				.select()
				.from(users)
				.where(inArray(users.id, manyIds(150))),
		).rejects.toThrow();
	});

	it("filters by 150 app ids and still finds only the matching rows", async () => {
		const d = db();
		const { app, user, plan } = await seedApp();
		const license = await licenseQueries.upsert(d, user.id, app.id, { public_id: uid("lic"), plan_id: plan.id });
		await d.insert(webhook_logs).values({
			public_id: uid("whl"),
			provider: "stripe",
			event_type: "invoice.paid",
			request_body: {},
			license_id: license.id,
		});

		const counts = await webhookLogQueries.countByStatus(d, [...manyIds(149), app.id]);
		expect(counts.reduce((sum, row) => sum + row.count, 0)).toBe(1);
		expect(await webhookLogQueries.countByStatus(d, manyIds(150))).toEqual([]);

		const logs = await webhookLogQueries.findAll(d, { appIds: [...manyIds(149), app.id] });
		expect(logs.total).toBe(1);
		expect(await purchaseQueries.findAll(d, { appIds: manyIds(150) })).toEqual({ items: [], total: 0 });
		expect(await paymentTransactionQueries.countRecent(d, 7, manyIds(150))).toBe(0);
		expect(
			await promotionRedemptionQueries.findByUserForPromotion(d, app.id, "user", user.id, manyIds(150)),
		).toEqual([]);
	});

	it("finds a user's projects through their memberships", async () => {
		const d = db();
		const { project } = await seedApp();
		const member = await seedUser();
		await d
			.insert(project_members)
			.values({ public_id: uid("pm"), project_id: project.id, user_id: member.id, role: "member" });
		expect((await projectQueries.findByUserId(d, member.id)).map((p) => p.id)).toEqual([project.id]);
		expect(await projectQueries.findByUserId(d, (await seedUser()).id)).toEqual([]);
	});
});

describe("licenseQueries.upsert", () => {
	it("inserts, updates, and brings back a soft-deleted license instead of duplicating it", async () => {
		const d = db();
		const { app, user, plan } = await seedApp();
		const created = await licenseQueries.upsert(d, user.id, app.id, {
			public_id: uid("lic"),
			plan_id: plan.id,
			status: "trialing",
		});
		const updated = await licenseQueries.upsert(d, user.id, app.id, {
			public_id: uid("lic"),
			plan_id: plan.id,
			status: "active",
		});
		expect(updated.id).toBe(created.id);
		expect(updated.status).toBe("active");
		expect(updated.public_id).toBe(created.public_id);

		await licenseQueries.delete(d, created.id);
		const revived = await licenseQueries.upsert(d, user.id, app.id, { public_id: uid("lic"), plan_id: plan.id });
		expect(revived.id).toBe(created.id);
		expect(revived.deleted_at).toBeNull();
	});

	it("keeps one row when two calls for the same license run at once", async () => {
		const d = db();
		const { app, user, plan } = await seedApp();
		await Promise.all([
			licenseQueries.upsert(d, user.id, app.id, { public_id: uid("lic"), plan_id: plan.id }, "sub_1"),
			licenseQueries.upsert(d, user.id, app.id, { public_id: uid("lic"), plan_id: plan.id }, "sub_1"),
		]);
		expect(await licenseQueries.findAllByUserAndApp(d, user.id, app.id)).toHaveLength(1);
	});
});

describe("email codes", () => {
	const limits = { maxAttempts: 3, lockoutMs: 30 * 60_000 };
	const inTenMinutes = () => new Date(Date.now() + 10 * 60_000);
	const saveCode = (email: string, otp_hash: string, expires_at = inTenMinutes()) =>
		emailVerificationQueries.saveCode(db(), { public_id: uid("ev"), email, otp_hash, expires_at });

	it("replaces an earlier code and resets its attempts, but not while the email is locked", async () => {
		const email = uniqueEmail("code");
		const first = await saveCode(email, "hash-1");
		await emailVerificationQueries.beginAttempt(db(), email, limits);

		const second = await saveCode(email, "hash-2");
		expect(second?.id).toBe(first?.id);
		expect(second?.otp_hash).toBe("hash-2");
		expect(second?.attempts).toBe(0);

		for (let i = 0; i < limits.maxAttempts; i++) await emailVerificationQueries.beginAttempt(db(), email, limits);
		expect(await saveCode(email, "hash-3")).toBeUndefined();
		expect((await emailVerificationQueries.findByEmail(db(), email))?.otp_hash).toBe("hash-2");
	});

	it("counts each attempt, locks on the last one and refuses any after it", async () => {
		const email = uniqueEmail("code");
		await saveCode(email, "hash");
		const attempts = [];
		for (let i = 0; i < limits.maxAttempts; i++) {
			attempts.push(await emailVerificationQueries.beginAttempt(db(), email, limits));
		}
		expect(attempts.map((a) => a?.attempts)).toEqual([1, 2, 3]);
		expect(attempts[1]?.locked_until).toBeNull();
		expect(attempts[2]?.locked_until?.getTime()).toBeGreaterThan(Date.now() + limits.lockoutMs - 60_000);

		expect(await emailVerificationQueries.beginAttempt(db(), email, limits)).toBeUndefined();
		// Even once the lock has passed, a used-up code stays used up until a new one is sent.
		const later = new Date(Date.now() + limits.lockoutMs + 60_000);
		expect(await emailVerificationQueries.beginAttempt(db(), email, limits, later)).toBeUndefined();
	});

	it("refuses an expired code or an email with no code", async () => {
		const email = uniqueEmail("code");
		await saveCode(email, "hash", new Date(Date.now() - 1000));
		expect(await emailVerificationQueries.beginAttempt(db(), email, limits)).toBeUndefined();
		expect(await emailVerificationQueries.beginAttempt(db(), uniqueEmail("none"), limits)).toBeUndefined();
	});

	it("lets only maxAttempts of many simultaneous attempts through", async () => {
		const email = uniqueEmail("code");
		await saveCode(email, "hash");
		const results = await Promise.all(
			Array.from({ length: 10 }, () => emailVerificationQueries.beginAttempt(db(), email, limits)),
		);
		expect(results.filter(Boolean)).toHaveLength(limits.maxAttempts);
	});

	it("consumes a code once, and not after it was replaced", async () => {
		const email = uniqueEmail("code");
		const saved = await saveCode(email, "hash-1");
		expect(await emailVerificationQueries.consume(db(), saved!.id, "hash-1")).toBe(true);
		expect(await emailVerificationQueries.consume(db(), saved!.id, "hash-1")).toBe(false);

		const other = uniqueEmail("code");
		const old = await saveCode(other, "hash-1");
		await saveCode(other, "hash-2");
		expect(await emailVerificationQueries.consume(db(), old!.id, "hash-1")).toBe(false);
		expect(await emailVerificationQueries.findByEmail(db(), other)).toBeDefined();
	});
});

describe("writes that must happen together", () => {
	it("creates a project with its owner as a member, or neither", async () => {
		const d = db();
		const owner = await seedUser();
		const memberPublicId = uid("pm");
		const project = await projectQueries.createWithOwner(
			d,
			{ public_id: uid("prj"), name: "Project", slug: uid("project"), owner_user_id: owner.id },
			memberPublicId,
		);
		const members = await d.select().from(project_members).where(eq(project_members.project_id, project.id));
		expect(members).toMatchObject([{ public_id: memberPublicId, user_id: owner.id, role: "owner" }]);

		// The member row reuses a public id, so it fails after the project was inserted, and the
		// project must be undone with it.
		const slug = uid("project");
		await expect(
			projectQueries.createWithOwner(
				d,
				{ public_id: uid("prj"), name: "Copy", slug, owner_user_id: owner.id },
				memberPublicId,
			),
		).rejects.toThrow();
		expect(await projectQueries.findBySlug(d, slug)).toBeUndefined();
	});

	it("keeps exactly one default payment provider per project", async () => {
		const d = db();
		const { project } = await seedApp();
		const config = (environment: string) => ({
			public_id: uid("ppc"),
			project_id: project.id,
			provider: "stripe",
			environment,
			credentials: "{}",
		});
		const [a, b] = await d
			.insert(payment_provider_configs)
			.values([config("test"), config("live")])
			.returning();
		await paymentProviderConfigQueries.setAsDefault(d, project.id, a!.id);
		const result = await paymentProviderConfigQueries.setAsDefault(d, project.id, b!.id);
		expect(result.id).toBe(b!.id);

		const defaults = await d
			.select({ id: payment_provider_configs.id })
			.from(payment_provider_configs)
			.where(
				and(eq(payment_provider_configs.project_id, project.id), eq(payment_provider_configs.is_default, true)),
			);
		expect(defaults).toEqual([{ id: b!.id }]);
	});

	it("replaces a promotion's plans, more than fit in one statement", async () => {
		const d = db();
		const { app } = await seedApp();
		const [promotion] = await d
			.insert(promotions)
			.values({
				public_id: uid("promo"),
				app_id: app.id,
				name: "Launch",
				discount_type: "percent",
				discount_value: 10,
				starts_at: new Date(),
			})
			.returning();
		const planInserts = Array.from({ length: 120 }, (_, i) =>
			d
				.insert(plans)
				.values({ public_id: uid("pln"), app_id: app.id, name: `Plan ${i}`, slug: uid("plan") })
				.returning({ id: plans.id }),
		);
		const planRows = await d.batch(planInserts as [(typeof planInserts)[number], ...typeof planInserts]);
		const planIds = planRows.flat().map((p) => p.id);

		const inserted = await promotionPlanQueries.replaceForPromotion(d, promotion!.id, [...planIds, planIds[0]!]);
		expect(inserted).toHaveLength(120);

		await promotionPlanQueries.replaceForPromotion(d, promotion!.id, planIds.slice(0, 2));
		const kept = await d.select().from(promotion_plans).where(eq(promotion_plans.promotion_id, promotion!.id));
		expect(kept.map((row) => row.plan_id).sort()).toEqual(planIds.slice(0, 2).sort());
	});

	it("removes a user from an app: sessions, subscriptions, every license and its seats, membership", async () => {
		const d = db();
		const { project, app, plan } = await seedApp();
		const [price] = await d
			.insert(prices)
			.values({
				public_id: uid("prc"),
				plan_id: plan.id,
				app_id: app.id,
				billing_type: "recurring",
				amount_cents: 500,
			})
			.returning();
		const [providerConfig] = await d
			.insert(payment_provider_configs)
			.values({
				public_id: uid("ppc"),
				project_id: project.id,
				provider: "stripe",
				environment: "test",
				credentials: "{}",
			})
			.returning();

		async function seedMember() {
			const user = await seedUser();
			const main = await licenseQueries.upsert(d, user.id, app.id, { public_id: uid("lic"), plan_id: plan.id });
			const extra = await licenseQueries.upsert(
				d,
				user.id,
				app.id,
				{ public_id: uid("lic"), plan_id: plan.id },
				"sub_1",
			);
			await d.insert(license_activations).values([
				{ public_id: uid("act"), license_id: main.id, device_id: "laptop" },
				{ public_id: uid("act"), license_id: extra.id, device_id: "phone" },
			]);
			await d.insert(sessions).values({
				public_id: uid("ses"),
				user_id: user.id,
				app_id: app.id,
				expires_at: new Date(Date.now() + 3_600_000),
			});
			await d.insert(subscriptions).values({
				public_id: uid("sub"),
				user_id: user.id,
				app_id: app.id,
				license_id: extra.id,
				price_id: price!.id,
				provider_config_id: providerConfig!.id,
				provider: "stripe",
				provider_subscription_id: uid("sub_ext"),
				status: "active",
				billing_interval: "month",
				amount_cents: 500,
			});
			await appUserQueries.upsert(d, app.id, user.id);
			return user;
		}

		const leaving = await seedMember();
		const staying = await seedMember();
		const result = await appUserQueries.removeUserFromApp(d, app.id, leaving.id);
		expect(result).toEqual({
			revokedSessions: 1,
			endedSubscriptions: 1,
			deactivatedActivations: 2,
			licensesRemoved: 2,
			removedAppMembership: true,
		});

		const state = async (userId: number) => ({
			liveLicenses: (await licenseQueries.findAllByUserAndApp(d, userId, app.id)).length,
			activeSessions: (await d.select().from(sessions).where(eq(sessions.user_id, userId))).filter(
				(s) => s.revoked_at === null,
			).length,
			subscriptionStatus: (await d.select().from(subscriptions).where(eq(subscriptions.user_id, userId)))[0]
				?.status,
			member: (await d.select().from(app_users).where(eq(app_users.user_id, userId))).length,
		});
		expect(await state(leaving.id)).toEqual({
			liveLicenses: 0,
			activeSessions: 0,
			subscriptionStatus: "ended",
			member: 0,
		});
		expect(await state(staying.id)).toEqual({
			liveLicenses: 2,
			activeSessions: 1,
			subscriptionStatus: "active",
			member: 1,
		});
	});

	it("deletes old test data together, and undoes all of it when one delete fails", async () => {
		const d = db();
		const { app, plan, project } = await seedApp();
		const old = new Date(Date.now() - 2 * 3_600_000);
		async function seedTestData() {
			const testUser = await seedUser({ is_test: true, created_at: old });
			const [testApp] = await d
				.insert(apps)
				.values({
					public_id: uid("app"),
					project_id: project.id,
					name: "Test app",
					slug: uid("test-app"),
					client_secret_hash: "hash",
					client_secret_enc: "enc",
					is_test: true,
					created_at: old,
				})
				.returning();
			const [testLicense] = await d
				.insert(licenses)
				.values({
					public_id: uid("lic"),
					user_id: testUser.id,
					app_id: app.id,
					plan_id: plan.id,
					is_test: true,
					created_at: old,
				})
				.returning();
			return { testUser, testApp: testApp!, testLicense: testLicense! };
		}

		const first = await seedTestData();
		const counts = await testSessionQueries.cleanupTestData(d, 1);
		expect(counts.licenses).toBeGreaterThanOrEqual(1);
		expect(await d.select().from(licenses).where(eq(licenses.id, first.testLicense.id))).toEqual([]);
		expect(await d.select().from(apps).where(eq(apps.id, first.testApp.id))).toEqual([]);
		expect(await d.select().from(users).where(eq(users.id, first.testUser.id))).toEqual([]);

		// A membership still points at the test app, so deleting the app fails, and the license
		// deleted earlier in the same batch must come back.
		const second = await seedTestData();
		const blocker = await appUserQueries.upsert(d, second.testApp.id, (await seedUser()).id);
		await expect(testSessionQueries.cleanupTestData(d, 1)).rejects.toThrow();
		expect(await d.select().from(licenses).where(eq(licenses.id, second.testLicense.id))).toHaveLength(1);

		await d.delete(app_users).where(eq(app_users.id, blocker.id));
		await testSessionQueries.cleanupTestData(d, 1);
		expect(await d.select().from(licenses).where(eq(licenses.id, second.testLicense.id))).toEqual([]);
	});
});
