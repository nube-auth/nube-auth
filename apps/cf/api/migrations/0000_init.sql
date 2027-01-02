CREATE TABLE `app_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`token_hash` text NOT NULL,
	`user_id` integer NOT NULL,
	`app_ref` text NOT NULL,
	`core_session_id` integer,
	`data` text DEFAULT '{}' NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`last_seen_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`core_session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_sessions_token_hash_unique` ON `app_sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `app_sessions_user_id_idx` ON `app_sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `app_sessions_expires_at_idx` ON `app_sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `app_users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`app_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`last_seen_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `app_users_user_id_idx` ON `app_users` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `app_users_app_user_unique` ON `app_users` (`app_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `app_webhooks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`app_id` integer NOT NULL,
	`url` text NOT NULL,
	`secret_enc` text NOT NULL,
	`events` text DEFAULT '[]' NOT NULL,
	`description` text,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_webhooks_public_id_unique` ON `app_webhooks` (`public_id`);--> statement-breakpoint
CREATE INDEX `app_webhooks_app_id_idx` ON `app_webhooks` (`app_id`);--> statement-breakpoint
CREATE INDEX `app_webhooks_is_active_idx` ON `app_webhooks` (`is_active`);--> statement-breakpoint
CREATE TABLE `apps` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`project_id` integer NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`icon` text DEFAULT 'application' NOT NULL,
	`enabled_providers` text DEFAULT '["google"]' NOT NULL,
	`client_secret_hash` text NOT NULL,
	`client_secret_enc` text NOT NULL,
	`service_token_hash` text,
	`service_token_enc` text,
	`redirect_uris` text DEFAULT '[]' NOT NULL,
	`allowed_hosts` text DEFAULT '[]' NOT NULL,
	`cors_origins` text DEFAULT '[]' NOT NULL,
	`session_ttl_days` integer DEFAULT 28 NOT NULL,
	`licensing_required` integer DEFAULT false NOT NULL,
	`multiple_licenses` integer DEFAULT false NOT NULL,
	`default_plan_id` integer,
	`is_active` integer DEFAULT true NOT NULL,
	`is_test` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `apps_public_id_unique` ON `apps` (`public_id`);--> statement-breakpoint
CREATE INDEX `apps_service_token_hash_idx` ON `apps` (`service_token_hash`);--> statement-breakpoint
CREATE INDEX `apps_default_plan_id_idx` ON `apps` (`default_plan_id`);--> statement-breakpoint
CREATE INDEX `apps_is_test_idx` ON `apps` (`is_test`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `apps_project_slug_unique` ON `apps` (`project_id`,`slug`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`user_id` integer NOT NULL,
	`app_id` integer,
	`project_id` integer,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text,
	`changes` text,
	`ip_address` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_logs_public_id_unique` ON `audit_logs` (`public_id`);--> statement-breakpoint
CREATE INDEX `audit_logs_user_id_idx` ON `audit_logs` (`user_id`);--> statement-breakpoint
CREATE INDEX `audit_logs_app_id_idx` ON `audit_logs` (`app_id`);--> statement-breakpoint
CREATE INDEX `audit_logs_project_id_idx` ON `audit_logs` (`project_id`);--> statement-breakpoint
CREATE INDEX `audit_logs_action_idx` ON `audit_logs` (`action`);--> statement-breakpoint
CREATE INDEX `audit_logs_created_at_idx` ON `audit_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `auth_codes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`code` text NOT NULL,
	`user_id` integer NOT NULL,
	`app_id` integer NOT NULL,
	`redirect_uri` text NOT NULL,
	`code_challenge` text,
	`code_challenge_method` text,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_codes_public_id_unique` ON `auth_codes` (`public_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `auth_codes_code_unique` ON `auth_codes` (`code`);--> statement-breakpoint
CREATE INDEX `auth_codes_user_id_idx` ON `auth_codes` (`user_id`);--> statement-breakpoint
CREATE INDEX `auth_codes_expires_at_idx` ON `auth_codes` (`expires_at`);--> statement-breakpoint
CREATE TABLE `email_verifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`email` text NOT NULL,
	`otp_hash` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	`locked_until` integer,
	`consumed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_verifications_public_id_unique` ON `email_verifications` (`public_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `email_verifications_email_unique` ON `email_verifications` (`email`);--> statement-breakpoint
CREATE INDEX `email_verifications_expires_at_idx` ON `email_verifications` (`expires_at`);--> statement-breakpoint
CREATE INDEX `email_verifications_locked_until_idx` ON `email_verifications` (`locked_until`);--> statement-breakpoint
CREATE TABLE `identities` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`user_id` integer NOT NULL,
	`provider` text NOT NULL,
	`provider_user_id` text NOT NULL,
	`email` text,
	`email_verified` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `identities_public_id_unique` ON `identities` (`public_id`);--> statement-breakpoint
CREATE INDEX `identities_user_id_idx` ON `identities` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `identities_provider_user_id_unique` ON `identities` (`provider`,`provider_user_id`);--> statement-breakpoint
CREATE TABLE `invitations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`email` text NOT NULL,
	`app_id` integer NOT NULL,
	`project_id` integer NOT NULL,
	`role` text,
	`plan_id` integer NOT NULL,
	`license_duration_days` integer,
	`custom_message` text,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`consumed_at` integer,
	`consumed_by_user_id` integer,
	`deleted_at` integer,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`consumed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_public_id_unique` ON `invitations` (`public_id`);--> statement-breakpoint
CREATE INDEX `invitations_app_id_idx` ON `invitations` (`app_id`);--> statement-breakpoint
CREATE INDEX `invitations_project_id_idx` ON `invitations` (`project_id`);--> statement-breakpoint
CREATE INDEX `invitations_plan_id_idx` ON `invitations` (`plan_id`);--> statement-breakpoint
CREATE INDEX `invitations_expires_at_idx` ON `invitations` (`expires_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_email_app_unique` ON `invitations` (`email`,`app_id`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 8 NOT NULL,
	`run_at` integer NOT NULL,
	`locked_until` integer,
	`last_error` text,
	`idempotency_key` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `jobs_due_idx` ON `jobs` (`status`,`run_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_idempotency_key_uq` ON `jobs` (`idempotency_key`);--> statement-breakpoint
CREATE TABLE `license_activations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`license_id` integer NOT NULL,
	`device_id` text NOT NULL,
	`device_name` text,
	`device_type` text,
	`ip_address` text,
	`user_agent` text,
	`last_seen_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`deactivated_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`license_id`) REFERENCES `licenses`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `license_activations_public_id_unique` ON `license_activations` (`public_id`);--> statement-breakpoint
