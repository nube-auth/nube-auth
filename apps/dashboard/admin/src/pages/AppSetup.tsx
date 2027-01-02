import {
	Alert,
	Button,
	Card,
	Checkbox,
	Field,
	FieldDescription,
	Icon,
	IconType,
	Input,
	Label,
} from "@nube-auth/components";
import { DEFAULT_APP_ICON_ID } from "@nube-auth/shared";
import { type FormEvent, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { IconPicker } from "../components/IconPicker";
import { PageHeader } from "../components/Page";
import { useToast } from "../components/Toast";
import { useCreateApp } from "../hooks/api";

const PROVIDERS = [
	{ id: "google", name: "Google", icon: IconType.Google },
	{ id: "github", name: "GitHub", icon: IconType.GitHub },
];

export function AppSetupPage() {
	const { projectId = "" } = useParams<{ projectId: string }>();
	const navigate = useNavigate();
	const { showToast } = useToast();
	const { mutate: create, isPending, error } = useCreateApp(projectId);
	const [form, setForm] = useState({
		name: "",
		icon: DEFAULT_APP_ICON_ID,
		redirectUri: "",
		providers: ["google", "github"],
		sells: false,
		planName: "Free",
	});
	const change = (changes: Partial<typeof form>) => setForm({ ...form, ...changes });

	const submit = (event: FormEvent) => {
		event.preventDefault();
		create(
			{
				name: form.name,
				icon: form.icon,
				redirectUris: [form.redirectUri.trim()],
				allowedHosts: [],
				sessionTtlDays: 30,
				enabledProviders: form.providers as ("google" | "github")[],
				requiresLicensing: form.sells,
				multipleLicenses: false,
				...(form.sells
					? {
							defaultLicensePlan: {
								name: form.planName,
								price: 0,
								currency: "usd",
								billing_period: "none" as const,
							},
						}
					: {}),
			},
			{
				onSuccess: (app) => {
					showToast("App created", "success");
					navigate(`/projects/${projectId}/apps/${app.id}`);
				},
			},
		);
	};

	return (
		<>
			<PageHeader title="New app">You can change all of this later in App settings.</PageHeader>
			<Card className="max-w-xl p-5">
				<form onSubmit={submit} className="flex flex-col gap-6">
					<Field>
						<Label htmlFor="new-app-name">Name</Label>
						<Input
							id="new-app-name"
							required
							value={form.name}
							onChange={(event) => change({ name: event.target.value })}
						/>
					</Field>
					<IconPicker selectedIconId={form.icon} onSelect={(icon) => change({ icon })} />
					<Field>
						<Label htmlFor="new-app-uri">Redirect URI</Label>
						<Input
							id="new-app-uri"
							type="url"
							required
							placeholder="https://example.com/auth/callback"
							value={form.redirectUri}
							onChange={(event) => change({ redirectUri: event.target.value })}
						/>
						<FieldDescription>
							Where people come back to after they sign in. While you build, it can be on localhost.
						</FieldDescription>
					</Field>
					<fieldset className="flex flex-col gap-3">
						<legend className="mb-2 font-medium">People sign in with</legend>
						{PROVIDERS.map((provider) => (
							<Label key={provider.id} className="flex cursor-pointer items-center gap-3">
								<Checkbox
									checked={form.providers.includes(provider.id)}
									onCheckedChange={(checked) =>
										change({
											providers: checked
												? [...form.providers, provider.id]
												: form.providers.filter((id) => id !== provider.id),
										})
									}
								/>
								<Icon icon={provider.icon} size={18} />
								{provider.name}
							</Label>
						))}
						{form.providers.length === 0 && (
							<p role="alert" className="text-sm text-danger">
								Choose at least one.
							</p>
						)}
					</fieldset>
					<div className="flex flex-col gap-3">
						<Label className="flex cursor-pointer items-center gap-3 font-medium">
							<Checkbox
								checked={form.sells}
								onCheckedChange={(checked) => change({ sells: checked === true })}
							/>
							This app has plans, free or paid
						</Label>
						{form.sells && (
							<Field className="pl-8">
								<Label htmlFor="new-app-plan">First plan</Label>
								<Input
									id="new-app-plan"
									required
									value={form.planName}
									onChange={(event) => change({ planName: event.target.value })}
								/>
								<FieldDescription>
									It is free, and everyone gets it when they first sign in. Add paid plans later.
								</FieldDescription>
							</Field>
						)}
					</div>
					{error && (
						<Alert variant="danger" role="alert">
							{error.message}
						</Alert>
					)}
					<div className="flex gap-2">
						<Button type="submit" disabled={isPending || form.providers.length === 0}>
							{isPending ? "Creating…" : "Create app"}
						</Button>
						<Button type="button" variant="outline" onClick={() => navigate(`/projects/${projectId}/apps`)}>
							Cancel
						</Button>
					</div>
				</form>
			</Card>
		</>
	);
}
