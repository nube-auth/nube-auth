// The D1 (SQLite) tables. runtime/node/schema.ts holds the same ones for Postgres.
//
// Table names, column names and property keys match, so queries work on both. Column types map as described in ./columns.ts.
//
// Differences from Postgres, on purpose:
// - Indexes that repeat a unique constraint, or the leading columns of another index,
//   are left out. SQLite uses the unique index for those lookups, and D1 counts every
//   index update as a written row.
// - email_verifications.email is unique: core already reads it as one row per email.
// - New tables replace what lived in Redis: app_sessions and one_time_codes.
// - New jobs table replaces BullMQ.

import { index, integer, sqliteTable, text, unique, uniqueIndex } from "drizzle-orm/sqlite-core";
import { bool, createdAt, id, json, NOW_MS, publicId, stringArray, timestamp, updatedAt } from "./columns.ts";

export const users = sqliteTable(
	"users",
	{
		id: id(),
		public_id: publicId(),
		primary_email: text("primary_email"),
		primary_email_verified: bool("primary_email_verified").notNull().default(false),
		name: text("name"),
		avatar_url: text("avatar_url"),
		is_test: bool("is_test").notNull().default(false),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		index("users_primary_email_idx").on(t.primary_email),
		index("users_is_test_idx").on(t.is_test, t.created_at),
	],
);

/** Authenticator codes of a user. Kept out of `users`, whose rows travel with every request. */
export const two_factor = sqliteTable("two_factor", {
	user_id: integer("user_id")
		.primaryKey()
		.references(() => users.id, { onDelete: "cascade" }),
	secret_enc: text("secret_enc").notNull(),
	/** NULL until the first good code: the codes are not on before that. */
	confirmed_at: timestamp("confirmed_at"),
	/** The time step of the last code used. A code never works twice. */
	last_step: integer("last_step").notNull().default(0),
	/** One SHA-256 per recovery code that is left. */
	recovery_hashes: json<string[]>("recovery_hashes").notNull().default([]),
	created_at: createdAt(),
});

/** OAuth/provider identities linked to users. */
export const identities = sqliteTable(
	"identities",
	{
		id: id(),
		public_id: publicId(),
		user_id: integer("user_id")
			.notNull()
			.references(() => users.id),
		provider: text("provider").notNull(),
		provider_user_id: text("provider_user_id").notNull(),
		email: text("email"),
		email_verified: bool("email_verified").notNull().default(false),
		created_at: createdAt(),
	},
	(t) => [
		unique("identities_provider_user_id_unique").on(t.provider, t.provider_user_id),
		index("identities_user_id_idx").on(t.user_id),
	],
);

/** Core sessions: one per user sign-in, across apps. */
export const sessions = sqliteTable(
	"sessions",
	{
		id: id(),
		public_id: publicId(),
		user_id: integer("user_id")
			.notNull()
			.references(() => users.id),
		app_id: integer("app_id"),
		created_at: createdAt(),
		last_seen_at: timestamp("last_seen_at").notNull().default(NOW_MS),
		expires_at: timestamp("expires_at").notNull(),
		revoked_at: timestamp("revoked_at"),
		ip_address: text("ip_address"),
		user_agent: text("user_agent"),
		/** ISO 3166-1 alpha-2 country code. */
		country: text("country"),
	},
	(t) => [
		index("sessions_user_id_idx").on(t.user_id),
		index("sessions_app_id_idx").on(t.app_id),
		index("sessions_expires_at_idx").on(t.expires_at),
	],
);

/** Every (app, user) pair that has signed in. Upserted on login, never deleted with sessions. */
export const app_users = sqliteTable(
	"app_users",
	{
		id: id(),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id),
		user_id: integer("user_id")
			.notNull()
			.references(() => users.id),
		/** First sign-in to this app. */
		created_at: createdAt(),
		last_seen_at: timestamp("last_seen_at").notNull().default(NOW_MS),
	},
	(t) => [unique("app_users_app_user_unique").on(t.app_id, t.user_id), index("app_users_user_id_idx").on(t.user_id)],
);

export const projects = sqliteTable(
	"projects",
	{
		id: id(),
		public_id: publicId(),
		name: text("name").notNull(),
		slug: text("slug").notNull(),
		description: text("description"),
		icon: text("icon").notNull().default("folder"),
		owner_user_id: integer("owner_user_id")
			.notNull()
			.references(() => users.id),
		is_active: bool("is_active").notNull().default(true),
		created_at: createdAt(),
		updated_at: updatedAt(),
		deleted_at: timestamp("deleted_at"),
	},
	(t) => [unique("projects_slug_unique").on(t.slug), index("projects_owner_user_id_idx").on(t.owner_user_id)],
);

export const project_members = sqliteTable(
	"project_members",
	{
		id: id(),
		public_id: publicId(),
		project_id: integer("project_id")
			.notNull()
			.references(() => projects.id),
		user_id: integer("user_id")
			.notNull()
			.references(() => users.id),
		role: text("role").notNull().default("member"),
		created_at: createdAt(),
		updated_at: updatedAt(),
		deleted_at: timestamp("deleted_at"),
	},
	(t) => [
		unique("project_members_project_user_unique").on(t.project_id, t.user_id),
		index("project_members_user_id_idx").on(t.user_id),
	],
);

