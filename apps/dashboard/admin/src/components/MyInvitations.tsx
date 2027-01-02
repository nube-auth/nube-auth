import { Button } from "@nube-auth/components";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAPI } from "../hooks/api";
import { Panel } from "./Page";
import { useToast } from "./Toast";

interface Invitation {
	id: string;
	projectName: string;
	role: string;
	invitedBy: string;
}

const PATH = "/v1/admin/me/invitations";

/** Projects that wait for your yes or no. Nothing when there are none. */
export function MyInvitations() {
	const queryClient = useQueryClient();
	const { showToast } = useToast();
	const { data } = useQuery({
		queryKey: ["my-invitations"],
		queryFn: () => fetchAPI<{ invitations: Invitation[] }>(PATH),
	});
	const answer = useMutation({
		mutationFn: ({ id, accept }: Invitation & { accept: boolean }) =>
			fetchAPI(`${PATH}/${id}/${accept ? "accept" : "decline"}`, { method: "POST" }),
		onSuccess: async (_, { projectName, accept }) => {
			showToast(accept ? `You are now in ${projectName}` : "Invitation declined", "success");
			await queryClient.invalidateQueries();
		},
		onError: (error) => showToast(error.message, "error"),
	});
	if (!data?.invitations.length) return null;

	return (
		<Panel title="Invitations">
			<ul className="divide-y divide-border">
				{data.invitations.map((invitation) => (
					<li key={invitation.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3.5">
						<span className="min-w-52 flex-1">
							<span className="block font-medium">{invitation.projectName}</span>
							<span className="block text-sm text-muted">
								{invitation.invitedBy} invited you as{" "}
								{invitation.role === "admin" ? "an admin" : "a member"}.
							</span>
						</span>
						<span className="flex gap-2">
							<Button
								size="sm"
								variant="outline"
								aria-label={`Decline ${invitation.projectName}`}
								disabled={answer.isPending}
								onClick={() => answer.mutate({ ...invitation, accept: false })}
							>
								Decline
							</Button>
							<Button
								size="sm"
								aria-label={`Join ${invitation.projectName}`}
								disabled={answer.isPending}
								onClick={() => answer.mutate({ ...invitation, accept: true })}
							>
								Join
							</Button>
						</span>
					</li>
				))}
			</ul>
		</Panel>
	);
}
