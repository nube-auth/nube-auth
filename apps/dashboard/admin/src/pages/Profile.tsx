import { Button, Card, Field, formatDate, Input, initialsOf, Label } from "@nube-auth/components";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { PageHeader } from "../components/Page";
import { fetchAPI, useMe } from "../hooks/api";

export function ProfilePage() {
	const queryClient = useQueryClient();
	const { data: me } = useMe();
	const [typed, setTyped] = useState<string | null>(null);
	const save = useMutation({
		mutationFn: (name: string) => fetchAPI("/v1/admin/me", { method: "PATCH", body: JSON.stringify({ name }) }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "me"] }),
	});
	// The layout only shows this page to someone who is signed in.
	if (!me) return null;

	const email = me.email || me.primary_email || "";
	const name = typed ?? me.name ?? "";
	const facts = [
		["Email", email],
		["Member since", me.createdAt ? formatDate(me.createdAt) : "–"],
		["User ID", me.id],
	];

	return (
		<>
			<PageHeader title="Profile">Your team and the apps you sign in to see your name.</PageHeader>
			<Card className="max-w-2xl">
				<form
					onSubmit={(event: FormEvent) => {
						event.preventDefault();
						save.mutate(name.trim());
					}}
					className="flex flex-wrap items-end gap-4 p-5"
				>
					<span
						aria-hidden="true"
						className="grid size-14 place-items-center self-center rounded-full bg-(--info-bg) text-lg font-semibold text-(--info-text)"
					>
						{initialsOf(me.name || email)}
					</span>
					<Field className="min-w-52 flex-1">
						<Label htmlFor="profile-name">Name</Label>
						<Input
							id="profile-name"
							maxLength={100}
							autoComplete="name"
							value={name}
							onChange={(event) => {
								setTyped(event.target.value);
								save.reset();
							}}
						/>
					</Field>
					<Button type="submit" disabled={save.isPending || !name.trim() || name.trim() === me.name}>
						{save.isPending ? "Saving…" : "Save name"}
					</Button>
					<p role="status" className="w-full text-sm empty:hidden">
						{save.isSuccess && <span className="text-success">Your name is saved.</span>}
						{save.error && <span className="text-danger">{save.error.message}</span>}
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
		</>
	);
}
