import { Card, Icon, IconType, Switch } from "@nube-auth/components";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useToast } from "../components/Toast";
import { useApp, useProjectRole, useUpdateApp } from "../hooks/api";

const PROVIDERS = [
	{ id: "google", name: "Google", icon: IconType.Google },
	{ id: "github", name: "GitHub", icon: IconType.GitHub },
] as const;

type Provider = (typeof PROVIDERS)[number];

export default function AppOAuthPage() {
	const { projectId = "", appId = "" } = useParams<{ projectId: string; appId: string }>();
	const { showToast } = useToast();
	const query = useApp(projectId, appId);
	const update = useUpdateApp(projectId, appId);
	const role = useProjectRole(projectId);
	const [turningOff, setTurningOff] = useState<Provider | null>(null);

	const app = query.data;
	const enabled = (app?.enabledProviders ?? []) as Provider["id"][];
	const readOnly = !!role && role !== "owner" && role !== "admin";

	const save = (provider: Provider, on: boolean) => {
		const others = enabled.filter((id) => id !== provider.id);
		return update.mutateAsync({ enabledProviders: on ? [...others, provider.id] : others }).then(
			() => showToast(`${provider.name} sign-in is ${on ? "on" : "off"}`, "success"),
			(error: Error) => showToast(error.message, "error"),
		);
	};

	return (
		<>
			<PageHeader title="OAuth config">
				Choose how people sign in to {app?.name ?? "this app"}. The Google and GitHub keys belong to the whole
				installation, so there are none to enter here.
			</PageHeader>

			{query.isPending ? (
				<PageLoader />
			) : !app ? (
				<LoadFailed onRetry={query.refetch}>The sign-in settings did not load.</LoadFailed>
			) : (
				<>
					<Card className="divide-y divide-border">
						{PROVIDERS.map((provider) => {
							const on = enabled.includes(provider.id);
							const last = on && enabled.length === 1;
							return (
								<div key={provider.id} className="flex items-center gap-4 px-5 py-4">
									<Icon icon={provider.icon} size={24} className="shrink-0" />
									<div className="min-w-0 flex-1">
										<h2 id={`${provider.id}-name`} className="font-semibold">
											{provider.name}
										</h2>
										<p id={`${provider.id}-help`} className="text-sm text-muted">
											Lets people sign in to this app with their {provider.name} account.
											{last && " It stays on, because one provider must."}
										</p>
									</div>
									<span aria-hidden="true" className="text-sm text-muted">
										{on ? "On" : "Off"}
									</span>
									<Switch
										checked={on}
										disabled={readOnly || last || update.isPending}
										aria-labelledby={`${provider.id}-name`}
										aria-describedby={`${provider.id}-help`}
										onCheckedChange={(checked) =>
											checked ? save(provider, true) : setTurningOff(provider)
										}
									/>
								</div>
							);
						})}
					</Card>
					<p className="text-sm text-muted">
						{readOnly && "Only owners and admins of this project can change this. "}A change is saved at
						once. Sign-in by email code is separate: these switches do not change it.
					</p>
				</>
			)}

			<ConfirmModal
				isOpen={!!turningOff}
				onClose={() => setTurningOff(null)}
				onConfirm={async () => {
					if (turningOff) await save(turningOff, false);
				}}
				title={`Turn off ${turningOff?.name} sign-in?`}
				message={`People who sign in only with ${turningOff?.name} can no longer sign in to this app.`}
				confirmText="Turn off"
				variant="warning"
			/>
		</>
	);
}
