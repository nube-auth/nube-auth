import { z } from "zod";
import {
	AllowedHostsSchema,
	AppSessionTtlDaysSchema,
	CurrencyCodeSchema,
	DescriptionSchema,
	EmailSchema,
	NameSchema,
	PublicIdSchema,
	RedirectUrisSchema,
	RoleSchema,
	SlugSchema,
	TrialDaysSchema,
} from "./common";
import { PlanSettingsSchema, SecuritySettingsSchema } from "./jsonb";

/**
 * Project Schemas
 */

export const CreateProjectRequestSchema = z.object({
	name: NameSchema,
	description: DescriptionSchema.optional(),
	icon: z.string().optional(),
});

export const UpdateProjectRequestSchema = z.object({
	name: NameSchema.optional(),
	slug: SlugSchema.optional(),
	description: DescriptionSchema,
	icon: z.string().max(50).optional(),
});

export const ProjectDTOSchema = z.object({
	id: PublicIdSchema,
	name: NameSchema,
	slug: SlugSchema,
	description: z.string().optional(),
	icon: z.string().optional(),
	createdAt: z.coerce.date().optional(),
	updatedAt: z.coerce.date().optional(),
	totalApps: z.number().optional(),
	totalUsers: z.number().optional(),
	totalLicenses: z.number().optional(),
	activeLicenses: z.number().optional(),
	totalRevenue: z.number().optional(),
});

export const ProjectsListResponseSchema = z.object({
	projects: z.array(ProjectDTOSchema),
});

/**
 * App Schemas (all camelCase)
 */

const AppIconSchema = z.string().min(1).max(50);
const AppProvidersSchema = z.array(z.enum(["google", "github"]));

export const CreateAppRequestSchema = z.object({
	name: NameSchema,
	slug: SlugSchema.optional(),
	description: DescriptionSchema,
	icon: AppIconSchema.optional(),
	redirectUris: RedirectUrisSchema,
	allowedHosts: AllowedHostsSchema,
	sessionTtlDays: AppSessionTtlDaysSchema.default(28),
	enabledProviders: AppProvidersSchema.optional().default(["google", "github"]),
	requiresLicensing: z.boolean().default(false),
	multipleLicenses: z.boolean().default(false),
	defaultLicensePlan: z
		.object({
			name: NameSchema,
			slug: SlugSchema.optional(),
			description: DescriptionSchema,
			price: z.number().min(0).max(999999.99),
			currency: CurrencyCodeSchema.default("usd"),
			billing_period: z.enum(["none", "monthly", "yearly", "one_time", "custom"]).default("none"),
			trial_days: TrialDaysSchema,
			features: z.record(z.string(), z.any()).optional(),
		})
		.optional(),
});

/**
 * Written out rather than CreateAppRequestSchema.partial(): in zod 4 a field's default still
 * applies inside .partial(), so a PATCH that left a setting out would reset it.
 */
export const UpdateAppRequestSchema = z.object({
	name: NameSchema.optional(),
	slug: SlugSchema.optional(),
	description: z.string().max(500).nullable().optional(),
	icon: AppIconSchema.optional(),
	redirectUris: RedirectUrisSchema.optional(),
	allowedHosts: z.array(z.string()).optional(),
	corsOrigins: z.array(z.string()).optional(),
	sessionTtlDays: z.number().int().min(1).max(365).optional(),
	enabledProviders: AppProvidersSchema.min(1, "Enable at least one sign-in provider").optional(),
	requiresLicensing: z.boolean().optional(),
	multipleLicenses: z.boolean().optional(),
});

/**
 * Internal schemas for JSONB field validation
 * Used when creating/updating apps directly in the database
 */
export const CreateAppSecuritySettingsSchema = SecuritySettingsSchema.partial().extend({
	redirectUris: RedirectUrisSchema,
	allowedHosts: AllowedHostsSchema,
	sessionTtlDays: AppSessionTtlDaysSchema.default(28),
});

export const CreateAppPlanSettingsSchema = PlanSettingsSchema.partial().extend({
	licensingRequired: z.boolean().default(true),
});

/**
 * User Invitation Schemas
 */

export const InviteAppUserRequestSchema = z.object({
	email: EmailSchema,
	plan_id: z.number().int().positive().optional(),
	grant_license: z.boolean().default(false),
	license_duration_days: z.number().int().min(1).max(3650).optional().nullable(),
	custom_message: z.string().max(1000).optional(),
});

export const InviteProjectMemberRequestSchema = z.object({
	email: EmailSchema,
	role: RoleSchema,
	custom_message: z.string().max(1000).optional(),
});

/**
 * License Management Schemas
 */

export const GrantLicenseRequestSchema = z.object({
	user_id: PublicIdSchema,
	plan_id: z.number().int().positive(),
	duration_days: z.number().int().min(1).max(3650).optional().nullable(),
	metadata: z.record(z.string(), z.any()).optional(),
});

export const UpdateLicenseRequestSchema = z.object({
	status: z.enum(["active", "expired", "revoked"]).optional(),
	valid_until: z.number().int().positive().optional().nullable(),
	metadata: z.record(z.string(), z.any()).optional(),
});

/**
 * Plan Management Schemas
 */

