import { createHash, createHmac, randomInt } from "node:crypto";
import pg from "pg";

/** What the tests need to open the dashboards, passed on in the PAGE_TEST_SEED variable. */
export interface Seed {
	projectId: string;
	appId: string;
	cookies: Record<"admin" | "user", Record<string, string>>;
}

const ALPHABET = "abcdefghjkmnpqrstuvwxyz0123456789";
const randomText = (length: number) => Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const publicId = (prefix: string, length = 9) => `${prefix}0${randomText(length)}`;

/** Fills the running setup with one of everything the dashboards show. Each run adds its own project. */
export default async function seed(): Promise<void> {
	const { POSTGRES_PASSWORD, SESSION_SECRET, GATEWAY_PUBLIC_URL, ADMIN_DASHBOARD_URL } = process.env;
	const db = new pg.Client(`postgres://nube:${POSTGRES_PASSWORD}@localhost:5432/nube_auth`);
	await db.connect();

	async function insert(table: string, row: Record<string, unknown>): Promise<number> {
		const columns = Object.keys(row);
		const { rows } = await db.query(
			`INSERT INTO ${table} (${columns.join()}) VALUES (${columns.map((_, i) => `$${i + 1}`).join()}) RETURNING id`,
			Object.values(row),
		);
		return rows[0].id;
	}
	const idOf = async (table: string, id: string): Promise<number> =>
		(await db.query(`SELECT id FROM ${table} WHERE public_id = $1`, [id])).rows[0].id;

	/** A person signed in to one of the dashboards. Signing in for real needs Google. */
	async function signIn(dashboard: "admin" | "user", name: string) {
		const userId = publicId("USR");
		const email = `${name.toLowerCase()}-${randomText(6)}@example.com`;
		const user = await insert("users", { public_id: userId, primary_email: email, name });
		await insert("identities", {
			public_id: publicId("IDN"),
			user_id: user,
			provider: "google",
			provider_user_id: randomText(20),
			email,
		});
		const expires_at = new Date(Date.now() + 3_600_000);
		const coreSessionId = publicId("SES", 15);
		const core = await insert("sessions", { public_id: coreSessionId, user_id: user, expires_at });
		const token = randomText(40);
		const csrfToken = randomText(40);
		const now = Date.now();
		await insert("app_sessions", {
			token_hash: createHash("sha256").update(token).digest("hex"),
			user_id: user,
			core_session_id: core,
			app_ref: `${dashboard}-dashboard`,
			data: {
				userId,
				appId: `${dashboard}-dashboard`,
				metadata: { coreSessionId, csrfToken, sessionType: dashboard, createdAt: now, lastActivityAt: now },
				entitlements: {},
			},
			expires_at,
		});
		const signature = createHmac("sha256", SESSION_SECRET!).update(token).digest("hex");
		const cookies = { [`nube_${dashboard}_session`]: `${token}.${signature}`, nube_csrf_token: csrfToken };
		return { user, userId, cookies };
	}

	const admin = await signIn("admin", "Ada");
	const customer = await signIn("user", "Mara");

	async function post<T>(path: string, body: unknown): Promise<T> {
		const response = await fetch(`${GATEWAY_PUBLIC_URL}/v1/admin${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: ADMIN_DASHBOARD_URL!,
				cookie: Object.entries(admin.cookies)
					.map(([name, value]) => `${name}=${value}`)
					.join("; "),
				"x-nube-csrf-token": admin.cookies["nube_csrf_token"]!,
			},
			body: JSON.stringify(body),
		});
		if (!response.ok) throw new Error(`POST ${path}: ${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	}

	const { id: projectId } = await post<{ id: string }>("/projects", { name: `Page tests ${randomText(6)}` });
	const { id: appId } = await post<{ id: string }>(`/projects/${projectId}/apps`, {
		name: "Sample app",
		redirectUris: ["https://app.example.com/callback"],
	});
	const { plan } = await post<{ plan: { planId: string } }>(`/apps/${appId}/plans`, {
		name: "Pro",
		features: { export: true, projects: 10 },
	});
	await post(`/apps/${appId}/plans/${plan.planId}/prices`, {
		billingType: "recurring",
		interval: "month",
		amountCents: 1200,
	});
	// After the price: with a provider, saving a price would call Stripe.
	const { id: configId } = await post<{ id: string }>(`/providers/${projectId}/configs`, {
		provider: "stripe",
		environment: "production",
		credentials: { secretKey: "not-a-key" },
	});
	await post(`/apps/${appId}/promotions`, {
		name: "Launch offer",
		discountType: "percent",
		discountValue: 20,
		startsAt: new Date(),
		planIds: [plan.planId],
	});
	await post(`/apps/${appId}/licenses/grant`, { userId: customer.userId, planId: plan.planId });
	await post(`/apps/${appId}/webhooks`, { url: "https://example.com/hook", events: ["license.created"] });

	// What only a payment provider, or the person signing in, can add.
	const app = await idOf("apps", appId);
	const config = await idOf("payment_provider_configs", configId);
	const price = (await db.query("SELECT id FROM prices WHERE app_id = $1", [app])).rows[0].id;
	const license = (await db.query("SELECT id FROM licenses WHERE app_id = $1", [app])).rows[0].id;
	await insert("app_users", { app_id: app, user_id: customer.user });
	const sale = { price_id: price, provider_config_id: config };
	const payment = { provider: "stripe", amount_cents: 1200, currency: "usd" };
	const purchase = await insert("purchases", {
		...sale,
		public_id: publicId("PUR"),
		app_id: app,
		subject_id: customer.user,
		provider_session_id: randomText(20),
		status: "completed",
	});
	await insert("payment_transactions", {
		...payment,
		public_id: publicId("TXN"),
		provider_config_id: config,
		purchase_id: purchase,
		license_id: license,
		provider_transaction_id: randomText(20),
		type: "purchase",
		status: "success",
		transaction_date: new Date(),
	});
	await insert("subscriptions", {
		...sale,
		...payment,
		public_id: publicId("SUB"),
		user_id: customer.user,
		app_id: app,
		license_id: license,
		provider_subscription_id: randomText(20),
		status: "active",
		billing_interval: "month",
		billing_period_start: new Date(),
		billing_period_end: new Date(Date.now() + 30 * 86_400_000),
		next_billing_date: new Date(Date.now() + 30 * 86_400_000),
	});
	await insert("webhook_logs", {
		public_id: publicId("WHL"),
		provider: "stripe",
		provider_config_id: config,
		event_id: randomText(20),
		event_type: "invoice.payment_failed",
		request_body: {},
		status: "failed",
	});
	await db.end();

	process.env["PAGE_TEST_SEED"] = JSON.stringify({
		projectId,
		appId,
		cookies: { admin: admin.cookies, user: customer.cookies },
	} satisfies Seed);
}
