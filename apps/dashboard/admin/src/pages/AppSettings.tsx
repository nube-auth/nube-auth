import {
	Alert,
	Button,
	Card,
	Checkbox,
	Field,
	FieldDescription,
	Input,
	Label,
	Tabs,
	TabsItem,
	TabsList,
	TabsPanel,
	Textarea,
} from "@nube-auth/components";
import { DEFAULT_APP_ICON_ID } from "@nube-auth/shared";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AddressList, filled } from "../components/AddressList";
import { ConfirmModal } from "../components/ConfirmModal";
import { IconPicker } from "../components/IconPicker";
import { plural } from "../components/NeedsAttention";
import { LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useToast } from "../components/Toast";
import { useApp, useDeleteApp, useProjectRole, useUpdateApp, useV2Subscriptions } from "../hooks/api";
import type { App } from "../types/admin";

const TABS = ["general", "sign-in", "licensing", "delete"];

export function AppSettingsPage() {
	const { projectId = "", appId = "" } = useParams<{ projectId: string; appId: string }>();
	const { data: app, isPending, refetch } = useApp(projectId, appId);

	return (
		<>
			<PageHeader title="App settings" />
			{isPending ? (
				<PageLoader />
			) : !app ? (
				<LoadFailed onRetry={refetch}>This app did not load.</LoadFailed>
			) : (
				// The form keeps what was typed, so another app needs a form of its own.
				<Settings key={app.id} projectId={projectId} app={app} />
			)}
		</>
	);
}

function Settings({ projectId, app }: { projectId: string; app: App }) {
	const { showToast } = useToast();
	const [params, setParams] = useSearchParams();
	const { mutate: update, isPending, error } = useUpdateApp(projectId, app.id);
	const readOnly = useProjectRole(projectId) === "member";
	const base = `/projects/${projectId}/apps/${app.id}`;
	const tab = TABS.find((name) => name === params.get("tab")) ?? "general";

	const [form, setForm] = useState({
		name: app.name,
		slug: app.slug,
		description: app.description ?? "",
		icon: app.icon || DEFAULT_APP_ICON_ID,
		redirectUris: app.redirectUris,
		allowedHosts: app.allowedHosts,
		corsOrigins: app.corsOrigins,
		sessionTtlDays: String(app.sessionTtlDays),
		requiresLicensing: app.requiresLicensing ?? false,
		multipleLicenses: app.multipleLicenses ?? false,
	});
	const change = (changes: Partial<typeof form>) => setForm({ ...form, ...changes });

	const save = (event: FormEvent) => {
		event.preventDefault();
		const addresses = {
			redirectUris: filled(form.redirectUris),
			allowedHosts: filled(form.allowedHosts),
			corsOrigins: filled(form.corsOrigins),
		};
		update(
			{ ...form, ...addresses, sessionTtlDays: Number(form.sessionTtlDays) },
			{
				onSuccess: () => {
					change(addresses);
					showToast("Settings saved", "success");
				},
				// The API can refuse to turn this off while people hold several licenses.
				onError: () => change({ multipleLicenses: app.multipleLicenses ?? false }),
			},
		);
	};

	return (
		<Tabs
			value={tab}
			onValueChange={(value) => setParams({ tab: String(value) }, { replace: true })}
			className="max-w-2xl gap-4"
		>
			<TabsList>
				<TabsItem value="general">General</TabsItem>
				<TabsItem value="sign-in">Sign-in</TabsItem>
				<TabsItem value="licensing">Licensing</TabsItem>
				<TabsItem value="delete">Delete</TabsItem>
			</TabsList>

			<form onSubmit={save} hidden={tab === "delete"}>
				<Card className="p-5">
					<fieldset disabled={readOnly} className="flex flex-col gap-6">
						<TabsPanel value="general" className="flex flex-col gap-5">
							<Field>
								<Label htmlFor="app-name">Name</Label>
								<Input
									id="app-name"
									required
									value={form.name}
									onChange={(event) => change({ name: event.target.value })}
								/>
								<FieldDescription>People see it in the emails about this app.</FieldDescription>
							</Field>
							<Field>
								<Label htmlFor="app-slug">Slug</Label>
								<Input
									id="app-slug"
									required
									pattern="[a-z0-9\-]+"
									title="Lowercase letters, numbers and hyphens"
									value={form.slug}
									onChange={(event) => change({ slug: event.target.value })}
								/>
								<FieldDescription>Lowercase letters, numbers and hyphens.</FieldDescription>
							</Field>
							<Field>
								<Label htmlFor="app-description">
									Description <span className="text-muted">(optional)</span>
								</Label>
								<Textarea
									id="app-description"
									rows={3}
									maxLength={500}
									value={form.description}
									onChange={(event) => change({ description: event.target.value })}
								/>
							</Field>
							<IconPicker
								selectedIconId={form.icon}
								fallbackId={DEFAULT_APP_ICON_ID}
								onSelect={(icon) => change({ icon })}
							/>
						</TabsPanel>

						<TabsPanel value="sign-in" className="flex flex-col gap-7">
							<AddressList
								legend="Redirect URIs"
								help="Where people may be sent after they sign in. Without one, nobody can sign in."
								placeholder="https://example.com/auth/callback"
								type="url"
								values={form.redirectUris}
								onChange={(redirectUris) => change({ redirectUris })}
							/>
							<AddressList
								legend="CORS origins"
								help="Your websites that call the API from the browser."
								placeholder="https://example.com"
								type="url"
								values={form.corsOrigins}
								onChange={(corsOrigins) => change({ corsOrigins })}
							/>
							<AddressList
								legend="Allowed hosts"
								help="Only websites with these host names may sign people in to this app. Leave it empty to allow all."
								placeholder="example.com or *.example.com"
								values={form.allowedHosts}
								onChange={(allowedHosts) => change({ allowedHosts })}
							/>
							<Field className="items-start">
								<Label htmlFor="session-days">Session length, in days</Label>
								<Input
									id="session-days"
									type="number"
									required
									min={1}
									max={365}
									className="w-28"
									value={form.sessionTtlDays}
									onChange={(event) => change({ sessionTtlDays: event.target.value })}
								/>
								<FieldDescription>
									A session ends after this many days without use, from 1 to 365.
								</FieldDescription>
							</Field>
							<p className="text-sm text-muted">
								Turn Google and GitHub on or off in{" "}
								<Link to={`${base}/oauth`} className="text-primary underline">
									OAuth config
								</Link>
								.
							</p>
						</TabsPanel>

						<TabsPanel value="licensing" className="flex flex-col gap-6">
							<Choice
								label="Licensing and payments"
								checked={form.requiresLicensing}
								onChange={(requiresLicensing) => change({ requiresLicensing })}
							>
								Each person gets the default plan when they first sign in. You manage plans and prices
								in{" "}
								<Link to={`${base}/licenses`} className="text-primary underline">
									Licenses & plans
								</Link>
								.
							</Choice>
							<Choice
								label="Several licenses per person"
								checked={form.multipleLicenses}
								onChange={(multipleLicenses) => change({ multipleLicenses })}
							>
								Each purchase gets a license of its own, such as a product and an add-on, and your app
								decides what they add up to. When this is off, a new purchase replaces the license
								someone has. You cannot turn it off while people hold several.
							</Choice>
						</TabsPanel>

						{error && (
							<Alert variant="danger" role="alert">
								{error.message}
							</Alert>
						)}
						{readOnly ? (
							<p className="text-sm text-muted">Only the owner and admins can change these.</p>
						) : (
							<Button type="submit" disabled={isPending} className="self-start">
								{isPending ? "Saving…" : "Save changes"}
							</Button>
						)}
					</fieldset>
				</Card>
			</form>

			<TabsPanel value="delete">
				<DeleteApp projectId={projectId} app={app} readOnly={readOnly} />
			</TabsPanel>
		</Tabs>
	);
}