CREATE INDEX `license_activations_device_id_idx` ON `license_activations` (`device_id`);--> statement-breakpoint
CREATE INDEX `license_activations_last_seen_at_idx` ON `license_activations` (`last_seen_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `license_activations_license_device_unique` ON `license_activations` (`license_id`,`device_id`);--> statement-breakpoint
CREATE TABLE `license_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`license_id` integer NOT NULL,
	`change_type` text NOT NULL,
	`old_value` text,
	`new_value` text,
	`reason` text NOT NULL,
	`changed_by_user_id` integer,
	`changed_by_system` integer DEFAULT false NOT NULL,
	`payment_transaction_id` integer,
	`notes` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`license_id`) REFERENCES `licenses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`changed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_transaction_id`) REFERENCES `payment_transactions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `license_history_public_id_unique` ON `license_history` (`public_id`);--> statement-breakpoint
CREATE INDEX `license_history_license_id_idx` ON `license_history` (`license_id`);--> statement-breakpoint
CREATE INDEX `license_history_change_type_idx` ON `license_history` (`change_type`);--> statement-breakpoint
CREATE INDEX `license_history_reason_idx` ON `license_history` (`reason`);--> statement-breakpoint
CREATE INDEX `license_history_created_at_idx` ON `license_history` (`created_at`);--> statement-breakpoint
CREATE TABLE `licenses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`user_id` integer NOT NULL,
	`app_id` integer NOT NULL,
	`plan_id` integer NOT NULL,
	`price_id` integer,
	`status` text DEFAULT 'active' NOT NULL,
	`valid_until` integer,
	`source` text DEFAULT 'purchase' NOT NULL,
	`source_ref` text DEFAULT '' NOT NULL,
	`max_activations` integer,
	`metadata` text,
	`is_test` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`price_id`) REFERENCES `prices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `licenses_public_id_unique` ON `licenses` (`public_id`);--> statement-breakpoint