export const CreatePlanRequestSchema = z.object({
	name: NameSchema,
	slug: SlugSchema.optional(),
	description: DescriptionSchema,
	price: z.number().min(0).max(999999.99),
	currency: CurrencyCodeSchema,
	billing_period: z.enum(["monthly", "yearly", "one_time", "custom"]),
	trial_days: TrialDaysSchema,
	features: z.record(z.string(), z.any()).optional(),
	is_active: z.boolean().default(true),
});

export const UpdatePlanRequestSchema = CreatePlanRequestSchema.partial();

/**
 * Query Parameter Schemas
 */

export const ListQuerySchema = z.object({
	page: z.coerce.number().int().positive().default(1),
	limit: z.coerce.number().int().positive().max(100).default(20),
	search: z.string().max(255).optional(),
	status: z.enum(["active", "inactive", "all"]).optional(),
});

export const ProjectIdParamSchema = z.object({
	projectId: PublicIdSchema,
});

export const AppIdParamSchema = z.object({
	appId: PublicIdSchema,
});

export const UserIdParamSchema = z.object({
	userId: PublicIdSchema,
});

export const LicenseIdParamSchema = z.object({
	licenseId: PublicIdSchema,
});

export const PlanIdParamSchema = z.object({
	planId: PublicIdSchema,
});

export const AppDTOSchema = z.object({
	id: PublicIdSchema,
	projectId: PublicIdSchema,
	name: NameSchema,
	slug: SlugSchema,
	description: DescriptionSchema.nullish(),
	icon: z.string().optional(),
	redirectUris: z.array(z.string()),
	allowedHosts: z.array(z.string()),
	corsOrigins: z.array(z.string()),
	clientSecret: z.string().nullish(),
	serviceToken: z.string().nullish(),
	sessionTtlDays: z.number(),
	enabledProviders: z.array(z.string()),
	requiresLicensing: z.boolean().optional(),
	multipleLicenses: z.boolean().optional(),
	createdAt: z.coerce.date(),
	updatedAt: z.coerce.date(),
});

export const AppsListResponseSchema = z.object({
	apps: z.array(
		z.object({
			id: PublicIdSchema,
			name: NameSchema,
			slug: SlugSchema,
			description: DescriptionSchema.nullish(),
			icon: z.string().optional(),
			multipleLicenses: z.boolean().optional(),
			createdAt: z.coerce.date().optional(),
		}),
	),
});

/**
 * Project Member Schemas
 */

export const ProjectMemberDTOSchema = z.object({
	id: PublicIdSchema, // Now only accepts public_id strings (like MEM0xxx)
	userId: PublicIdSchema,
	email: EmailSchema.optional(),
	name: z.string().optional(),
	role: RoleSchema,
	createdAt: z.coerce.date(),
});

export const ProjectMembersListResponseSchema = z.object({
	members: z.array(ProjectMemberDTOSchema),
});

export const ProjectOverviewResponseSchema = z.object({
	project: ProjectDTOSchema,
	apps: z.array(
		AppsListResponseSchema.shape.apps.element.pick({ id: true, name: true, icon: true }).extend({
			stats: z
				.object({
					users: z.number(),
					licenses: z.number(),
					/** Dollars only. revenueByCurrency has every currency. */
					revenue: z.number(),
					revenueByCurrency: z.record(z.string(), z.number()),
					testRevenueByCurrency: z.record(z.string(), z.number()),
				})
				.nullable(),
		}),
	),
	members: z.array(
		ProjectMemberDTOSchema.pick({ id: true, userId: true, role: true, createdAt: true }).extend({
			name: z.string().nullable(),
		}),
	),
	stats: z.object({
		totalApps: z.number(),
		totalUsers: z.number(),
		totalLicenses: z.number(),
		activeLicenses: z.number(),
		totalRevenue: z.number(),
		revenueByCurrency: z.record(z.string(), z.number()),
		testRevenueByCurrency: z.record(z.string(), z.number()),
	}),
});

/**
 * License Schemas
 */

export const LicenseDTOSchema = z.object({
	id: PublicIdSchema,
	appId: PublicIdSchema,
	appName: z.string().nullable(),
	projectId: PublicIdSchema.nullable(),
	userName: z.string().nullable(),
	userEmail: z.string().nullable(),
	plan: z.string(),
	status: z.enum(["active", "trialing", "expired", "canceled", "suspended"]),
	validUntil: z.coerce.date().nullable().optional(),
	createdAt: z.coerce.date(),
});

export const LicensesListResponseSchema = z.object({
	licenses: z.array(LicenseDTOSchema),
});

/**
 * Type Exports
 */

export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;
export type ProjectDTO = z.infer<typeof ProjectDTOSchema>;
export type ProjectsListResponse = z.infer<typeof ProjectsListResponseSchema>;

export type CreateAppRequest = z.infer<typeof CreateAppRequestSchema>;
export type UpdateAppRequest = z.infer<typeof UpdateAppRequestSchema>;
export type AppDTO = z.infer<typeof AppDTOSchema>;
export type AppsListResponse = z.infer<typeof AppsListResponseSchema>;

export type ProjectMemberDTO = z.infer<typeof ProjectMemberDTOSchema>;
export type ProjectMembersListResponse = z.infer<typeof ProjectMembersListResponseSchema>;

export type LicenseDTO = z.infer<typeof LicenseDTOSchema>;
export type LicensesListResponse = z.infer<typeof LicensesListResponseSchema>;
