import { createId, EmailSchema, idPatterns, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { hitCounter } from "#runtime/rate-limit.ts";
import {
	auditLogQueries,
	getDb,
	inIds,
	projectInvitationQueries,
	projectMemberQueries,
	projectQueries,
	userQueries,
	users,
} from "../../db/index.ts";
import { teamInvite } from "../../emails.ts";
import { enqueueEmail } from "../../platform/background.ts";
import { getClientIp } from "../../platform/client-info.ts";
import { createLogger } from "../../platform/logger.ts";

const log = createLogger("admin-members-routes");

export const membersRouter = new Hono();

/**
 * GET /:projectId/members
 * List team members for a project
 */
membersRouter.get("/:projectId/members", async (c: Context) => {
	try {
		const projectId = c.req.param("projectId");

		if (!projectId || !idPatterns.project.test(projectId)) {
			return c.json({ error: "Invalid projectId" }, 400);
		}

		const db = getDb();

		// Get project
		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project) {
			return c.json({ error: "Project not found" }, 404);
		}

		// Get all members with user details
		const members = await projectMemberQueries.findByProjectId(db, project.id);

		const memberUserIds = [...new Set(members.map((member) => member.user_id))];
		const memberUsers = memberUserIds.length
			? await db.select().from(users).where(inIds(users.id, memberUserIds))
			: [];
		const membersByUserId = new Map(memberUsers.map((user) => [user.id, user]));
		const membersList = members.map((member) => {
			const user = membersByUserId.get(member.user_id);
			return {
				id: member.public_id,
				userId: user?.public_id || "unknown",
				email: user?.primary_email || "unknown",
				name: user?.name || null,
				role: member.role,
				createdAt: new Date(member.created_at).toISOString(),
			};
		});

		return c.json({
			members: membersList,
			total: membersList.length,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "List members error");
		return c.json({ error: "Failed to list members" }, 500);
	}
});

const InviteSchema = z.object({
	email: z.string().trim().toLowerCase().pipe(EmailSchema.max(255)),
	// Ownership is never given by invitation, the same as when changing a member's role.
	role: z.enum(["member", "admin"]).default("member"),
});
/** Each one is an email to an address the sender chose. */
const INVITES_PER_DAY = 50;

/**
 * POST /:projectId/members
 * Invite someone. They become a member when they accept, also if they have an account already.
 */
membersRouter.post("/:projectId/members", async (c: Context) => {
	try {
		const projectId = c.req.param("projectId");
		if (!projectId || !idPatterns.project.test(projectId)) {
			return c.json({ error: "Invalid projectId" }, 400);
		}
		const parsed = InviteSchema.safeParse(await c.req.json().catch(() => null));
		if (!parsed.success) {
			const badEmail = parsed.error.issues[0]?.path[0] !== "role";
			return c.json(
				{ error: badEmail ? "Enter a valid email address" : "The role must be member or admin" },
				400,
			);
		}
		const { email, role } = parsed.data;

		const requestingUser = c.get("auth")?.user;
		if (!requestingUser) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		// Get project
		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project) {
			return c.json({ error: "Project not found" }, 404);
		}

		// Check authorization: must be owner or admin
		const requestingMember = await projectMemberQueries.findByProjectAndUser(db, project.id, requestingUser.id);
		const requestingUserMember = requestingMember?.[0];
		if (!requestingUserMember || (requestingUserMember.role !== "owner" && requestingUserMember.role !== "admin")) {
			return c.json({ error: "Forbidden - only owner or admin can invite members" }, 403);
		}

		const existingUser = await userQueries.findByEmail(db, email);
		if (existingUser && (await projectMemberQueries.findByProjectAndUser(db, project.id, existingUser.id))[0]) {
			return c.json({ error: "This person is already in the project" }, 409);
		}
		const open = await projectInvitationQueries.findByEmail(db, email);
		if (open.some((invitation) => invitation.project_id === project.id)) {
			return c.json(
				{ error: "This address already has an open invitation. Cancel it first to send a new one." },
				409,
			);
		}
		if ((await hitCounter(`invites:${requestingUser.id}`, 24 * 60 * 60)).count > INVITES_PER_DAY) {
			return c.json({ error: `You can send ${INVITES_PER_DAY} invitations a day. Try again tomorrow.` }, 429);
		}

		const invitation = await projectInvitationQueries.create(db, {
			public_id: createId("invitation"),
			project_id: project.id,
			email,
			role,
			status: "pending",
			invited_by_user_id: requestingUser.id,
			expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
		});

		// Audit log: invitation sent
		try {
			await auditLogQueries.create(db, {
				public_id: createId("auditLog"),
				user_id: requestingUser.id,
				project_id: project.id,
				action: "invitation.sent",
				entity_type: "project_invitation",
				entity_id: invitation.public_id,
				changes: { email, role, expiresAt: invitation.expires_at.toISOString() },
				ip_address: getClientIp(c),
			});
		} catch (auditError) {
			log.error({ err: serializeError(auditError as Error) }, "Failed to create audit log");
		}

		// Send invitation email (async via queue)
		try {
			await enqueueEmail({
				to: email,
				...teamInvite({
					inviterName: requestingUser.name || requestingUser.primary_email || "A team member",
					teamName: project.name,
					role,
					id: invitation.public_id,
				}),
			});

			log.info({ email, projectId: project.public_id }, "Team invitation email enqueued");
		} catch (emailError) {
			log.error({ err: serializeError(emailError as Error), email }, "Failed to enqueue invitation email");
			// Don't fail the request if email fails - invitation is still created
		}

		return c.json(
			{
				id: invitation.public_id,
				email,
				role,
				status: "pending",
				expiresAt: new Date(invitation.expires_at).toISOString(),
				createdAt: new Date(invitation.created_at).toISOString(),
			},
			201,
		);
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Invite member error");
		return c.json({ error: "Failed to invite member" }, 500);
	}
});