export const project_invitations = sqliteTable(
	"project_invitations",
	{
		id: id(),
		public_id: publicId(),
		project_id: integer("project_id")
			.notNull()
			.references(() => projects.id),
		email: text("email").notNull(),
		role: text("role").notNull().default("member"),
		invited_by_user_id: integer("invited_by_user_id")
			.notNull()
			.references(() => users.id),
		/** 'pending' | 'accepted' | 'expired' */
		status: text("status").notNull().default("pending"),
		expires_at: timestamp("expires_at").notNull(),
		created_at: createdAt(),
		accepted_at: timestamp("accepted_at"),
		accepted_by_user_id: integer("accepted_by_user_id").references(() => users.id),
		deleted_at: timestamp("deleted_at"),
	},
	(t) => [
		index("project_invitations_project_email_idx").on(t.project_id, t.email),
		index("project_invitations_email_idx").on(t.email),
		index("project_invitations_expires_at_idx").on(t.expires_at),
	],
);

/** What a user gets. Pricing lives in `prices`. */
export const plans = sqliteTable(
	"plans",
	{
		id: id(),
		public_id: publicId(),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id),
		name: text("name").notNull(),
		slug: text("slug").notNull(),
		description: text("description"),
		features: json("features").notNull().default({}),
		/** 'active' | 'archived' */
		status: text("status").notNull().default("active"),
		display_order: integer("display_order").notNull().default(0),
		is_active: bool("is_active").notNull().default(true),
		created_at: createdAt(),
		updated_at: updatedAt(),
		deleted_at: timestamp("deleted_at"),
	},
	(t) => [
		unique("plans_app_slug_unique").on(t.app_id, t.slug),
		index("plans_slug_idx").on(t.slug),
		index("plans_status_idx").on(t.status),
	],
);

/** How users pay. One plan can have several prices (monthly, yearly, one-time). */
export const prices = sqliteTable(
	"prices",
	{
		id: id(),
		public_id: publicId(),
		plan_id: integer("plan_id")
			.notNull()
			.references(() => plans.id),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id),
		/** 'recurring' | 'one_time' */
		billing_type: text("billing_type").notNull(),
		/** 'month' | 'year', NULL for one_time */
		interval: text("interval"),
		/** Price in cents (999 = $9.99). */
		amount_cents: integer("amount_cents").notNull(),
		currency: text("currency").notNull().default("usd"),
		/** License duration. NULL = perpetual or until canceled. */
		duration_days: integer("duration_days"),
		/** Free-form data for the app, such as { "macs": 2 }. Sent with licence events. */
		metadata: json("metadata").notNull().default({}),
		trial_enabled: bool("trial_enabled").notNull().default(false),
		trial_days: integer("trial_days"),
		/** 'stripe' | 'dodo' */
		external_provider: text("external_provider"),
		external_price_id: text("external_price_id"),
		is_active: bool("is_active").notNull().default(true),
		created_at: createdAt(),
		updated_at: updatedAt(),
		deleted_at: timestamp("deleted_at"),
	},
	(t) => [
		index("prices_plan_id_idx").on(t.plan_id),
		index("prices_app_id_idx").on(t.app_id),
		index("prices_billing_type_idx").on(t.billing_type),
		index("prices_external_price_id_idx").on(t.external_price_id),
	],
);

export const apps = sqliteTable(
	"apps",
	{
		id: id(),
		public_id: publicId(),
		project_id: integer("project_id")
			.notNull()
			.references(() => projects.id),
		name: text("name").notNull(),
		slug: text("slug").notNull(),
		description: text("description"),
		icon: text("icon").notNull().default("application"),
		enabled_providers: stringArray("enabled_providers").notNull().default(["google"]),
		client_secret_hash: text("client_secret_hash").notNull(),
		client_secret_enc: text("client_secret_enc").notNull(),
		service_token_hash: text("service_token_hash"),
		service_token_enc: text("service_token_enc"),
		redirect_uris: stringArray("redirect_uris").notNull().default([]),
		allowed_hosts: stringArray("allowed_hosts").notNull().default([]),
		cors_origins: stringArray("cors_origins").notNull().default([]),
		session_ttl_days: integer("session_ttl_days").notNull().default(28),
		licensing_required: bool("licensing_required").notNull().default(false),
		/** When true, every purchase or subscription gets its own licence instead of replacing the user's one licence. */
		multiple_licenses: bool("multiple_licenses").notNull().default(false),
		default_plan_id: integer("default_plan_id"),
		is_active: bool("is_active").notNull().default(true),
		is_test: bool("is_test").notNull().default(false),
		created_at: createdAt(),
		updated_at: updatedAt(),
		deleted_at: timestamp("deleted_at"),
	},
	(t) => [
		unique("apps_project_slug_unique").on(t.project_id, t.slug),
		index("apps_service_token_hash_idx").on(t.service_token_hash),
		index("apps_default_plan_id_idx").on(t.default_plan_id),
		index("apps_is_test_idx").on(t.is_test, t.created_at),
	],
);