CREATE INDEX `licenses_app_id_idx` ON `licenses` (`app_id`);--> statement-breakpoint
CREATE INDEX `licenses_plan_id_idx` ON `licenses` (`plan_id`);--> statement-breakpoint
CREATE INDEX `licenses_price_id_idx` ON `licenses` (`price_id`);--> statement-breakpoint
CREATE INDEX `licenses_status_idx` ON `licenses` (`status`);--> statement-breakpoint
CREATE INDEX `licenses_is_test_idx` ON `licenses` (`is_test`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `licenses_user_app_source_ref_unique` ON `licenses` (`user_id`,`app_id`,`source_ref`);--> statement-breakpoint
CREATE TABLE `one_time_codes` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`payload` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `one_time_codes_expires_at_idx` ON `one_time_codes` (`expires_at`);--> statement-breakpoint
CREATE TABLE `outbound_webhook_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`webhook_id` integer NOT NULL,
	`app_id` integer NOT NULL,
	`event` text NOT NULL,
	`payload` text NOT NULL,
	`response_status` integer,
	`response_body` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`duration_ms` integer,
	`error_message` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`webhook_id`) REFERENCES `app_webhooks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `outbound_webhook_logs_public_id_unique` ON `outbound_webhook_logs` (`public_id`);--> statement-breakpoint
CREATE INDEX `outbound_webhook_logs_webhook_id_idx` ON `outbound_webhook_logs` (`webhook_id`);--> statement-breakpoint
CREATE INDEX `outbound_webhook_logs_app_id_idx` ON `outbound_webhook_logs` (`app_id`);--> statement-breakpoint
CREATE INDEX `outbound_webhook_logs_event_idx` ON `outbound_webhook_logs` (`event`);--> statement-breakpoint
CREATE INDEX `outbound_webhook_logs_status_idx` ON `outbound_webhook_logs` (`status`);--> statement-breakpoint
CREATE INDEX `outbound_webhook_logs_created_at_idx` ON `outbound_webhook_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `payment_provider_configs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`project_id` integer NOT NULL,
	`name` text,
	`provider` text NOT NULL,
	`environment` text NOT NULL,
	`credentials` text NOT NULL,
	`webhook_secret_enc` text,
	`is_active` integer DEFAULT true NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`metadata` text,
	`created_by_user_id` integer,
	`updated_by_user_id` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_provider_configs_public_id_unique` ON `payment_provider_configs` (`public_id`);--> statement-breakpoint
CREATE INDEX `payment_provider_configs_project_id_idx` ON `payment_provider_configs` (`project_id`);--> statement-breakpoint
CREATE INDEX `payment_provider_configs_provider_idx` ON `payment_provider_configs` (`provider`);--> statement-breakpoint
CREATE INDEX `payment_provider_configs_is_default_idx` ON `payment_provider_configs` (`is_default`);--> statement-breakpoint
CREATE TABLE `payment_routing_rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`app_id` integer NOT NULL,
	`priority` integer DEFAULT 100 NOT NULL,
	`conditions` text DEFAULT '{}' NOT NULL,
	`provider_config_id` integer NOT NULL,
	`traffic_percentage` integer DEFAULT 100 NOT NULL,
	`name` text,
	`description` text,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`provider_config_id`) REFERENCES `payment_provider_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_routing_rules_public_id_unique` ON `payment_routing_rules` (`public_id`);--> statement-breakpoint