/**
 * PATCH /:projectId/members/:memberId
 * Update member role
 */
membersRouter.patch("/:projectId/members/:memberId", async (c: Context) => {
	try {
		const projectId = c.req.param("projectId");
		const memberId = c.req.param("memberId");
		const { role } = (await c.req.json()) as {
			role?: string;
		};

		if (!projectId || !idPatterns.project.test(projectId)) {
			return c.json({ error: "Invalid projectId" }, 400);
		}

		if (!memberId || !idPatterns.projectMember.test(memberId)) {
			return c.json({ error: "Invalid memberId" }, 400);
		}

		if (!role || !["member", "admin", "owner"].includes(role)) {
			return c.json({ error: "Invalid role. Must be member, admin, or owner" }, 400);
		}

		const userId = c.get("auth")?.userId;
		if (!userId) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		// Get project
		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project) {
			return c.json({ error: "Project not found" }, 404);
		}

		// Get requesting user
		const requestingUser = c.get("auth")?.user;
		if (!requestingUser) {
			return c.json({ error: "User not found" }, 404);
		}

		// Check authorization: must be owner
		const requestingMember = await projectMemberQueries.findByProjectAndUser(db, project.id, requestingUser.id);
		const requestingUserMember = requestingMember?.[0];
		if (requestingUserMember?.role !== "owner") {
			return c.json({ error: "Forbidden - only owner can change member roles" }, 403);
		}

		// Get member to update
		const allMembers = await projectMemberQueries.findByProjectId(db, project.id);
		const memberToUpdate = allMembers.find((m) => m.public_id === memberId);

		if (!memberToUpdate) {
			return c.json({ error: "Member not found" }, 404);
		}

		// Validate project match
		if (memberToUpdate.project_id !== project.id) {
			return c.json({ error: "Member not found in this project" }, 404);
		}

		// Can't change owner role
		if (memberToUpdate.role === "owner" && role !== "owner") {
			return c.json({ error: "Cannot change owner role" }, 400);
		}

		// Can't make someone owner if they're not already owner
		if (role === "owner" && memberToUpdate.role !== "owner") {
			return c.json(
				{ error: "Cannot promote to owner. Owner can only be changed through project transfer" },
				400,
			);
		}

		// Update member
		const updated = await projectMemberQueries.update(db, memberToUpdate.id, { role });

		// Audit log: role changed
		try {
			const targetUser = await userQueries.findByInternalId_(db, memberToUpdate.user_id);
			await auditLogQueries.create(db, {
				public_id: createId("auditLog"),
				user_id: requestingUser.id,
				project_id: project.id,
				action: "project.member_role_changed",
				entity_type: "project_member",
				entity_id: updated.public_id,
				changes: {
					userId: targetUser?.public_id,
					oldRole: memberToUpdate.role,
					newRole: role,
				},
				ip_address: getClientIp(c),
			});
		} catch (auditError) {
			log.error({ err: serializeError(auditError as Error) }, "Failed to create audit log");
		}

		return c.json({
			id: updated.public_id,
			role: updated.role,
			updatedAt: new Date(updated.updated_at).toISOString(),
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Update member error");
		return c.json({ error: "Failed to update member" }, 500);
	}
});

/**
 * DELETE /:projectId/members/:memberId
 * Remove member from project
 */
membersRouter.delete("/:projectId/members/:memberId", async (c: Context) => {
	try {
		const projectId = c.req.param("projectId");
		const memberId = c.req.param("memberId");

		if (!projectId || !idPatterns.project.test(projectId)) {
			return c.json({ error: "Invalid projectId" }, 400);
		}

		if (!memberId || !idPatterns.projectMember.test(memberId)) {
			return c.json({ error: "Invalid memberId" }, 400);
		}

		const userId = c.get("auth")?.userId;
		if (!userId) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		// Get project
		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project) {
			return c.json({ error: "Project not found" }, 404);
		}

		// Get requesting user
		const requestingUser = c.get("auth")?.user;
		if (!requestingUser) {
			return c.json({ error: "User not found" }, 404);
		}

		// Check authorization: must be owner or admin
		const requestingMember = await projectMemberQueries.findByProjectAndUser(db, project.id, requestingUser.id);
		const requestingUserMember = requestingMember?.[0];
		if (!requestingUserMember || (requestingUserMember.role !== "owner" && requestingUserMember.role !== "admin")) {
			return c.json({ error: "Forbidden - only owner or admin can remove members" }, 403);
		}

		// Get member to delete
		const allMembers = await projectMemberQueries.findByProjectId(db, project.id);
		const memberToDelete = allMembers.find((m) => m.public_id === memberId);

		if (!memberToDelete) {
			return c.json({ error: "Member not found" }, 404);
		}

		// Validate project match
		if (memberToDelete.project_id !== project.id) {
			return c.json({ error: "Member not found in this project" }, 404);
		}

		// Can't remove owner
		if (memberToDelete.role === "owner") {
			return c.json({ error: "Cannot remove project owner" }, 400);
		}

		// Can't remove last admin (if you're not the owner)
		if (requestingUserMember.role !== "owner" && memberToDelete.role === "admin") {
			const otherAdmins = allMembers.filter((m) => m.role === "admin" && m.id !== memberToDelete.id);

			if (otherAdmins.length === 0) {
				return c.json({ error: "Cannot remove last admin. Project must have at least one admin" }, 400);
			}
		}

		// Delete member
		await projectMemberQueries.delete(db, memberToDelete.id);

		return c.json({
			message: "Member removed successfully",
			id: memberId,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Delete member error");
		return c.json({ error: "Failed to remove member" }, 500);
	}
});

/**
 * GET /:projectId/invitations
 * List pending invitations for a project
 */
membersRouter.get("/:projectId/invitations", async (c: Context) => {
	try {
		const projectId = c.req.param("projectId");

		if (!projectId || !idPatterns.project.test(projectId)) {
			return c.json({ error: "Invalid projectId" }, 400);
		}

		const db = getDb();

		// Get project
		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project) {
			return c.json({ error: "Project not found" }, 404);
		}

		// Get pending invitations
		const invitations = await projectInvitationQueries.findByProjectId(db, project.id);

		const pendingInvitations = invitations
			.filter((inv) => inv.status === "pending" && new Date(inv.expires_at) > new Date())
			.map((inv) => ({
				id: inv.public_id,
				email: inv.email,
				role: inv.role,
				status: inv.status,
				expiresAt: new Date(inv.expires_at).toISOString(),
				createdAt: new Date(inv.created_at).toISOString(),
			}));

		return c.json({
			invitations: pendingInvitations,
			total: pendingInvitations.length,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "List invitations error");
		return c.json({ error: "Failed to list invitations" }, 500);
	}
});

/**
 * DELETE /:projectId/invitations/:invitationId
 * Cancel an invitation
 */
membersRouter.delete("/:projectId/invitations/:invitationId", async (c: Context) => {
	try {
		const projectId = c.req.param("projectId");
		const invitationId = c.req.param("invitationId");

		if (!projectId || !idPatterns.project.test(projectId)) {
			return c.json({ error: "Invalid projectId" }, 400);
		}

		if (!invitationId || !idPatterns.invitation.test(invitationId)) {
			return c.json({ error: "Invalid invitationId" }, 400);
		}

		const userId = c.get("auth")?.userId;
		if (!userId) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		const db = getDb();

		// Get project
		const project = await projectQueries.findByPublicId(db, projectId);
		if (!project) {
			return c.json({ error: "Project not found" }, 404);
		}

		// Get requesting user
		const requestingUser = c.get("auth")?.user;
		if (!requestingUser) {
			return c.json({ error: "User not found" }, 404);
		}

		// Check authorization: must be owner or admin
		const requestingMember = await projectMemberQueries.findByProjectAndUser(db, project.id, requestingUser.id);
		const requestingUserMember = requestingMember?.[0];
		if (!requestingUserMember || (requestingUserMember.role !== "owner" && requestingUserMember.role !== "admin")) {
			return c.json({ error: "Forbidden - only owner or admin can cancel invitations" }, 403);
		}

		// Get invitation
		const invitation = await projectInvitationQueries.findByPublicId(db, invitationId);
		if (!invitation) {
			return c.json({ error: "Invitation not found" }, 404);
		}

		// Validate project match
		if (invitation.project_id !== project.id) {
			return c.json({ error: "Invitation not found for this project" }, 404);
		}

		// Delete invitation
		await projectInvitationQueries.delete(db, invitation.id);

		return c.json({
			message: "Invitation cancelled successfully",
			id: invitationId,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Cancel invitation error");
		return c.json({ error: "Failed to cancel invitation" }, 500);
	}
});