/** Short-lived codes for OAuth flows. */
export const auth_codes = sqliteTable(
	"auth_codes",
	{
		id: id(),
		public_id: publicId(),
		code: text("code").notNull().unique(),
		user_id: integer("user_id")
			.notNull()
			.references(() => users.id),
		app_id: integer("app_id").notNull(),
		redirect_uri: text("redirect_uri").notNull(),
		code_challenge: text("code_challenge"),
		code_challenge_method: text("code_challenge_method"),
		expires_at: timestamp("expires_at").notNull(),
		consumed_at: timestamp("consumed_at"),
		created_at: createdAt(),
	},
	(t) => [index("auth_codes_user_id_idx").on(t.user_id), index("auth_codes_expires_at_idx").on(t.expires_at)],
);

/**
 * What the SDK checks. One per user per app, unless the app allows several:
 * then each subscription, purchase or grant has its own, told apart by source_ref.
 */
export const licenses = sqliteTable(
	"licenses",
	{
		id: id(),
		public_id: publicId(),
		user_id: integer("user_id")
			.notNull()
			.references(() => users.id),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id),
		plan_id: integer("plan_id")
			.notNull()
			.references(() => plans.id),
		/** NULL for admin-granted licenses. */
		price_id: integer("price_id").references(() => prices.id),
		/** 'active' | 'trialing' | 'expired' | 'canceled' | 'suspended' */
		status: text("status").notNull().default("active"),
		/** NULL = perpetual or until canceled. */
		valid_until: timestamp("valid_until"),
		/** 'purchase' | 'admin_grant' | 'app_grant' | 'auto_free' | 'invitation' | 'webhook' */
		source: text("source").notNull().default("purchase"),
		/**
		 * '' for an app's single license; otherwise 'subscription:<config id>:<provider subscription id>',
		 * 'purchase:<purchase public id>' or 'grant:<license public id>'.
		 */
		source_ref: text("source_ref").notNull().default(""),
		/** NULL = unlimited concurrent devices or seats. */
		max_activations: integer("max_activations"),
		metadata: json("metadata"),
		is_test: bool("is_test").notNull().default(false),
		created_at: createdAt(),
		updated_at: updatedAt(),
		deleted_at: timestamp("deleted_at"),
	},
	(t) => [
		unique("licenses_user_app_source_ref_unique").on(t.user_id, t.app_id, t.source_ref),
		index("licenses_app_id_idx").on(t.app_id),
		index("licenses_plan_id_idx").on(t.plan_id),
		index("licenses_price_id_idx").on(t.price_id),
		index("licenses_status_idx").on(t.status),
		index("licenses_is_test_idx").on(t.is_test, t.created_at),
	],
);

/** Every change to a license. */
export const license_history = sqliteTable(
	"license_history",
	{
		id: id(),
		public_id: publicId(),
		license_id: integer("license_id")
			.notNull()
			.references(() => licenses.id),
		/** created, plan_changed, status_changed, expiry_extended, expiry_reduced, deleted */
		change_type: text("change_type").notNull(),
		old_value: json("old_value"),
		new_value: json("new_value"),
		/** purchase, renewal, refund, admin_manual, system_auto, upgrade, downgrade */
		reason: text("reason").notNull(),
		changed_by_user_id: integer("changed_by_user_id").references(() => users.id),
		changed_by_system: bool("changed_by_system").notNull().default(false),
		payment_transaction_id: integer("payment_transaction_id").references(() => payment_transactions.id),
		notes: text("notes"),
		created_at: createdAt(),
	},
	(t) => [
		index("license_history_license_id_idx").on(t.license_id),
		index("license_history_change_type_idx").on(t.change_type),
		index("license_history_reason_idx").on(t.reason),
		index("license_history_created_at_idx").on(t.created_at),
	],
);

/** Devices or seats in use, counted against licenses.max_activations. */
export const license_activations = sqliteTable(
	"license_activations",
	{
		id: id(),
		public_id: publicId(),
		license_id: integer("license_id")
			.notNull()
			.references(() => licenses.id),
		/** Client-generated device fingerprint. */
		device_id: text("device_id").notNull(),
		device_name: text("device_name"),
		/** 'desktop' | 'mobile' | 'tablet' | 'browser' */
		device_type: text("device_type"),
		ip_address: text("ip_address"),
		user_agent: text("user_agent"),
		last_seen_at: timestamp("last_seen_at").notNull().default(NOW_MS),
		/** NULL = currently active. */
		deactivated_at: timestamp("deactivated_at"),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		unique("license_activations_license_device_unique").on(t.license_id, t.device_id),
		index("license_activations_device_id_idx").on(t.device_id),
		index("license_activations_last_seen_at_idx").on(t.last_seen_at),
	],
);

