import { randomBytes } from "node:crypto";
import { createId, idPatterns, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import {
	appQueries,
	auditLogQueries,
	getDb,
	projectMemberQueries,
	projectQueries,
	protectSecret,
	revealStoredSecret,
} from "../../../db/index.ts";
import { getClientIp } from "../../../platform/client-info.ts";
import { requireTwoFactor } from "../../../platform/two-factor.ts";
import { requiredParam } from "../../../utils/route-param.ts";

import { log } from "./shared.ts";

const credentialRoutes = new Hono();

/**
 * GET /:projectId/apps/:appId/api-keys/:key
 * Reveal one actual (unmasked) secret of an app: clientSecret or serviceToken.
 * Only accessible to project owners and admins.
 */
credentialRoutes.get("/:projectId/apps/:appId/api-keys/:key", requireTwoFactor, async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");
		const appId = requiredParam(c, "appId");

		if (!appId || !idPatterns.app.test(appId)) {
			return c.json({ error: "Invalid appId" }, 400);
		}
		const key = requiredParam(c, "key");
		if (key !== "clientSecret" && key !== "serviceToken") return c.json({ error: "Unknown key" }, 404);

		const userId = c.get("auth")?.userId;
		if (!userId) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		const app = await appQueries.findByPublicId(db, appId);
		if (!app) {
			return c.json({ error: "App not found" }, 404);
		}

		// Verify app belongs to project
		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project || app.project_id !== project.id) {
			return c.json({ error: "App not found in this project" }, 404);
		}

		// Check authorization — owner or admin only
		const user = c.get("auth")?.user;
		if (!user) {
			return c.json({ error: "User not found" }, 404);
		}
		const member = await projectMemberQueries.findByProjectAndUser(db, project.id, user.id);
		const userMember = member?.[0];
		if (!userMember || (userMember.role !== "owner" && userMember.role !== "admin")) {
			return c.json({ error: "Forbidden" }, 403);
		}

		return c.json({
			[key]:
				key === "clientSecret"
					? revealStoredSecret({ clientSecretEnc: app.client_secret_enc }, "clientSecretEnc")
					: revealStoredSecret(
							app.service_token_enc ? { serviceTokenEnc: app.service_token_enc } : null,
							"serviceTokenEnc",
						),
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Get api-keys error");
		return c.json({ error: "Failed to get API keys" }, 500);
	}
});

/**
 * POST /:projectId/apps/:appId/regenerate-secret
 * Rotate the clientSecret. Returns the new secret (shown once).
 */
credentialRoutes.post("/:projectId/apps/:appId/regenerate-secret", requireTwoFactor, async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");
		const appId = requiredParam(c, "appId");

		if (!appId || !idPatterns.app.test(appId)) {
			return c.json({ error: "Invalid appId" }, 400);
		}

		const userId = c.get("auth")?.userId;
		if (!userId) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		const app = await appQueries.findByPublicId(db, appId);
		if (!app) {
			return c.json({ error: "App not found" }, 404);
		}

		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project || app.project_id !== project.id) {
			return c.json({ error: "App not found in this project" }, 404);
		}

		const user = c.get("auth")?.user;
		if (!user) {
			return c.json({ error: "User not found" }, 404);
		}
		const member = await projectMemberQueries.findByProjectAndUser(db, project.id, user.id);
		const userMember = member?.[0];
		if (!userMember || (userMember.role !== "owner" && userMember.role !== "admin")) {
			return c.json({ error: "Forbidden" }, 403);
		}

		const clientSecret = randomBytes(32).toString("hex");
		const protectedClientSecret = protectSecret(clientSecret);
		await appQueries.updateAppTokens(db, app.id, {
			clientSecretHash: protectedClientSecret.hash,
			clientSecretEnc: protectedClientSecret.enc,
		});
		try {
			await auditLogQueries.create(db, {
				public_id: createId("auditLog"),
				user_id: user.id,
				project_id: project.id,
				app_id: app.id,
				action: "app.secret.regenerated",
				entity_type: "app",
				entity_id: app.public_id,
				changes: {},
				ip_address: getClientIp(c),
			});
		} catch (auditError) {
			log.error({ err: serializeError(auditError as Error) }, "Failed to create audit log");
		}

		return c.json({ clientSecret });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Regenerate secret error");
		return c.json({ error: "Failed to regenerate client secret" }, 500);
	}
});

/**
 * POST /:projectId/apps/:appId/regenerate-token
 * Rotate (or generate for the first time) the serviceToken.
 * This token is used by trusted backend services as X-Nube-Service-Token.
 * Returns the new token (shown once).
 */
credentialRoutes.post("/:projectId/apps/:appId/regenerate-token", requireTwoFactor, async (c: Context) => {
	try {
		const projectId = requiredParam(c, "projectId");
		const appId = requiredParam(c, "appId");

		if (!appId || !idPatterns.app.test(appId)) {
			return c.json({ error: "Invalid appId" }, 400);
		}

		const userId = c.get("auth")?.userId;
		if (!userId) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		const app = await appQueries.findByPublicId(db, appId);
		if (!app) {
			return c.json({ error: "App not found" }, 404);
		}

		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project || app.project_id !== project.id) {
			return c.json({ error: "App not found in this project" }, 404);
		}

		const user = c.get("auth")?.user;
		if (!user) {
			return c.json({ error: "User not found" }, 404);
		}
		const member = await projectMemberQueries.findByProjectAndUser(db, project.id, user.id);
		const userMember = member?.[0];
		if (!userMember || (userMember.role !== "owner" && userMember.role !== "admin")) {
			return c.json({ error: "Forbidden" }, 403);
		}

		const serviceToken = randomBytes(32).toString("hex");
		const protectedServiceToken = protectSecret(serviceToken);
		await appQueries.updateAppTokens(db, app.id, {
			serviceTokenHash: protectedServiceToken.hash,
			serviceTokenEnc: protectedServiceToken.enc,
		});

		try {
			await auditLogQueries.create(db, {
				public_id: createId("auditLog"),
				user_id: user.id,
				project_id: project.id,
				app_id: app.id,
				action: "app.token.regenerated",
				entity_type: "app",
				entity_id: app.public_id,
				changes: {},
				ip_address: getClientIp(c),
			});
		} catch (auditError) {
			log.error({ err: serializeError(auditError as Error) }, "Failed to create audit log");
		}

		return c.json({ serviceToken });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Regenerate token error");
		return c.json({ error: "Failed to regenerate service token" }, 500);
	}
});

export { credentialRoutes };
