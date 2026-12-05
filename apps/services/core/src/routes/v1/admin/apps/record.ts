import { randomBytes } from "node:crypto";
import { cache, forgetAppReadCache, readCacheKeys } from "@nube-auth/cache";
import {
	appQueries,
	auditLogQueries,
	getDb,
	licenseQueries,
	planQueries,
	projectMemberQueries,
	projectQueries,
	protectSecret,
	userQueries,
} from "@nube-auth/db";
import {
	CreateAppRequestSchema,
	createId,
	idPatterns,
	serializeError,
	UpdateAppRequestSchema,
} from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { requiredParam } from "../../../../utils/route-param.js";
import { generateAppSlug, generatePlanSlug } from "../../../../utils/slug.js";

import { appSettingsResponse, log } from "./shared.js";

const recordRoutes = new Hono();

/**
 * GET /:projectId/apps
 * List apps in a project
 */
recordRoutes.get("/:projectId/apps", async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");

		if (!projectId || !idPatterns.project.test(projectId)) {
			return c.json({ error: "Invalid projectId" }, 400);
		}

		const db = getDb();

		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project) {
			return c.json({ error: "Project not found" }, 404);
		}

		const appsList = await appQueries.findByProjectId(db, project.id);

		return c.json({
			apps: appsList.map((app) => ({
				id: app.public_id,
				name: app.name,
				slug: app.slug,
				...(app.description != null ? { description: app.description } : {}),
				icon: app.icon,
				multipleLicenses: app.multiple_licenses,
				enabledProviders: app.enabled_providers || [],
				createdAt: new Date(app.created_at).toISOString(),
				updatedAt: new Date(app.updated_at).toISOString(),
			})),
			total: appsList.length,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get apps error");
		return c.json({ error: "Failed to get apps" }, 500);
	}
});

/**
 * GET /:projectId/apps/:appId/provider-selection
 * Get the selected payment provider config for an app (if any)
 */
recordRoutes.get("/:projectId/apps/:appId/provider-selection", async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");
		const appId = requiredParam(c, "appId");

		if (!appId || !idPatterns.app.test(appId)) {
			return c.json({ error: "Invalid appId" }, 400);
		}

		const db = getDb();

		const app = await appQueries.findByPublicId(db, appId);
		if (!app) {
			return c.json({ error: "App not found" }, 404);
		}

		// Verify app belongs to project
		if (projectId) {
			const project = await projectQueries.findByPublicId(db, projectId);
			if (!project || app.project_id !== project.id) {
				return c.json({ error: "App not found in this project" }, 404);
			}
		}

		// selected_payment_provider_id removed - use /v1/admin/routing-rules/:appId
		return c.json(
			{
				error: "This endpoint is deprecated. Use /v1/admin/routing-rules/:appId instead",
				migration: {
					oldEndpoint: "/v1/admin/apps/:appId/provider-selection",
					newEndpoint: "/v1/admin/routing-rules/:appId",
				},
			},
			410,
		);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get app provider selection error");
		return c.json({ error: "Failed to get app provider selection" }, 500);
	}
});

/**
 * PATCH /:projectId/apps/:appId/provider-selection
 * Set or clear the selected payment provider config for an app
 * Body: { paymentConfigId?: string | null }
 */
recordRoutes.patch("/:projectId/apps/:appId/provider-selection", async (c: Context) => {
	try {
		return c.json(
			{
				error: "This endpoint is deprecated. Use POST /v1/admin/routing-rules/:appId to create routing rules.",
				deprecated: true,
				newEndpoint: "/v1/admin/routing-rules/:appId",
				help: "Create a routing rule with empty conditions {} for catch-all behavior (equivalent to selected provider).",
			},
			410,
		); // 410 Gone
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Deprecated endpoint called");
		return c.json({ error: "Endpoint deprecated" }, 410);
	}
});

/**
 * POST /:projectId/apps
 * Create a new app
 */
