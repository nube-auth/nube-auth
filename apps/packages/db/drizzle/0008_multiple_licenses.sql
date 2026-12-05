ALTER TABLE "apps" ADD COLUMN "multiple_licenses" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "prices" ADD COLUMN "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "licenses" ADD COLUMN "source_ref" varchar(255) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "licenses" DROP CONSTRAINT "licenses_user_app_unique";--> statement-breakpoint
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_user_app_source_ref_unique" UNIQUE("user_id","app_id","source_ref");
