import {
	Avatar,
	AvatarFallback,
	Button,
	Chip,
	DataTable,
	DataTableRow,
	formatDate,
	Icon,
	IconType,
	initialsOf,
	MenuItem,
	MenuSeparator,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
} from "@nube-auth/components";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { InviteTeamMemberModal } from "../components/InviteTeamMemberModal";
import { LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { RowMenu } from "../components/RowMenu";
import { useToast } from "../components/Toast";
import {
	useCancelInvitation,
	useMe,
	useProjectInvitations,
	useProjectMembers,
	useProjectRole,
	useRemoveTeamMember,
	useUpdateTeamMember,
} from "../hooks/api";

export function ProjectTeamPage() {
	const { projectId = "" } = useParams<{ projectId: string }>();
	const { data: members, isPending, refetch } = useProjectMembers(projectId);
	const invitations = useProjectInvitations(projectId);
	const updateMember = useUpdateTeamMember(projectId);
	const removeMember = useRemoveTeamMember(projectId);
	const cancelInvitation = useCancelInvitation(projectId);
	const { data: me } = useMe();
	const { showToast } = useToast();

	// The API lets owners and admins invite and remove, and only the owner change a role.
	const role = useProjectRole(projectId);
	const canManage = role === "owner" || role === "admin";

	const [inviting, setInviting] = useState(false);
	const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
	const [canceling, setCanceling] = useState<{ id: string; email: string } | null>(null);

	const failed = (error: unknown) => showToast(error instanceof Error ? error.message : "That did not work", "error");
	const pendingInvitations = invitations.data?.invitations ?? [];

	return (
		<>
			<PageHeader
				title="Team"
				actions={
					canManage && (
						<Button onClick={() => setInviting(true)}>
							<Icon icon={IconType.UserAdd} size={16} />
							Invite someone
						</Button>
					)
				}
			>
				People who can open this project.
			</PageHeader>

			{isPending ? (
				<PageLoader />
			) : !members ? (
				<LoadFailed onRetry={refetch}>The team did not load.</LoadFailed>
			) : (
				<DataTable>
					<TableHeader>
						<tr>
							<TableHead>Name</TableHead>
							<TableHead>Role</TableHead>
							<TableHead className="max-sm:hidden">Joined</TableHead>
							<TableHead>
								<span className="sr-only">Actions</span>
							</TableHead>
						</tr>
					</TableHeader>
					<TableBody>
						{members.map((member) => {
							const name = member.name || member.email || "No name";
							return (
								<DataTableRow key={member.id}>
									<TableCell className="max-w-0 w-full">
										<div className="flex items-center gap-3">
											<Avatar size="sm" className="shrink-0">
												<AvatarFallback>{initialsOf(name)}</AvatarFallback>
											</Avatar>
											<div className="min-w-0">
												<div className="truncate font-medium">
													{name}
													{member.userId === me?.id && (
														<span className="text-muted"> (you)</span>
													)}
												</div>
												<div className="truncate text-sm text-muted">{member.email}</div>
											</div>
										</div>
									</TableCell>
									<TableCell>
										<Chip size="sm" variant="outline" className="capitalize">
											{member.role}
										</Chip>
									</TableCell>
									<TableCell className="whitespace-nowrap text-muted max-sm:hidden">
										{formatDate(member.createdAt)}
									</TableCell>
									<TableCell className="text-right">
										{canManage && member.role !== "owner" && (
											<RowMenu label={`Actions for ${name}`}>
												{role === "owner" && (
													<>
														<MenuItem
															disabled={updateMember.isPending}
															onClick={() => {
																const next =
																	member.role === "admin" ? "member" : "admin";
																updateMember.mutate(
																	{ memberId: member.id, role: next },
																	{
																		onSuccess: () =>
																			showToast(
																				`${name} is now ${next === "admin" ? "an admin" : "a member"}`,
																				"success",
																			),
																		onError: failed,
																	},
																);
															}}
														>
															<Icon icon={IconType.Shield} />
															{member.role === "admin"
																? "Make a member"
																: "Make an admin"}
														</MenuItem>
														<MenuSeparator />
													</>
												)}
												<MenuItem onClick={() => setRemoving({ id: member.id, name })}>
													<Icon icon={IconType.Delete} />
													Remove from project
												</MenuItem>
											</RowMenu>
										)}
									</TableCell>
								</DataTableRow>
							);
						})}
					</TableBody>
				</DataTable>
			)}

			{invitations.isError && (
				<LoadFailed onRetry={invitations.refetch}>The open invitations did not load.</LoadFailed>
			)}
			{pendingInvitations.length > 0 && (
				<section aria-labelledby="invitations" className="flex flex-col gap-3">
					<h2 id="invitations" className="text-lg font-semibold">
						Open invitations
					</h2>
					<DataTable>
						<TableHeader>
							<tr>
								<TableHead>Email</TableHead>
								<TableHead className="max-sm:hidden">Role</TableHead>
								<TableHead className="max-md:hidden">Sent</TableHead>
								<TableHead>Ends</TableHead>
								<TableHead>
									<span className="sr-only">Actions</span>
								</TableHead>
							</tr>
						</TableHeader>
						<TableBody>
							{pendingInvitations.map((invitation) => (
								<DataTableRow key={invitation.id}>
									<TableCell className="w-full max-w-0 truncate font-medium">
										{invitation.email}
									</TableCell>
									<TableCell className="max-sm:hidden">
										<Chip size="sm" variant="outline" className="capitalize">
											{invitation.role}
										</Chip>
									</TableCell>
									<TableCell className="whitespace-nowrap text-muted max-md:hidden">
										{formatDate(invitation.createdAt)}
									</TableCell>
									<TableCell className="whitespace-nowrap text-muted">
										{formatDate(invitation.expiresAt)}
									</TableCell>
									<TableCell className="text-right">
										{canManage && (
											<RowMenu label={`Actions for ${invitation.email}`}>
												<MenuItem
													onClick={() =>
														setCanceling({ id: invitation.id, email: invitation.email })
													}
												>
													<Icon icon={IconType.Cancel} />
													Cancel invitation
												</MenuItem>
											</RowMenu>
										)}
									</TableCell>
								</DataTableRow>
							))}
						</TableBody>
					</DataTable>
				</section>
			)}

			{inviting && <InviteTeamMemberModal projectId={projectId} onClose={() => setInviting(false)} />}

			<ConfirmModal
				isOpen={!!removing}
				onClose={() => setRemoving(null)}
				onConfirm={async () => {
					if (!removing) return;
					await removeMember
						.mutateAsync(removing.id)
						.then(() => showToast(`${removing.name} was removed`, "success"), failed);
				}}
				title="Remove from project"
				message={`${removing?.name} can no longer open this project or its apps. You can invite them again.`}
				confirmText="Remove"
				variant="danger"
				requireCaptcha
			/>
			<ConfirmModal
				isOpen={!!canceling}
				onClose={() => setCanceling(null)}
				onConfirm={async () => {
					if (!canceling) return;
					await cancelInvitation
						.mutateAsync(canceling.id)
						.then(() => showToast("Invitation canceled", "success"), failed);
				}}
				title="Cancel invitation"
				message={`${canceling?.email} can no longer join with this invitation.`}
				confirmText="Cancel invitation"
				cancelText="Keep it"
				variant="warning"
			/>
		</>
	);
}