recordRoutes.post("/:projectId/apps", async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");
		const rawBody = await c.req.json();
		const parsed = CreateAppRequestSchema.safeParse(rawBody);

		if (!parsed.success) {
			return c.json({ error: "Invalid request body", details: parsed.error.flatten().fieldErrors }, 400);
		}

		const body = parsed.data;

		if (!projectId || !idPatterns.project.test(projectId)) {
			return c.json({ error: "Invalid projectId" }, 400);
		}

		const userId = c.req.header("X-Nube-User-Id");
		if (!userId) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		// Get project
		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project) {
			return c.json({ error: "Project not found" }, 404);
		}

		// Get user
		const user = await userQueries.findByPublicId(db, userId);
		if (!user) {
			return c.json({ error: "User not found" }, 404);
		}

		// Check authorization
		const member = await projectMemberQueries.findByProjectAndUser(db, project.id, user.id);
		const userMember = member?.[0];
		if (!userMember || (userMember.role !== "owner" && userMember.role !== "admin")) {
			return c.json({ error: "Forbidden" }, 403);
		}

		// Determine app slug:
		//  - If caller provided one, sanitize it and validate uniqueness within the project
		//  - Otherwise, auto-generate from name with random postfix on collision
		let appSlug: string;
		if (body.slug) {
			appSlug = body.slug;
			const existing = await appQueries.findByProjectAndSlug(db, project.id, appSlug);
			if (existing) {
				return c.json(
					{ error: "An app with this slug already exists in this project. Please choose a different one." },
					409,
				);
			}
		} else {
			appSlug = await generateAppSlug(
				(slug) => appQueries.findByProjectAndSlug(db, project.id, slug).then(Boolean),
				body.name,
			);
		}

		// Create app
		const clientSecret = randomBytes(32).toString("hex");
		const protectedClientSecret = protectSecret(clientSecret);
		const newApp = await appQueries.create(db, {
			public_id: createId("app"),
			project_id: project.id,
			name: body.name,
			slug: appSlug,
			description: body.description || null,
			...(body.icon ? { icon: body.icon } : {}),
			enabled_providers: body.enabledProviders,
			client_secret_hash: protectedClientSecret.hash,
			client_secret_enc: protectedClientSecret.enc,
			redirect_uris: (body.redirectUris || []).map((u: string) => {
				try {
					return new URL(u).href;
				} catch {
					return u;
				}
			}),
			allowed_hosts: body.allowedHosts || [],
			session_ttl_days: body.sessionTtlDays ?? 28,
			licensing_required: body.requiresLicensing,
			multiple_licenses: body.multipleLicenses,
			is_active: true,
		});

		// If licensing is enabled and a default plan is provided, create it
		let defaultPlan = null;
		if (body.requiresLicensing && body.defaultLicensePlan) {
			const planSlug = body.defaultLicensePlan.slug
				? body.defaultLicensePlan.slug
				: await generatePlanSlug(
						(slug) => planQueries.findByAppAndSlug(db, newApp.id, slug).then(Boolean),
						appSlug,
						body.defaultLicensePlan.name,
					);
			defaultPlan = await planQueries.create(db, {
				public_id: createId("plan"),
				app_id: newApp.id,
				name: body.defaultLicensePlan.name,
				slug: planSlug,
				description: body.defaultLicensePlan.description || null,
				features: body.defaultLicensePlan.features || {},
				status: "active",
				display_order: 0,
				is_active: true,
			});
			await appQueries.updatePlanSettings(db, newApp.id, { defaultPlanId: defaultPlan.id });
		}

		// Extract JSONB fields
		// Audit log: app created
		try {
			await auditLogQueries.create(db, {
				public_id: createId("auditLog"),
				user_id: user.id,
				project_id: project.id,
				app_id: newApp.id,
				action: "app.created",
				entity_type: "app",
				entity_id: newApp.public_id,
				changes: {
					name: body.name,
					slug: appSlug,
					description: body.description,
					requiresLicensing: body.requiresLicensing,
					multipleLicenses: body.multipleLicenses,
				},
				ip_address: c.req.header("X-Forwarded-For") || c.req.header("X-Real-IP") || null,
			});
		} catch (auditError) {
			log.error({ err: serializeError(auditError as Error) }, "Failed to create audit log");
		}

		return c.json(
			appSettingsResponse(newApp, project.public_id, {
				clientSecret,
				serviceToken: "",
				...(defaultPlan
					? {
							defaultPlan: {
								id: defaultPlan.public_id,
								name: defaultPlan.name,
								slug: defaultPlan.slug,
								description: defaultPlan.description,
							},
						}
					: {}),
			}),
			201,
		);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Create app error");
		return c.json({ error: "Failed to create app" }, 500);
	}
});

