import {
	Alert,
	Button,
	Dialog,
	DialogBody,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogPopup,
	DialogTitle,
	Field,
	FieldDescription,
	FieldLabel,
	Input,
	Label,
} from "@nube-auth/components";
import { type FormEvent, useState } from "react";
import { useInviteTeamMember } from "../hooks/api";
import { Select } from "./Select";
import { useToast } from "./Toast";

const ROLES = [
	{ value: "admin", label: "Admin" },
	{ value: "member", label: "Member" },
];

export function InviteTeamMemberModal({ projectId, onClose }: { projectId: string; onClose: () => void }) {
	const [email, setEmail] = useState("");
	const [role, setRole] = useState("admin");
	const { mutate: invite, isPending, error } = useInviteTeamMember(projectId);
	const { showToast } = useToast();

	const submit = (event: FormEvent) => {
		event.preventDefault();
		invite(
			{ email, role },
			{
				onSuccess: (result) => {
					showToast(
						result.type === "member" ? `${email} is now in the team` : `Invitation sent to ${email}`,
						"success",
					);
					onClose();
				},
			},
		);
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup>
				<DialogHeader>
					<DialogTitle>Invite someone</DialogTitle>
				</DialogHeader>
				<form onSubmit={submit}>
					<DialogBody className="space-y-5">
						<DialogDescription>
							Someone with a Nube Auth account joins at once. Anyone else gets an email, and has 7 days to
							sign in with that address.
						</DialogDescription>
						<Field>
							<Label htmlFor="invite-email">Email</Label>
							<Input
								id="invite-email"
								type="email"
								required
								value={email}
								onChange={(event) => setEmail(event.target.value)}
							/>
						</Field>
						<Field>
							<FieldLabel>Role</FieldLabel>
							<Select value={role} onChange={setRole} options={ROLES} className="w-full" />
							<FieldDescription>
								{role === "admin"
									? "Can change everything except roles and payment providers."
									: "Can look at everything except payment providers, and change nothing."}
							</FieldDescription>
						</Field>
						{error && (
							<Alert variant="danger" role="alert">
								{error.message}
							</Alert>
						)}
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>
							Cancel
						</Button>
						<Button type="submit" disabled={isPending}>
							{isPending ? "Inviting…" : "Invite"}
						</Button>
					</DialogFooter>
				</form>
			</DialogPopup>
		</Dialog>
	);
}
