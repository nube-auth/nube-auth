import { Alert, Button, Card, Field, Input, Label } from "@nube-auth/components";
import { type FormEvent, useEffect, useState } from "react";
import { PageLoader } from "../components/PageLoader";
import { PageTitle } from "../components/Section";
import { useMe } from "../hooks/api";
import { formatDate, initialsOf } from "../lib/format";

export function ProfilePage() {
	const { user, isLoading, refetch, update, isUpdating, updateError } = useMe();
	const [name, setName] = useState("");
	const [saved, setSaved] = useState(false);

	useEffect(() => setName(user?.name ?? ""), [user?.name]);

	if (isLoading) return <PageLoader message="Loading your profile" />;
	if (!user) {
		return (
			<Alert variant="danger" role="alert" className="justify-between">
				Your profile did not load.
				<Button variant="outline" size="sm" onClick={() => refetch()}>
					Try again
				</Button>
			</Alert>
		);
	}

	const save = (event: FormEvent) => {
		event.preventDefault();
		setSaved(false);
		update({ name: name.trim() }, { onSuccess: () => setSaved(true) });
	};
	const facts = [
		["Email", user.email],
		["Member since", formatDate(user.createdAt)],
		["Account ID", user.id],
	];

	return (
		<div className="flex flex-col gap-6">
			<PageTitle title="Profile">Apps you sign in to see your name and email.</PageTitle>
			<Card>
				<form onSubmit={save} className="flex flex-wrap items-end gap-4 p-5">
					<span
						aria-hidden="true"
						className="grid size-14 place-items-center self-center rounded-full bg-(--info-bg) text-lg font-semibold text-(--info-text)"
					>
						{initialsOf(user.name || user.email)}
					</span>
					<Field className="min-w-52 flex-1">
						<Label htmlFor="name" className="text-sm font-medium">
							Name
						</Label>
						<Input
							id="name"
							value={name}
							maxLength={100}
							autoComplete="name"
							onChange={(event) => {
								setName(event.target.value);
								setSaved(false);
							}}
						/>
					</Field>
					<Button
						type="submit"
						variant="primary"
						disabled={isUpdating || !name.trim() || name.trim() === user.name}
					>
						{isUpdating ? "Saving…" : "Save name"}
					</Button>
					<p role="status" className="w-full text-sm empty:hidden">
						{saved && <span className="text-success">Your name is saved.</span>}
						{updateError && <span className="text-danger">Your name was not saved. Please try again.</span>}
					</p>
				</form>
				<dl className="divide-y divide-border border-t border-border px-5 text-sm">
					{facts.map(([label, value]) => (
						<div key={label} className="flex flex-wrap justify-between gap-x-4 py-3.5">
							<dt className="text-muted">{label}</dt>
							<dd className="break-all">{value}</dd>
						</div>
					))}
				</dl>
			</Card>
		</div>
	);
}