export const payment_provider_configs = sqliteTable(
	"payment_provider_configs",
	{
		id: id(),
		public_id: publicId(),
		project_id: integer("project_id")
			.notNull()
			.references(() => projects.id),
		/** Optional display name, so a project can hold several configs for one provider and environment. */
		name: text("name"),
		/** 'stripe' | 'dodo' */
		provider: text("provider").notNull(),
		/** 'test' | 'production' */
		environment: text("environment").notNull(),
		/** enc1 envelope of the provider API credentials. */
		credentials: text("credentials").notNull(),
		webhook_secret_enc: text("webhook_secret_enc"),
		is_active: bool("is_active").notNull().default(true),
		is_default: bool("is_default").notNull().default(false),
		metadata: json("metadata"),
		created_by_user_id: integer("created_by_user_id").references(() => users.id),
		updated_by_user_id: integer("updated_by_user_id").references(() => users.id),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		index("payment_provider_configs_project_id_idx").on(t.project_id),
		index("payment_provider_configs_provider_idx").on(t.provider),
		index("payment_provider_configs_is_default_idx").on(t.is_default),
	],
);

/** Links a checkout session to the payment transaction it produces. */
export const purchases = sqliteTable(
	"purchases",
	{
		id: id(),
		public_id: publicId(),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id),
		/** 'user' today; 'organization' later. */
		subject_type: text("subject_type").notNull().default("user"),
		subject_id: integer("subject_id").notNull(),
		price_id: integer("price_id")
			.notNull()
			.references(() => prices.id),
		provider_config_id: integer("provider_config_id")
			.notNull()
			.references(() => payment_provider_configs.id),
		promotion_code_id: integer("promotion_code_id"),
		/** The provider's checkout session id. */
		provider_session_id: text("provider_session_id").notNull(),
		/** 'pending' | 'completed' | 'expired' | 'abandoned' | 'failed' */
		status: text("status").notNull().default("pending"),
		/** Set when the checkout completes. No foreign key, to avoid a cycle; the app keeps it consistent. */
		payment_transaction_id: integer("payment_transaction_id"),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		index("purchases_app_id_idx").on(t.app_id),
		index("purchases_subject_idx").on(t.subject_type, t.subject_id),
		index("purchases_status_idx").on(t.status),
		index("purchases_provider_session_id_idx").on(t.provider_session_id),
		index("purchases_payment_transaction_id_idx").on(t.payment_transaction_id),
	],
);

/** First-payment-only discounts. */
export const promotions = sqliteTable(
	"promotions",
	{
		id: id(),
		public_id: publicId(),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id),
		name: text("name").notNull(),
		/** 'percent' | 'fixed' */
		discount_type: text("discount_type").notNull(),
		/** 50 for 50%, or cents for a fixed amount. */
		discount_value: integer("discount_value").notNull(),
		starts_at: timestamp("starts_at").notNull(),
		ends_at: timestamp("ends_at"),
		/** ["month","year"], or NULL for all intervals. */
		allowed_intervals: json<string[]>("allowed_intervals"),
		is_new_customers_only: bool("is_new_customers_only").notNull().default(false),
		/** Cap across all codes. NULL = unlimited. */
		max_redemptions: integer("max_redemptions"),
		current_redemptions: integer("current_redemptions").notNull().default(0),
		is_active: bool("is_active").notNull().default(true),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [index("promotions_app_id_idx").on(t.app_id), index("promotions_is_active_idx").on(t.is_active)],
);

export const promotion_codes = sqliteTable(
	"promotion_codes",
	{
		id: id(),
		public_id: publicId(),
		promotion_id: integer("promotion_id")
			.notNull()
			.references(() => promotions.id),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id),
		code: text("code").notNull().unique(),
		max_uses: integer("max_uses"),
		current_uses: integer("current_uses").notNull().default(0),
		is_active: bool("is_active").notNull().default(true),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		index("promotion_codes_promotion_id_idx").on(t.promotion_id),
		index("promotion_codes_app_id_idx").on(t.app_id),
		index("promotion_codes_is_active_idx").on(t.is_active),
	],
);

export const promotion_redemptions = sqliteTable(
	"promotion_redemptions",
	{
		id: id(),
		public_id: publicId(),
		promotion_code_id: integer("promotion_code_id")
			.notNull()
			.references(() => promotion_codes.id),
		purchase_id: integer("purchase_id")
			.notNull()
			.references(() => purchases.id),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id),
		subject_type: text("subject_type").notNull(),
		subject_id: integer("subject_id").notNull(),
		discount_cents: integer("discount_cents").notNull(),
		created_at: createdAt(),
	},
	(t) => [
		index("promotion_redemptions_promotion_code_id_idx").on(t.promotion_code_id),
		index("promotion_redemptions_purchase_id_idx").on(t.purchase_id),
		index("promotion_redemptions_app_id_idx").on(t.app_id),
		index("promotion_redemptions_subject_idx").on(t.subject_type, t.subject_id),
	],
);

