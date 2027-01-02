ALTER TABLE `webhook_logs` ADD `provider_config_id` integer REFERENCES payment_provider_configs(id);--> statement-breakpoint
CREATE INDEX `webhook_logs_provider_config_id_idx` ON `webhook_logs` (`provider_config_id`);--> statement-breakpoint
UPDATE `webhook_logs` SET `provider_config_id` = (
	SELECT `id` FROM `payment_provider_configs`
	WHERE `public_id` = coalesce(json_extract(`webhook_logs`.`metadata`, '$.providerConfigId'), json_extract(`webhook_logs`.`metadata`, '$.providerConfigPublicId'))
);--> statement-breakpoint
UPDATE `webhook_logs` SET `status` = 'signature_failed'
WHERE `status` IN ('not_started', 'picked', 'processing', 'failed') AND coalesce(json_extract(`metadata`, '$.stage'), '') <> 'verified';