CREATE INDEX `idx_routing_rules_app_priority` ON `payment_routing_rules` (`app_id`,`priority`);--> statement-breakpoint
CREATE INDEX `idx_routing_rules_provider` ON `payment_routing_rules` (`provider_config_id`);--> statement-breakpoint
CREATE TABLE `payment_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`purchase_id` integer NOT NULL,
	`license_id` integer NOT NULL,
	`provider_config_id` integer NOT NULL,
	`provider` text NOT NULL,
	`provider_transaction_id` text NOT NULL,
	`provider_customer_id` text,
	`type` text NOT NULL,
	`status` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`currency` text DEFAULT 'usd' NOT NULL,
	`discount_applied_cents` integer DEFAULT 0 NOT NULL,
	`discount_applied` integer DEFAULT false NOT NULL,
	`promotion_id` integer,
	`promotion_code_id` integer,
	`provider_discount_id` text,
	`description` text,
	`metadata` text,
	`transaction_date` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`dispute_reason` text,
	`resolved_at` integer,
	`created_by_user_id` integer,
	`notes` text,
	FOREIGN KEY (`purchase_id`) REFERENCES `purchases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`license_id`) REFERENCES `licenses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_config_id`) REFERENCES `payment_provider_configs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`promotion_id`) REFERENCES `promotions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`promotion_code_id`) REFERENCES `promotion_codes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_transactions_public_id_unique` ON `payment_transactions` (`public_id`);--> statement-breakpoint