/**
 * GET /:projectId/apps/:appId
 * Get app details
 */
recordRoutes.get("/:projectId/apps/:appId", async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");
		const appId = requiredParam(c, "appId");

		if (!appId || !idPatterns.app.test(appId)) {
			return c.json({ error: "Invalid appId" }, 400);
		}

		const db = getDb();

		const app = await appQueries.findByPublicId(db, appId);
		if (!app) {
			return c.json({ error: "App not found" }, 404);
		}

		// Verify app belongs to project
		if (projectId) {
			const project = await projectQueries.findByPublicId(db, projectId);
			if (!project || app.project_id !== project.id) {
				return c.json({ error: "App not found in this project" }, 404);
			}
		}

		// Get project for response
		const project = await projectQueries.findByInternalId_(db, app.project_id);
		if (!project) {
			return c.json({ error: "Project not found" }, 404);
		}

		return c.json(appSettingsResponse(app, project.public_id));
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get app error");
		return c.json({ error: "Failed to get app" }, 500);
	}
});

/**
 * PATCH /:projectId/apps/:appId
 * Update app
 */
recordRoutes.patch("/:projectId/apps/:appId", async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");
		const appId = requiredParam(c, "appId");
		const parsed = UpdateAppRequestSchema.safeParse(await c.req.json());
		if (!parsed.success) {
			return c.json({ error: "Invalid request body", details: parsed.error.flatten().fieldErrors }, 400);
		}
		const {
			name,
			slug,
			description,
			icon,
			enabledProviders,
			redirectUris,
			allowedHosts,
			corsOrigins,
			sessionTtlDays,
			requiresLicensing,
			multipleLicenses,
		} = parsed.data;

		if (!appId || !idPatterns.app.test(appId)) {
			return c.json({ error: "Invalid appId" }, 400);
		}

		const userId = c.req.header("X-Nube-User-Id");
		if (!userId) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		const app = await appQueries.findByPublicId(db, appId);
		if (!app) {
			return c.json({ error: "App not found" }, 404);
		}

		// Verify app belongs to project if projectId provided
		if (projectId) {
			const project = await projectQueries.findByPublicId(db, projectId);
			if (!project || app.project_id !== project.id) {
				return c.json({ error: "App not found in this project" }, 404);
			}
		}

		// Get user
		const user = await userQueries.findByPublicId(db, userId);
		if (!user) {
			return c.json({ error: "User not found" }, 404);
		}

		// Check authorization
		const project = await projectQueries.findByInternalId_(db, app.project_id);
		if (project) {
			const member = await projectMemberQueries.findByProjectAndUser(db, project.id, user.id);
			const userMember = member?.[0];
			if (!userMember || (userMember.role !== "owner" && userMember.role !== "admin")) {
				return c.json({ error: "Forbidden" }, 403);
			}
		}

		if (slug !== undefined && slug !== app.slug) {
			const taken = await appQueries.findByProjectAndSlug(db, app.project_id, slug);
			if (taken && taken.id !== app.id) {
				return c.json(
					{ error: "An app with this slug already exists in this project. Please choose a different one." },
					409,
				);
			}
		}

		// Update app basic fields. updated_at is always set, so a PATCH of security fields
		// alone still has something to write here.
		const updateData: Record<string, any> = { updated_at: new Date() };
		if (name !== undefined) updateData["name"] = name;
		if (slug !== undefined) updateData["slug"] = slug;
		if (description !== undefined) updateData["description"] = description || null;
		if (icon !== undefined) updateData["icon"] = icon;
		if (enabledProviders !== undefined) updateData["enabled_providers"] = enabledProviders;
		if (requiresLicensing !== undefined) updateData["licensing_required"] = requiresLicensing;
		if (multipleLicenses !== undefined) {
			// Turning it off would leave users with several licenses in an app that expects one.
			if (
				!multipleLicenses &&
				app.multiple_licenses &&
				(await licenseQueries.countWithSourceRef(db, app.id)) > 0
			) {
				return c.json(
					{
						error: "Users already hold multiple licenses in this app, so it can't go back to one license each",
					},
					409,
				);
			}
			updateData["multiple_licenses"] = multipleLicenses;
		}

		const results = await appQueries.update(db, app.id, updateData);
		let updated = results;

		if (!updated) {
			return c.json({ error: "App not found" }, 404);
		}

		// Update security_settings fields atomically if any were provided
		const normalizeUri = (uri: string) => {
			try {
				return new URL(uri).href;
			} catch {
				return uri;
			}
		};
		const securityUpdates: Record<string, any> = {};
		if (redirectUris !== undefined) securityUpdates["redirectUris"] = redirectUris.map(normalizeUri);
		if (allowedHosts !== undefined) securityUpdates["allowedHosts"] = allowedHosts;
		if (corsOrigins !== undefined) securityUpdates["corsOrigins"] = corsOrigins;
		if (sessionTtlDays !== undefined) securityUpdates["sessionTtlDays"] = sessionTtlDays;

		if (Object.keys(securityUpdates).length > 0) {
			updated = await appQueries.updateSecuritySettings(db, app.id, securityUpdates);
		}

		// Invalidate the gateway's cached security settings so CORS and allowedHosts
		// enforcement picks up the new values immediately.
		cache.delete(readCacheKeys.securitySettings(app.public_id)).catch((err) => {
			log.warn(
				{ err: serializeError(err as Error), appId: app.public_id },
				"Failed to invalidate app security settings cache",
			);
		});

		const licensingChanges: Record<string, unknown> = {};
		if (requiresLicensing !== undefined && requiresLicensing !== app.licensing_required) {
			licensingChanges["requiresLicensing"] = { from: app.licensing_required, to: requiresLicensing };
		}
		if (multipleLicenses !== undefined && multipleLicenses !== app.multiple_licenses) {
			licensingChanges["multipleLicenses"] = { from: app.multiple_licenses, to: multipleLicenses };
		}
		if (Object.keys(licensingChanges).length > 0) {
			try {
				await auditLogQueries.create(db, {
					public_id: createId("auditLog"),
					user_id: user.id,
					project_id: app.project_id,
					app_id: app.id,
					action: "app.updated",
					entity_type: "app",
					entity_id: app.public_id,
					changes: licensingChanges,
					ip_address: c.req.header("X-Forwarded-For") || c.req.header("X-Real-IP") || null,
				});
			} catch (auditError) {
				log.error({ err: serializeError(auditError as Error) }, "Failed to create audit log");
			}
		}

		// Get project for response
		const projectForResponse = await projectQueries.findByInternalId_(db, updated.project_id);
		if (!projectForResponse) {
			return c.json({ error: "Project not found" }, 404);
		}

		return c.json(appSettingsResponse(updated, projectForResponse.public_id));
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Update app error");
		return c.json({ error: "Failed to update app" }, 500);
	}
});