/** Plans a promotion targets. No rows = all plans. */
export const promotion_plans = sqliteTable(
	"promotion_plans",
	{
		id: id(),
		promotion_id: integer("promotion_id")
			.notNull()
			.references(() => promotions.id),
		plan_id: integer("plan_id")
			.notNull()
			.references(() => plans.id),
		created_at: createdAt(),
	},
	(t) => [
		unique("promotion_plans_promo_plan_unique").on(t.promotion_id, t.plan_id),
		index("promotion_plans_plan_id_idx").on(t.plan_id),
	],
);

/** One row per (price, provider config), so one price can exist in several providers. */
export const price_provider_refs = sqliteTable(
	"price_provider_refs",
	{
		id: id(),
		public_id: publicId(),
		price_id: integer("price_id")
			.notNull()
			.references(() => prices.id),
		provider_config_id: integer("provider_config_id")
			.notNull()
			.references(() => payment_provider_configs.id),
		provider: text("provider").notNull(),
		external_price_id: text("external_price_id").notNull(),
		/** Stripe product id; NULL for Dodo. */
		external_product_id: text("external_product_id"),
		is_active: bool("is_active").notNull().default(true),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		unique("price_provider_refs_unique").on(t.price_id, t.provider_config_id),
		index("price_provider_refs_provider_config_id_idx").on(t.provider_config_id),
		index("price_provider_refs_external_price_id_idx").on(t.external_price_id),
	],
);

/** Maps promotions to provider coupons. Terms never change: deactivate and create a new promotion. */
export const promotion_provider_refs = sqliteTable(
	"promotion_provider_refs",
	{
		id: id(),
		public_id: publicId(),
		promotion_id: integer("promotion_id")
			.notNull()
			.references(() => promotions.id),
		provider_config_id: integer("provider_config_id")
			.notNull()
			.references(() => payment_provider_configs.id),
		provider_coupon_id: text("provider_coupon_id").notNull(),
		/** 'coupon' | 'promotion_code' | 'discount' */
		provider_object_type: text("provider_object_type").notNull().default("coupon"),
		is_active: bool("is_active").notNull().default(true),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		unique("promotion_provider_refs_promo_provider_unique").on(t.promotion_id, t.provider_config_id),
		index("promotion_provider_refs_provider_config_id_idx").on(t.provider_config_id),
	],
);

/** Every payment transaction, across providers. */
export const payment_transactions = sqliteTable(
	"payment_transactions",
	{
		id: id(),
		public_id: publicId(),
		purchase_id: integer("purchase_id")
			.notNull()
			.references(() => purchases.id),
		license_id: integer("license_id")
			.notNull()
			.references(() => licenses.id),
		provider_config_id: integer("provider_config_id")
			.notNull()
			.references(() => payment_provider_configs.id),
		provider: text("provider").notNull(),
		provider_transaction_id: text("provider_transaction_id").notNull(),
		provider_customer_id: text("provider_customer_id"),
		/** 'purchase' | 'renewal' | 'refund' | 'chargeback' | 'manual_adjustment' */
		type: text("type").notNull(),
		/** 'success' | 'failed' | 'pending' | 'disputed' */
		status: text("status").notNull(),
		amount_cents: integer("amount_cents").notNull(),
		currency: text("currency").notNull().default("usd"),
		discount_applied_cents: integer("discount_applied_cents").notNull().default(0),
		discount_applied: bool("discount_applied").notNull().default(false),
		promotion_id: integer("promotion_id").references(() => promotions.id),
		promotion_code_id: integer("promotion_code_id").references(() => promotion_codes.id),
		provider_discount_id: text("provider_discount_id"),
		description: text("description"),
		metadata: json("metadata"),
		/** When it happened at the provider. */
		transaction_date: timestamp("transaction_date").notNull(),
		created_at: createdAt(),
		dispute_reason: text("dispute_reason"),
		resolved_at: timestamp("resolved_at"),
		created_by_user_id: integer("created_by_user_id").references(() => users.id),
		notes: text("notes"),
	},
	(t) => [
		index("payment_transactions_license_id_idx").on(t.license_id),
		index("payment_transactions_purchase_id_idx").on(t.purchase_id),
		index("payment_transactions_provider_transaction_idx").on(t.provider_transaction_id),
		index("payment_transactions_type_idx").on(t.type),
		index("payment_transactions_status_idx").on(t.status),
		index("payment_transactions_transaction_date_idx").on(t.transaction_date),
		index("payment_transactions_promotion_id_idx").on(t.promotion_id),
		unique("payment_transactions_provider_id_unique").on(t.provider_config_id, t.provider_transaction_id),
	],
);

