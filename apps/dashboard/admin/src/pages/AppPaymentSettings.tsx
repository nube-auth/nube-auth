import { Alert, Card, Chip, EmptyState, IconType } from "@nube-auth/components";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useToast } from "../components/Toast";
import {
	useApp,
	useProject,
	useProjectPaymentProviders,
	useProjectRole,
	useSelectDefaultProjectProvider,
} from "../hooks/api";

const TYPES: Record<string, string> = { stripe: "Stripe", dodo: "Dodo Payments" };

interface Provider {
	id: string;
	name?: string | null;
	provider: string;
	environment: "test" | "production";
	isActive: boolean;
	isDefault: boolean;
}

const nameOf = (provider: Provider) => provider.name || TYPES[provider.provider] || provider.provider;

export default function AppPaymentSettingsPage() {
	const { projectId = "", appId = "" } = useParams<{ projectId: string; appId: string }>();
	const { showToast } = useToast();
	const { data: app } = useApp(projectId, appId);
	const { data: project } = useProject(projectId);
	const role = useProjectRole(projectId);
	const query = useProjectPaymentProviders(projectId);
	const providers = query.data as Provider[] | undefined;
	const select = useSelectDefaultProjectProvider(projectId);
	const [choice, setChoice] = useState<Provider | null>(null);

	const projectName = project?.name ?? "this project";
	const providersPage = (
		<Link to={`/projects/${projectId}/payment-providers`} className="text-primary underline">
			Payment providers
		</Link>
	);

	return (
		<>
			<PageHeader title="Payment config">
				This belongs to the project {projectName}, not only to {app?.name ?? "this app"}: a change here applies
				to all its apps.
			</PageHeader>

			{role && role !== "owner" ? (
				<Alert variant="info">Only the owner of this project can see and change its payment providers.</Alert>
			) : query.isPending ? (
				<PageLoader />
			) : !providers ? (
				<LoadFailed onRetry={query.refetch}>The payment providers did not load.</LoadFailed>
			) : providers.length === 0 ? (
				<Card>
					<EmptyState
						icon={IconType.CreditCard}
						title="No payment provider yet"
						description="Add one to the project to sell plans."
						action={providersPage}
					/>
				</Card>
			) : (
				<>
					<Card className="px-5 py-4">
						<fieldset disabled={select.isPending}>
							<legend className="mb-2 font-semibold">Take payments with</legend>
							<div className="divide-y divide-border">
								{providers.map((provider) => (
									<label
										key={provider.id}
										className="flex cursor-pointer items-center gap-3 py-3 has-disabled:cursor-default"
									>
										<input
											type="radio"
											name="provider"
											className="size-4 shrink-0 accent-(--primary)"
											checked={provider.isDefault}
											disabled={!provider.isActive}
											onChange={() => setChoice(provider)}
										/>
										<span className="min-w-0 flex-1">
											<span className="block font-medium break-words">{nameOf(provider)}</span>
											<span className="block text-sm text-muted">
												{TYPES[provider.provider] ?? provider.provider}
											</span>
										</span>
										<Chip size="sm" variant="outline">
											{provider.environment === "production" ? "Live" : "Test"}
										</Chip>
										<Chip size="sm" variant={provider.isActive ? "success" : "default"}>
											{provider.isActive ? "On" : "Off"}
										</Chip>
									</label>
								))}
							</div>
						</fieldset>
					</Card>
					<p className="text-sm text-muted">
						A price that is not set up with the chosen provider is still paid through another one. Add
						providers, or turn them on, under {providersPage}.
					</p>
				</>
			)}

			<ConfirmModal
				isOpen={!!choice}
				onClose={() => setChoice(null)}
				onConfirm={async () => {
					if (!choice) return;
					await select.mutateAsync(choice.id).then(
						() => showToast(`${nameOf(choice)} now takes the payments`, "success"),
						(error: Error) => showToast(error.message, "error"),
					);
				}}
				title="Change who takes payments?"
				message={`All apps in ${projectName} will take payments with ${choice ? nameOf(choice) : ""}.`}
				confirmText="Change"
				variant="warning"
			/>
		</>
	);
}