/**
 * DELETE /:projectId/apps/:appId
 * Soft delete an app
 */
recordRoutes.delete("/:projectId/apps/:appId", async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");
		const appId = requiredParam(c, "appId");

		if (!appId || !idPatterns.app.test(appId)) {
			return c.json({ error: "Invalid appId" }, 400);
		}

		const userId = c.req.header("X-Nube-User-Id");
		if (!userId) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		const app = await appQueries.findByPublicId(db, appId);
		if (!app) {
			return c.json({ error: "App not found" }, 404);
		}

		// Verify app belongs to project if projectId provided
		if (projectId) {
			const project = await projectQueries.findByPublicId(db, projectId);
			if (!project || app.project_id !== project.id) {
				return c.json({ error: "App not found in this project" }, 404);
			}
		}

		// Get user
		const user = await userQueries.findByPublicId(db, userId);
		if (!user) {
			return c.json({ error: "User not found" }, 404);
		}

		// Check authorization
		const project = await projectQueries.findByInternalId_(db, app.project_id);
		if (project) {
			const member = await projectMemberQueries.findByProjectAndUser(db, project.id, user.id);
			const userMember = member?.[0];
			if (!userMember || (userMember.role !== "owner" && userMember.role !== "admin")) {
				return c.json({ error: "Forbidden" }, 403);
			}
		}

		// Delete app
		const deleted = await appQueries.delete(db, app.id);

		if (!deleted) {
			return c.json({ error: "Failed to delete app" }, 500);
		}

		await forgetAppReadCache(app.public_id);

		return c.json({
			message: "App deleted successfully",
			id: deleted.public_id,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Delete app error");
		return c.json({ error: "Failed to delete app" }, 500);
	}
});

export { recordRoutes };