/** Billing state of recurring prices. Not created for one-time purchases. */
export const subscriptions = sqliteTable(
	"subscriptions",
	{
		id: id(),
		public_id: publicId(),
		user_id: integer("user_id")
			.notNull()
			.references(() => users.id),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id),
		license_id: integer("license_id")
			.notNull()
			.references(() => licenses.id),
		price_id: integer("price_id")
			.notNull()
			.references(() => prices.id),
		provider_config_id: integer("provider_config_id")
			.notNull()
			.references(() => payment_provider_configs.id),
		provider: text("provider").notNull(),
		provider_subscription_id: text("provider_subscription_id").notNull(),
		provider_customer_id: text("provider_customer_id"),
		/** 'trialing' | 'active' | 'past_due' | 'canceled' | 'unpaid' | 'ended' | 'paused' */
		status: text("status").notNull(),
		/** 'month' | 'year' */
		billing_interval: text("billing_interval").notNull(),
		billing_period_start: timestamp("billing_period_start"),
		billing_period_end: timestamp("billing_period_end"),
		next_billing_date: timestamp("next_billing_date"),
		grace_period_end: timestamp("grace_period_end"),
		cancel_at_period_end: bool("cancel_at_period_end").notNull().default(false),
		canceled_at: timestamp("canceled_at"),
		ended_at: timestamp("ended_at"),
		trial_start: timestamp("trial_start"),
		trial_end: timestamp("trial_end"),
		amount_cents: integer("amount_cents").notNull(),
		currency: text("currency").notNull().default("usd"),
		metadata: json("metadata"),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		index("subscriptions_user_id_idx").on(t.user_id),
		index("subscriptions_app_id_idx").on(t.app_id),
		index("subscriptions_license_id_idx").on(t.license_id),
		index("subscriptions_price_id_idx").on(t.price_id),
		index("subscriptions_provider_subscription_id_idx").on(t.provider_subscription_id),
		index("subscriptions_status_idx").on(t.status),
		index("subscriptions_next_billing_date_idx").on(t.next_billing_date),
		unique("subscriptions_provider_sub_unique").on(t.provider_config_id, t.provider_subscription_id),
	],
);

/** Every incoming provider webhook, for de-duplication, debugging and reprocessing. */
export const webhook_logs = sqliteTable(
	"webhook_logs",
	{
		id: id(),
		public_id: publicId(),
		/** 'stripe' | 'dodo' */
		provider: text("provider").notNull(),
		/** The payment account that sent it. */
		provider_config_id: integer("provider_config_id").references(() => payment_provider_configs.id),
		event_type: text("event_type").notNull(),
		/** The provider's event id, used for de-duplication. */
		event_id: text("event_id"),
		request_body: json<unknown>("request_body").notNull(),
		request_headers: json<Record<string, string>>("request_headers"),
		signature: text("signature"),
		ip_address: text("ip_address"),
		/** 'not_started' | 'processing' | 'completed' | 'failed' | 'signature_failed' | 'skipped' */
		status: text("status").notNull().default("not_started"),
		received_at: timestamp("received_at").notNull().default(NOW_MS),
		processing_started_at: timestamp("processing_started_at"),
		processing_completed_at: timestamp("processing_completed_at"),
		processing_duration_ms: integer("processing_duration_ms"),
		payment_transaction_id: integer("payment_transaction_id").references(() => payment_transactions.id),
		license_id: integer("license_id").references(() => licenses.id),
		error_message: text("error_message"),
		error_stack: text("error_stack"),
		retry_count: integer("retry_count").notNull().default(0),
		last_retry_at: timestamp("last_retry_at"),
		response_status: integer("response_status"),
		response_body: json<unknown>("response_body"),
		metadata: json("metadata"),
		notes: text("notes"),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		index("webhook_logs_event_type_idx").on(t.event_type),
		index("webhook_logs_event_id_idx").on(t.event_id),
		index("webhook_logs_status_idx").on(t.status),
		index("webhook_logs_received_at_idx").on(t.received_at),
		index("webhook_logs_payment_transaction_id_idx").on(t.payment_transaction_id),
		index("webhook_logs_license_id_idx").on(t.license_id),
		index("webhook_logs_provider_config_id_idx").on(t.provider_config_id),
		unique("webhook_logs_provider_event_unique").on(t.provider, t.event_id),
	],
);

/** Email sign-in codes: at most one row per email. */
export const email_verifications = sqliteTable(
	"email_verifications",
	{
		id: id(),
		public_id: publicId(),
		email: text("email").notNull().unique(),
		otp_hash: text("otp_hash").notNull(),
		attempts: integer("attempts").notNull().default(0),
		expires_at: timestamp("expires_at").notNull(),
		locked_until: timestamp("locked_until"),
		consumed_at: timestamp("consumed_at"),
		created_at: createdAt(),
	},
	(t) => [
		index("email_verifications_expires_at_idx").on(t.expires_at),
		index("email_verifications_locked_until_idx").on(t.locked_until),
	],
);

/** Every state-changing action. */
export const audit_logs = sqliteTable(
	"audit_logs",
	{
		id: id(),
		public_id: publicId(),
		user_id: integer("user_id")
			.notNull()
			.references(() => users.id),
		app_id: integer("app_id").references(() => apps.id),
		project_id: integer("project_id").references(() => projects.id),
		action: text("action").notNull(),
		entity_type: text("entity_type").notNull(),
		entity_id: text("entity_id"),
		changes: json("changes"),
		ip_address: text("ip_address"),
		created_at: createdAt(),
	},
	(t) => [
		index("audit_logs_user_id_idx").on(t.user_id),
		index("audit_logs_app_id_idx").on(t.app_id),
		index("audit_logs_project_id_idx").on(t.project_id),
		index("audit_logs_action_idx").on(t.action),
		index("audit_logs_created_at_idx").on(t.created_at),
	],
);

