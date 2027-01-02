import { Hono } from "hono";
import { getDb, inIds, projectInvitationQueries, projects, users } from "../../db/index.ts";
import { getAuth } from "../../middleware/auth.ts";
import { joinProject } from "../../utils/join-project.ts";

/** Invitations to a project that wait for the caller's answer. Mounted at /v1/admin/me/invitations. */
export const myInvitationsRouter = new Hono();

const waitingFor = (email: string) => projectInvitationQueries.findByEmail(getDb(), email.toLowerCase());

myInvitationsRouter.get("/", async (c) => {
	const db = getDb();
	const waiting = await waitingFor(getAuth(c).email);
	if (waiting.length === 0) return c.json({ invitations: [] });
	const [projectRows, inviters] = await Promise.all([
		db
			.select({ id: projects.id, name: projects.name, active: projects.is_active })
			.from(projects)
			.where(
				inIds(
					projects.id,
					waiting.map((row) => row.project_id),
				),
			),
		db
			.select({ id: users.id, name: users.name, email: users.primary_email })
			.from(users)
			.where(
				inIds(
					users.id,
					waiting.map((row) => row.invited_by_user_id),
				),
			),
	]);
	return c.json({
		invitations: waiting.flatMap((row) => {
			const project = projectRows.find((one) => one.id === row.project_id);
			if (!project?.active) return [];
			const inviter = inviters.find((one) => one.id === row.invited_by_user_id);
			return {
				id: row.public_id,
				projectName: project.name,
				role: row.role,
				invitedBy: inviter?.name || inviter?.email || "Someone",
				expiresAt: row.expires_at.toISOString(),
			};
		}),
	});
});

myInvitationsRouter.post("/:invitationId/:answer{accept|decline}", async (c) => {
	const { user, email } = getAuth(c);
	const invitation = (await waitingFor(email)).find((row) => row.public_id === c.req.param("invitationId"));
	if (!invitation) return c.json({ error: "This invitation is no longer open" }, 404);
	if (c.req.param("answer") === "accept") await joinProject(getDb(), invitation, user.id);
	else await projectInvitationQueries.delete(getDb(), invitation.id);
	return c.json({ ok: true });
});
