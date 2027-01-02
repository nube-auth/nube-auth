import { createId } from "@nube-auth/shared";
import {
	auditLogQueries,
	type Database,
	type project_invitations,
	projectInvitationQueries,
	projectMemberQueries,
} from "../db/index.ts";

/** Makes the person a member, with the role they were invited to. Someone already in keeps their role. */
export async function joinProject(
	db: Database,
	invitation: typeof project_invitations.$inferSelect,
	userId: number,
): Promise<void> {
	const before = await projectMemberQueries.findAnyByProjectAndUser(db, invitation.project_id, userId);
	if (!before) {
		await projectMemberQueries.create(db, {
			public_id: createId("projectMember"),
			project_id: invitation.project_id,
			user_id: userId,
			role: invitation.role,
		});
	} else if (before.deleted_at) {
		await projectMemberQueries.update(db, before.id, {
			deleted_at: null,
			role: invitation.role,
			updated_at: new Date(),
		});
	}
	await projectInvitationQueries.update(db, invitation.id, {
		status: "accepted",
		accepted_by_user_id: userId,
		accepted_at: new Date(),
	});
	await auditLogQueries.create(db, {
		public_id: createId("auditLog"),
		user_id: userId,
		project_id: invitation.project_id,
		action: "project.member_added",
		entity_type: "project_invitation",
		entity_id: invitation.public_id,
		changes: { email: invitation.email, role: invitation.role },
	});
}