/** Invitations to use an app. */
export const invitations = sqliteTable(
	"invitations",
	{
		id: id(),
		public_id: publicId(),
		email: text("email").notNull(),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id),
		project_id: integer("project_id")
			.notNull()
			.references(() => projects.id),
		role: text("role"),
		plan_id: integer("plan_id")
			.notNull()
			.references(() => plans.id),
		license_duration_days: integer("license_duration_days"),
		custom_message: text("custom_message"),
		expires_at: timestamp("expires_at").notNull(),
		created_at: createdAt(),
		consumed_at: timestamp("consumed_at"),
		consumed_by_user_id: integer("consumed_by_user_id").references(() => users.id),
		deleted_at: timestamp("deleted_at"),
	},
	(t) => [
		unique("invitations_email_app_unique").on(t.email, t.app_id),
		index("invitations_app_id_idx").on(t.app_id),
		index("invitations_project_id_idx").on(t.project_id),
		index("invitations_plan_id_idx").on(t.plan_id),
		index("invitations_expires_at_idx").on(t.expires_at),
	],
);

/** Picks a payment provider for a checkout from its context (country, currency, amount). */
export const payment_routing_rules = sqliteTable(
	"payment_routing_rules",
	{
		id: id(),
		public_id: publicId(),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id, { onDelete: "cascade" }),
		/** Lower runs first. */
		priority: integer("priority").notNull().default(100),
		/** Empty matches everything. */
		conditions: json("conditions").notNull().default({}),
		provider_config_id: integer("provider_config_id")
			.notNull()
			.references(() => payment_provider_configs.id, { onDelete: "cascade" }),
		/** 0-100, for A/B tests. */
		traffic_percentage: integer("traffic_percentage").notNull().default(100),
		name: text("name"),
		description: text("description"),
		is_active: bool("is_active").notNull().default(true),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		index("idx_routing_rules_app_priority").on(t.app_id, t.priority),
		index("idx_routing_rules_provider").on(t.provider_config_id),
	],
);

/** Usage of OAuth and payment providers, for monitoring. */
export const provider_usage_logs = sqliteTable(
	"provider_usage_logs",
	{
		id: id(),
		provider_type: text("provider_type").notNull(),
		provider_id: integer("provider_id").notNull(),
		app_id: integer("app_id").references(() => apps.id),
		user_id: integer("user_id").references(() => users.id),
		operation: text("operation").notNull(),
		status: text("status").notNull(),
		error_message: text("error_message"),
		metadata: json("metadata"),
		ip_address: text("ip_address"),
		created_at: createdAt(),
	},
	(t) => [
		index("provider_usage_logs_provider_id_idx").on(t.provider_id),
		index("provider_usage_logs_app_id_idx").on(t.app_id),
		index("provider_usage_logs_created_at_idx").on(t.created_at),
		index("provider_usage_logs_status_idx").on(t.status),
		index("provider_usage_logs_type_operation_idx").on(t.provider_type, t.operation),
	],
);