CREATE INDEX `payment_transactions_license_id_idx` ON `payment_transactions` (`license_id`);--> statement-breakpoint
CREATE INDEX `payment_transactions_purchase_id_idx` ON `payment_transactions` (`purchase_id`);--> statement-breakpoint
CREATE INDEX `payment_transactions_provider_transaction_idx` ON `payment_transactions` (`provider_transaction_id`);--> statement-breakpoint
CREATE INDEX `payment_transactions_type_idx` ON `payment_transactions` (`type`);--> statement-breakpoint
CREATE INDEX `payment_transactions_status_idx` ON `payment_transactions` (`status`);--> statement-breakpoint
CREATE INDEX `payment_transactions_transaction_date_idx` ON `payment_transactions` (`transaction_date`);--> statement-breakpoint
CREATE INDEX `payment_transactions_promotion_id_idx` ON `payment_transactions` (`promotion_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `payment_transactions_provider_id_unique` ON `payment_transactions` (`provider_config_id`,`provider_transaction_id`);--> statement-breakpoint
CREATE TABLE `plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`app_id` integer NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`features` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`display_order` integer DEFAULT 0 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plans_public_id_unique` ON `plans` (`public_id`);--> statement-breakpoint
CREATE INDEX `plans_slug_idx` ON `plans` (`slug`);--> statement-breakpoint
CREATE INDEX `plans_status_idx` ON `plans` (`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `plans_app_slug_unique` ON `plans` (`app_id`,`slug`);--> statement-breakpoint
CREATE TABLE `price_provider_refs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`price_id` integer NOT NULL,
	`provider_config_id` integer NOT NULL,
	`provider` text NOT NULL,
	`external_price_id` text NOT NULL,
	`external_product_id` text,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`price_id`) REFERENCES `prices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_config_id`) REFERENCES `payment_provider_configs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `price_provider_refs_public_id_unique` ON `price_provider_refs` (`public_id`);--> statement-breakpoint
CREATE INDEX `price_provider_refs_provider_config_id_idx` ON `price_provider_refs` (`provider_config_id`);--> statement-breakpoint
CREATE INDEX `price_provider_refs_external_price_id_idx` ON `price_provider_refs` (`external_price_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `price_provider_refs_unique` ON `price_provider_refs` (`price_id`,`provider_config_id`);--> statement-breakpoint
CREATE TABLE `prices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`plan_id` integer NOT NULL,
	`app_id` integer NOT NULL,
	`billing_type` text NOT NULL,
	`interval` text,
	`amount_cents` integer NOT NULL,
	`currency` text DEFAULT 'usd' NOT NULL,
	`duration_days` integer,
	`metadata` text DEFAULT '{}' NOT NULL,
	`trial_enabled` integer DEFAULT false NOT NULL,
	`trial_days` integer,
	`external_provider` text,
	`external_price_id` text,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `prices_public_id_unique` ON `prices` (`public_id`);--> statement-breakpoint
CREATE INDEX `prices_plan_id_idx` ON `prices` (`plan_id`);--> statement-breakpoint
CREATE INDEX `prices_app_id_idx` ON `prices` (`app_id`);--> statement-breakpoint
CREATE INDEX `prices_billing_type_idx` ON `prices` (`billing_type`);--> statement-breakpoint
CREATE INDEX `prices_external_price_id_idx` ON `prices` (`external_price_id`);--> statement-breakpoint
CREATE TABLE `project_invitations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`project_id` integer NOT NULL,
	`email` text NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`invited_by_user_id` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`accepted_at` integer,
	`accepted_by_user_id` integer,
	`deleted_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invited_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`accepted_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_invitations_public_id_unique` ON `project_invitations` (`public_id`);--> statement-breakpoint
CREATE INDEX `project_invitations_project_email_idx` ON `project_invitations` (`project_id`,`email`);--> statement-breakpoint
CREATE INDEX `project_invitations_email_idx` ON `project_invitations` (`email`);--> statement-breakpoint
CREATE INDEX `project_invitations_expires_at_idx` ON `project_invitations` (`expires_at`);--> statement-breakpoint
CREATE TABLE `project_members` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`project_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_members_public_id_unique` ON `project_members` (`public_id`);--> statement-breakpoint
CREATE INDEX `project_members_user_id_idx` ON `project_members` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `project_members_project_user_unique` ON `project_members` (`project_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`icon` text DEFAULT 'folder' NOT NULL,
	`owner_user_id` integer NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_public_id_unique` ON `projects` (`public_id`);--> statement-breakpoint
CREATE INDEX `projects_owner_user_id_idx` ON `projects` (`owner_user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `projects_slug_unique` ON `projects` (`slug`);--> statement-breakpoint
CREATE TABLE `promotion_codes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`promotion_id` integer NOT NULL,
	`app_id` integer NOT NULL,
	`code` text NOT NULL,
	`max_uses` integer,
	`current_uses` integer DEFAULT 0 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`promotion_id`) REFERENCES `promotions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `promotion_codes_public_id_unique` ON `promotion_codes` (`public_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `promotion_codes_code_unique` ON `promotion_codes` (`code`);--> statement-breakpoint
CREATE INDEX `promotion_codes_promotion_id_idx` ON `promotion_codes` (`promotion_id`);--> statement-breakpoint
CREATE INDEX `promotion_codes_app_id_idx` ON `promotion_codes` (`app_id`);--> statement-breakpoint
CREATE INDEX `promotion_codes_is_active_idx` ON `promotion_codes` (`is_active`);--> statement-breakpoint
CREATE TABLE `promotion_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`promotion_id` integer NOT NULL,
	`plan_id` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`promotion_id`) REFERENCES `promotions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `promotion_plans_plan_id_idx` ON `promotion_plans` (`plan_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `promotion_plans_promo_plan_unique` ON `promotion_plans` (`promotion_id`,`plan_id`);--> statement-breakpoint
CREATE TABLE `promotion_provider_refs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`promotion_id` integer NOT NULL,
	`provider_config_id` integer NOT NULL,
	`provider_coupon_id` text NOT NULL,
	`provider_object_type` text DEFAULT 'coupon' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`promotion_id`) REFERENCES `promotions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_config_id`) REFERENCES `payment_provider_configs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `promotion_provider_refs_public_id_unique` ON `promotion_provider_refs` (`public_id`);--> statement-breakpoint
CREATE INDEX `promotion_provider_refs_provider_config_id_idx` ON `promotion_provider_refs` (`provider_config_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `promotion_provider_refs_promo_provider_unique` ON `promotion_provider_refs` (`promotion_id`,`provider_config_id`);--> statement-breakpoint
CREATE TABLE `promotion_redemptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`promotion_code_id` integer NOT NULL,
	`purchase_id` integer NOT NULL,
	`app_id` integer NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` integer NOT NULL,
	`discount_cents` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`promotion_code_id`) REFERENCES `promotion_codes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`purchase_id`) REFERENCES `purchases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `promotion_redemptions_public_id_unique` ON `promotion_redemptions` (`public_id`);--> statement-breakpoint
CREATE INDEX `promotion_redemptions_promotion_code_id_idx` ON `promotion_redemptions` (`promotion_code_id`);--> statement-breakpoint
CREATE INDEX `promotion_redemptions_purchase_id_idx` ON `promotion_redemptions` (`purchase_id`);--> statement-breakpoint
CREATE INDEX `promotion_redemptions_app_id_idx` ON `promotion_redemptions` (`app_id`);--> statement-breakpoint
CREATE INDEX `promotion_redemptions_subject_idx` ON `promotion_redemptions` (`subject_type`,`subject_id`);--> statement-breakpoint
CREATE TABLE `promotions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`app_id` integer NOT NULL,
	`name` text NOT NULL,
	`discount_type` text NOT NULL,
	`discount_value` integer NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer,
	`allowed_intervals` text,
	`is_new_customers_only` integer DEFAULT false NOT NULL,
	`max_redemptions` integer,
	`current_redemptions` integer DEFAULT 0 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `promotions_public_id_unique` ON `promotions` (`public_id`);--> statement-breakpoint
CREATE INDEX `promotions_app_id_idx` ON `promotions` (`app_id`);--> statement-breakpoint
CREATE INDEX `promotions_is_active_idx` ON `promotions` (`is_active`);--> statement-breakpoint
CREATE TABLE `provider_usage_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`provider_type` text NOT NULL,
	`provider_id` integer NOT NULL,
	`app_id` integer,
	`user_id` integer,
	`operation` text NOT NULL,
	`status` text NOT NULL,
	`error_message` text,
	`metadata` text,
	`ip_address` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `provider_usage_logs_provider_id_idx` ON `provider_usage_logs` (`provider_id`);--> statement-breakpoint
CREATE INDEX `provider_usage_logs_app_id_idx` ON `provider_usage_logs` (`app_id`);--> statement-breakpoint
CREATE INDEX `provider_usage_logs_created_at_idx` ON `provider_usage_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `provider_usage_logs_status_idx` ON `provider_usage_logs` (`status`);--> statement-breakpoint
CREATE INDEX `provider_usage_logs_type_operation_idx` ON `provider_usage_logs` (`provider_type`,`operation`);--> statement-breakpoint
CREATE TABLE `purchases` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`app_id` integer NOT NULL,
	`subject_type` text DEFAULT 'user' NOT NULL,
	`subject_id` integer NOT NULL,
	`price_id` integer NOT NULL,
	`provider_config_id` integer NOT NULL,
	`promotion_code_id` integer,
	`provider_session_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`payment_transaction_id` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`price_id`) REFERENCES `prices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_config_id`) REFERENCES `payment_provider_configs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchases_public_id_unique` ON `purchases` (`public_id`);--> statement-breakpoint