function Choice({
	label,
	checked,
	onChange,
	children,
}: {
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
	children: ReactNode;
}) {
	return (
		<div>
			<Label className="flex cursor-pointer items-center gap-3 font-medium">
				<Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} />
				{label}
			</Label>
			<p className="mt-1 pl-8 text-sm text-muted">{children}</p>
		</div>
	);
}

function DeleteApp({ projectId, app, readOnly }: { projectId: string; app: App; readOnly: boolean }) {
	const navigate = useNavigate();
	const { showToast } = useToast();
	const [asking, setAsking] = useState(false);
	const remove = useDeleteApp(projectId, app.id);
	const { data, isError } = useV2Subscriptions(app.id);
	const running = (data?.subscriptions ?? []).filter((sub) =>
		["active", "trialing", "past_due", "paused"].includes(sub.status),
	).length;

	return (
		<Card className="p-5">
			<h2 className="font-semibold">Delete this app</h2>
			<p className="mt-1 text-sm text-muted">
				Nobody can sign in to it any more, and its keys stop working. You cannot undo this. Subscriptions are
				not canceled: they keep running at Stripe or Dodo, and people keep paying.
			</p>
			{(running > 0 || isError) && (
				<Alert variant="warning" role="alert" className="mt-4">
					<span>
						{running > 0
							? `${plural(running, "subscription is", "subscriptions are")} still running.`
							: "Running subscriptions could not be checked."}{" "}
						<Link to={`/projects/${projectId}/apps/${app.id}/subscriptions`} className="underline">
							End them first
						</Link>
						.
					</span>
				</Alert>
			)}
			{readOnly ? (
				<p className="mt-3 text-sm">Only the owner and admins can delete it.</p>
			) : (
				<Button variant="danger" className="mt-4" onClick={() => setAsking(true)}>
					Delete app
				</Button>
			)}
			<ConfirmModal
				isOpen={asking}
				onClose={() => setAsking(false)}
				onConfirm={async () => {
					try {
						await remove.mutateAsync();
						showToast("App deleted", "success");
						navigate(`/projects/${projectId}/apps`);
					} catch (failure) {
						showToast(failure instanceof Error ? failure.message : "The app was not deleted", "error");
					}
				}}
				title={`Delete ${app.name}?`}
				message={`Sign-in stops at once, and you cannot undo this. ${running > 0 ? `${plural(running, "subscription keeps", "subscriptions keep")} charging until you end ${running === 1 ? "it" : "them"} at the payment provider.` : "Subscriptions at Stripe or Dodo keep running until you end them there."}`}
				confirmText="Delete app"
				variant="danger"
				requireCaptcha
			/>
		</Card>
	);
}