/** Payment testing playground sessions for admins. */
export const test_sessions = sqliteTable(
	"test_sessions",
	{
		id: id(),
		public_id: publicId(),
		admin_id: integer("admin_id")
			.notNull()
			.references(() => users.id),
		provider: text("provider").notNull(),
		/** 'simulate' | 'live' */
		mode: text("mode").notNull(),
		/** 'active' | 'completed' | 'expired' */
		status: text("status").notNull().default("active"),
		test_app_id: integer("test_app_id").references(() => apps.id, { onDelete: "cascade" }),
		test_user_id: integer("test_user_id").references(() => users.id, { onDelete: "cascade" }),
		plan_id: text("plan_id"),
		checkout_url: text("checkout_url"),
		expires_at: timestamp("expires_at").notNull(),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [
		index("test_sessions_admin_id_idx").on(t.admin_id),
		index("test_sessions_provider_idx").on(t.provider),
		index("test_sessions_status_idx").on(t.status),
		index("test_sessions_expires_at_idx").on(t.expires_at),
		index("test_sessions_created_at_idx").on(t.created_at),
	],
);

/** Outbound webhook endpoints registered by app developers. */
export const app_webhooks = sqliteTable(
	"app_webhooks",
	{
		id: id(),
		public_id: publicId(),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id, { onDelete: "cascade" }),
		/** Public HTTPS URL that receives the POST requests. */
		url: text("url").notNull(),
		/** enc1 envelope of the signing secret. The raw value is shown only when the endpoint is created. */
		secret_enc: text("secret_enc").notNull(),
		events: stringArray("events").notNull().default([]),
		description: text("description"),
		is_active: bool("is_active").notNull().default(true),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [index("app_webhooks_app_id_idx").on(t.app_id), index("app_webhooks_is_active_idx").on(t.is_active)],
);

/** One row per outbound delivery attempt. */
export const outbound_webhook_logs = sqliteTable(
	"outbound_webhook_logs",
	{
		id: id(),
		public_id: publicId(),
		webhook_id: integer("webhook_id")
			.notNull()
			.references(() => app_webhooks.id, { onDelete: "cascade" }),
		app_id: integer("app_id")
			.notNull()
			.references(() => apps.id, { onDelete: "cascade" }),
		/** For example "license.upgraded". */
		event: text("event").notNull(),
		payload: json<unknown>("payload").notNull(),
		/** NULL after a network error. */
		response_status: integer("response_status"),
		/** First 1 KB of the response body. */
		response_body: text("response_body"),
		/** 'success' | 'failed' | 'pending' */
		status: text("status").notNull().default("pending"),
		/** 1-based. */
		attempt: integer("attempt").notNull().default(1),
		duration_ms: integer("duration_ms"),
		error_message: text("error_message"),
		created_at: createdAt(),
	},
	(t) => [
		index("outbound_webhook_logs_webhook_id_idx").on(t.webhook_id),
		index("outbound_webhook_logs_app_id_idx").on(t.app_id),
		index("outbound_webhook_logs_event_idx").on(t.event),
		index("outbound_webhook_logs_status_idx").on(t.status),
		index("outbound_webhook_logs_created_at_idx").on(t.created_at),
	],
);

// ── Replacing Redis ────────────────────────────────────────────────────────────

/**
 * Gateway sessions: the bearer tokens and cookies of apps and dashboards.
 * Replaces the Redis keys session:app:<token> and gateway:session:<token>.
 * Only a SHA-256 of the token is stored.
 */
export const app_sessions = sqliteTable(
	"app_sessions",
	{
		id: id(),
		token_hash: text("token_hash").notNull().unique(),
		user_id: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		/** An app's public id, or 'admin-dashboard' / 'user-dashboard'. */
		app_ref: text("app_ref").notNull(),
		core_session_id: integer("core_session_id").references(() => sessions.id, { onDelete: "cascade" }),
		/** Session metadata and entitlements. */
		data: json("data").notNull().default({}),
		ip_address: text("ip_address"),
		user_agent: text("user_agent"),
		created_at: createdAt(),
		last_seen_at: timestamp("last_seen_at").notNull().default(NOW_MS),
		expires_at: timestamp("expires_at").notNull(),
	},
	(t) => [index("app_sessions_user_id_idx").on(t.user_id), index("app_sessions_expires_at_idx").on(t.expires_at)],
);

export const ONE_TIME_CODE_KINDS = ["exchange", "magic_link", "oauth_state"] as const;
export type OneTimeCodeKind = (typeof ONE_TIME_CODE_KINDS)[number];

/**
 * Single-use codes: session exchange codes, magic links and OAuth state.
 * Replaces the Redis keys exchange:<code> and magic:<token>. Only a SHA-256 of the code
 * is stored, and a code is used up by one DELETE ... RETURNING.
 */
export const one_time_codes = sqliteTable(
	"one_time_codes",
	{
		code_hash: text("code_hash").primaryKey(),
		kind: text("kind", { enum: ONE_TIME_CODE_KINDS }).notNull(),
		payload: json("payload").notNull(),
		expires_at: timestamp("expires_at").notNull(),
		created_at: createdAt(),
	},
	(t) => [index("one_time_codes_expires_at_idx").on(t.expires_at)],
);

/**
 * Fixed-window request counters, one row per limited key (for example an IP and path, or an
 * email and action). Replaces the Redis rate-limit counters wherever the window is longer than
 * the 60 seconds the Workers rate-limit binding supports.
 */
export const rate_limits = sqliteTable(
	"rate_limits",
	{
		key: text("key").primaryKey(),
		count: integer("count").notNull(),
		reset_at: timestamp("reset_at").notNull(),
	},
	(t) => [index("rate_limits_reset_at_idx").on(t.reset_at)],
);

// ── Replacing BullMQ ───────────────────────────────────────────────────────────

export const JOB_STATUS = ["pending", "running", "done", "dead"] as const;
export type JobStatus = (typeof JOB_STATUS)[number];

/** Background work, written in the same batch as the change that causes it. */
export const jobs = sqliteTable(
	"jobs",
	{
		id: id(),
		type: text("type").notNull(),
		payload: json("payload").notNull(),
		status: text("status", { enum: JOB_STATUS }).notNull().default("pending"),
		attempts: integer("attempts").notNull().default(0),
		max_attempts: integer("max_attempts").notNull().default(8),
		run_at: timestamp("run_at").notNull(),
		locked_until: timestamp("locked_until"),
		last_error: text("last_error"),
		/** A second enqueue with the same key is ignored. */
		idempotency_key: text("idempotency_key"),
		created_at: createdAt(),
		updated_at: updatedAt(),
	},
	(t) => [index("jobs_due_idx").on(t.status, t.run_at), uniqueIndex("jobs_idempotency_key_uq").on(t.idempotency_key)],
);