CREATE INDEX `purchases_app_id_idx` ON `purchases` (`app_id`);--> statement-breakpoint
CREATE INDEX `purchases_subject_idx` ON `purchases` (`subject_type`,`subject_id`);--> statement-breakpoint
CREATE INDEX `purchases_status_idx` ON `purchases` (`status`);--> statement-breakpoint
CREATE INDEX `purchases_provider_session_id_idx` ON `purchases` (`provider_session_id`);--> statement-breakpoint
CREATE INDEX `purchases_payment_transaction_id_idx` ON `purchases` (`payment_transaction_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`user_id` integer NOT NULL,
	`app_id` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`last_seen_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`ip_address` text,
	`user_agent` text,
	`country` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_public_id_unique` ON `sessions` (`public_id`);--> statement-breakpoint
CREATE INDEX `sessions_user_id_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_app_id_idx` ON `sessions` (`app_id`);--> statement-breakpoint
CREATE INDEX `sessions_expires_at_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`user_id` integer NOT NULL,
	`app_id` integer NOT NULL,
	`license_id` integer NOT NULL,
	`price_id` integer NOT NULL,
	`provider_config_id` integer NOT NULL,
	`provider` text NOT NULL,
	`provider_subscription_id` text NOT NULL,
	`provider_customer_id` text,
	`status` text NOT NULL,
	`billing_interval` text NOT NULL,
	`billing_period_start` integer,
	`billing_period_end` integer,
	`next_billing_date` integer,
	`grace_period_end` integer,
	`cancel_at_period_end` integer DEFAULT false NOT NULL,
	`canceled_at` integer,
	`ended_at` integer,
	`trial_start` integer,
	`trial_end` integer,
	`amount_cents` integer NOT NULL,
	`currency` text DEFAULT 'usd' NOT NULL,
	`metadata` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`license_id`) REFERENCES `licenses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`price_id`) REFERENCES `prices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_config_id`) REFERENCES `payment_provider_configs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_public_id_unique` ON `subscriptions` (`public_id`);--> statement-breakpoint
CREATE INDEX `subscriptions_user_id_idx` ON `subscriptions` (`user_id`);--> statement-breakpoint
CREATE INDEX `subscriptions_app_id_idx` ON `subscriptions` (`app_id`);--> statement-breakpoint
CREATE INDEX `subscriptions_license_id_idx` ON `subscriptions` (`license_id`);--> statement-breakpoint
CREATE INDEX `subscriptions_price_id_idx` ON `subscriptions` (`price_id`);--> statement-breakpoint
CREATE INDEX `subscriptions_provider_subscription_id_idx` ON `subscriptions` (`provider_subscription_id`);--> statement-breakpoint
CREATE INDEX `subscriptions_status_idx` ON `subscriptions` (`status`);--> statement-breakpoint
CREATE INDEX `subscriptions_next_billing_date_idx` ON `subscriptions` (`next_billing_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_provider_sub_unique` ON `subscriptions` (`provider_config_id`,`provider_subscription_id`);--> statement-breakpoint
CREATE TABLE `test_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`admin_id` integer NOT NULL,
	`provider` text NOT NULL,
	`mode` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`test_app_id` integer,
	`test_user_id` integer,
	`plan_id` text,
	`checkout_url` text,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`admin_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`test_app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`test_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `test_sessions_public_id_unique` ON `test_sessions` (`public_id`);--> statement-breakpoint
CREATE INDEX `test_sessions_admin_id_idx` ON `test_sessions` (`admin_id`);--> statement-breakpoint
CREATE INDEX `test_sessions_provider_idx` ON `test_sessions` (`provider`);--> statement-breakpoint
CREATE INDEX `test_sessions_status_idx` ON `test_sessions` (`status`);--> statement-breakpoint
CREATE INDEX `test_sessions_expires_at_idx` ON `test_sessions` (`expires_at`);--> statement-breakpoint
CREATE INDEX `test_sessions_created_at_idx` ON `test_sessions` (`created_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`primary_email` text,
	`primary_email_verified` integer DEFAULT false NOT NULL,
	`name` text,
	`avatar_url` text,
	`is_test` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_public_id_unique` ON `users` (`public_id`);--> statement-breakpoint
CREATE INDEX `users_primary_email_idx` ON `users` (`primary_email`);--> statement-breakpoint
CREATE INDEX `users_is_test_idx` ON `users` (`is_test`,`created_at`);--> statement-breakpoint
CREATE TABLE `webhook_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text NOT NULL,
	`provider` text NOT NULL,
	`event_type` text NOT NULL,
	`event_id` text,
	`request_body` text NOT NULL,
	`request_headers` text,
	`signature` text,
	`ip_address` text,
	`status` text DEFAULT 'not_started' NOT NULL,
	`received_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`processing_started_at` integer,
	`processing_completed_at` integer,
	`processing_duration_ms` integer,
	`payment_transaction_id` integer,
	`license_id` integer,
	`error_message` text,
	`error_stack` text,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`last_retry_at` integer,
	`response_status` integer,
	`response_body` text,
	`metadata` text,
	`notes` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`payment_transaction_id`) REFERENCES `payment_transactions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`license_id`) REFERENCES `licenses`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhook_logs_public_id_unique` ON `webhook_logs` (`public_id`);--> statement-breakpoint
CREATE INDEX `webhook_logs_event_type_idx` ON `webhook_logs` (`event_type`);--> statement-breakpoint
CREATE INDEX `webhook_logs_event_id_idx` ON `webhook_logs` (`event_id`);--> statement-breakpoint
CREATE INDEX `webhook_logs_status_idx` ON `webhook_logs` (`status`);--> statement-breakpoint
CREATE INDEX `webhook_logs_received_at_idx` ON `webhook_logs` (`received_at`);--> statement-breakpoint
CREATE INDEX `webhook_logs_payment_transaction_id_idx` ON `webhook_logs` (`payment_transaction_id`);--> statement-breakpoint
CREATE INDEX `webhook_logs_license_id_idx` ON `webhook_logs` (`license_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `webhook_logs_provider_event_unique` ON `webhook_logs` (`provider`,`event_id`);