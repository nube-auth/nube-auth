import {
	Alert,
	Button,
	Combobox,
	ComboboxEmpty,
	ComboboxItem,
	ComboboxList,
	ComboboxPopup,
	ComboboxSearch,
	ComboboxTrigger,
	Dialog,
	DialogBody,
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
import { useApp, useAppUsers, useGrantV2License, useV2Plans } from "../hooks/api";
import { Select } from "./Select";
import { useToast } from "./Toast";

/** With `userId` the person is already chosen. */
export function GiveLicenseDialog({
	projectId,
	appId,
	userId,
	onClose,
}: {
	projectId: string;
	appId: string;
	userId?: string;
	onClose: () => void;
}) {
	const { showToast } = useToast();
	const { data: app } = useApp(projectId, appId);
	const users = useAppUsers(projectId, appId);
	const plans = useV2Plans(appId);
	const grant = useGrantV2License(appId);
	const [chosen, setChosen] = useState(userId ?? "");
	const [planId, setPlanId] = useState("");
	const [days, setDays] = useState("");
	const [note, setNote] = useState("");

	const people = (users.data?.users ?? []).map((user) => ({
		value: user.id,
		label: user.name ? `${user.name} (${user.email})` : user.email,
	}));
	const person = people.find((item) => item.value === chosen) ?? null;
	const held = users.data?.users.find((user) => user.id === chosen)?.licenses ?? [];
	const heldNames = held.map((license) => license.plan).join(", ");
	const pays = held.some((l) => l.source === "purchase" && (l.status === "active" || l.status === "trialing"));
	const loadError = users.error ?? plans.error;

	const submit = (event: FormEvent) => {
		event.preventDefault();
		grant.mutate(
			{
				userId: chosen,
				planId,
				durationDays: days ? Number(days) : undefined,
				note: note.trim() || undefined,
			},
			{
				onSuccess: () => {
					showToast("License given", "success");
					onClose();
				},
			},
		);
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className="flex max-h-[calc(100dvh-2rem)] w-lg flex-col">
				<DialogHeader>
					<DialogTitle>Give a license</DialogTitle>
				</DialogHeader>
				<form onSubmit={submit} className="flex min-h-0 flex-col">
					<DialogBody className="min-h-0 space-y-5 overflow-y-auto">
						<Field>
							<Label htmlFor="grant-person">Person</Label>
							<Combobox
								items={people}
								value={person}
								onValueChange={(item: unknown) =>
									setChosen((item as { value: string } | null)?.value ?? "")
								}
							>
								<ComboboxTrigger id="grant-person">
									<span className={`truncate ${person ? "" : "text-muted"}`}>
										{person?.label ??
											(users.isPending ? "Loading people…" : "Choose by name or email")}
									</span>
								</ComboboxTrigger>
								{/* The popup has no z-index of its own, so its wrapper gets one to show above the dialog. */}
								<ComboboxPopup>
									<ComboboxSearch placeholder="Name or email" aria-label="Search by name or email" />
									<ComboboxEmpty>No one in this app matches.</ComboboxEmpty>
									<ComboboxList>
										{(item: { value: string; label: string }) => (
											<ComboboxItem key={item.value} value={item}>
												<span className="min-w-0 break-all">{item.label}</span>
											</ComboboxItem>
										)}
									</ComboboxList>
								</ComboboxPopup>
							</Combobox>
						</Field>
						{held.length > 0 && (
							<Alert variant={app?.multipleLicenses ? "info" : "warning"}>
								<span>
									{app?.multipleLicenses
										? `This person already has: ${heldNames}. This adds another license and keeps the others.`
										: `This person already has: ${heldNames}. The new license takes its place, with its own plan, end date and note.${pays ? " A subscription they pay for is not canceled and keeps billing." : ""}`}
								</span>
							</Alert>
						)}
						<Field>
							<FieldLabel>Plan</FieldLabel>
							<Select
								value={planId}
								onChange={setPlanId}
								placeholder="Choose a plan"
								options={(plans.data?.plans ?? []).map((p) => ({ value: p.planId, label: p.name }))}
								className="w-full"
							/>
						</Field>
						<Field>
							<Label htmlFor="grant-days">
								Number of days <span className="text-muted">(optional)</span>
							</Label>
							<Input
								id="grant-days"
								type="number"
								min="1"
								step="1"
								aria-describedby="grant-days-help"
								value={days}
								onChange={(event) => setDays(event.target.value)}
							/>
							<FieldDescription id="grant-days-help">
								Leave empty for a license with no end.
							</FieldDescription>
						</Field>
						<Field>
							<Label htmlFor="grant-note">
								Note <span className="text-muted">(optional)</span>
							</Label>
							<Input
								id="grant-note"
								maxLength={500}
								value={note}
								onChange={(event) => setNote(event.target.value)}
							/>
						</Field>
						{(grant.error || loadError) && (
							<Alert variant="danger" role="alert">
								<span>{(grant.error ?? loadError)?.message}</span>
							</Alert>
						)}
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>
							Cancel
						</Button>
						<Button type="submit" disabled={!chosen || !planId || grant.isPending}>
							{grant.isPending ? "Saving…" : "Give license"}
						</Button>
					</DialogFooter>
				</form>
			</DialogPopup>
		</Dialog>
	);
}
