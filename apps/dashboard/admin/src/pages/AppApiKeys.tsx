import { Alert, Button, Icon, IconType } from "@nube-auth/components";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { CopyButton, LoadFailed, PageHeader, Panel } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useToast } from "../components/Toast";
import { fetchAPI, useApp, useProjectRole } from "../hooks/api";

type Key = "clientSecret" | "serviceToken";
type Keys = Partial<Record<Key, string>>;

const SECRETS: Record<Key, { title: string; name: string; path: string; use: string }> = {
	clientSecret: {
		title: "Client secret",
		name: "client secret",
		path: "regenerate-secret",
		use: "Your backend sends it to work with this app's plans, users and licenses.",
	},
	serviceToken: {
		title: "Service token",
		name: "service token",
		path: "regenerate-token",
		use: "Your backend sends it to add users, and to start a checkout for someone who is not signed in.",
	},
};

const VALUE = "my-3 block rounded bg-(--surface-secondary) p-3 font-mono text-sm break-all";

export function AppApiKeysPage() {
	const { projectId = "", appId = "" } = useParams<{ projectId: string; appId: string }>();
	// A shown secret must not follow you to another app.
	return <ApiKeys key={appId} projectId={projectId} appId={appId} />;
}

function ApiKeys({ projectId, appId }: { projectId: string; appId: string }) {
	const { showToast } = useToast();
	const queryClient = useQueryClient();
	const query = useApp(projectId, appId);
	const role = useProjectRole(projectId);
	const [shown, setShown] = useState<Keys>({});
	const [renewing, setRenewing] = useState<Key | null>(null);

	// Shown secrets hide again after a minute.
	useEffect(() => {
		if (Object.keys(shown).length === 0) return;
		const timer = setTimeout(() => setShown({}), 60_000);
		return () => clearTimeout(timer);
	}, [shown]);

	const path = `/v1/admin/projects/${projectId}/apps/${appId}`;
	const failed = (error: Error) => showToast(error.message, "error");
	const reveal = useMutation({
		mutationFn: (key: Key) => fetchAPI<Keys>(`${path}/api-keys/${key}`).then((keys) => keys[key]),
		onSuccess: (value, key) => setShown((before) => ({ ...before, [key]: value })),
		onError: failed,
	});
	const renew = useMutation({
		mutationFn: (key: Key) => fetchAPI<Keys>(`${path}/${SECRETS[key].path}`, { method: "POST" }),
		onSuccess: async (keys, key) => {
			setShown((before) => ({ ...before, ...keys }));
			showToast(`New ${SECRETS[key].name} made`, "success");
			await queryClient.invalidateQueries({ queryKey: ["app", appId] });
		},
		onError: failed,
	});

	const app = query.data;
	const allowed = !role || role === "owner" || role === "admin";

	return (
		<>
			<PageHeader title="API keys">Copy these into your app. Keep the two secrets on your server.</PageHeader>

			{query.isPending ? (
				<PageLoader />
			) : !app ? (
				<LoadFailed onRetry={query.refetch}>The keys did not load.</LoadFailed>
			) : (
				<>
					{!allowed && (
						<Alert variant="info">
							Only owners and admins of this project can see or change the secrets.
						</Alert>
					)}
					<Panel title="App ID">
						<p className="text-sm text-muted">
							Names your app in requests. It is public, so browser code may hold it.
						</p>
						<code className={VALUE}>{app.id}</code>
						<CopyButton value={app.id} label="Copy" />
					</Panel>

					{(Object.keys(SECRETS) as Key[]).map((key) => {
						const { title, name, use } = SECRETS[key];
						const value = shown[key];
						const exists = !!(app[key] || value);
						return (
							<Panel key={key} title={title}>
								<p className="text-sm text-muted">{use}</p>
								<code className={VALUE}>
									{value ?? (exists ? "••••••••••••••••" : `No ${name} yet`)}
								</code>
								{allowed && (
									<div className="flex flex-wrap gap-2">
										{exists ? (
											<>
												<Button
													variant="outline"
													aria-label={`${value ? "Hide" : "Show"} the ${name}`}
													disabled={reveal.isPending}
													onClick={() =>
														value
															? setShown(({ [key]: _, ...rest }) => rest)
															: reveal.mutate(key)
													}
												>
													<Icon icon={value ? IconType.EyeOff : IconType.Eye} size={16} />
													{value ? "Hide" : "Show"}
												</Button>
												{value && <CopyButton value={value} label="Copy" />}
												<Button variant="outline" onClick={() => setRenewing(key)}>
													<Icon icon={IconType.Refresh} size={16} />
													Make a new one
												</Button>
											</>
										) : (
											<Button disabled={renew.isPending} onClick={() => renew.mutate(key)}>
												Make a {name}
											</Button>
										)}
									</div>
								)}
							</Panel>
						);
					})}

					<p>
						<Link to={`/projects/${projectId}/apps/${appId}/developers`} className="text-primary underline">
							How to use these in your code
						</Link>
					</p>
				</>
			)}

			<ConfirmModal
				isOpen={!!renewing}
				onClose={() => setRenewing(null)}
				onConfirm={async () => {
					if (renewing) await renew.mutateAsync(renewing);
				}}
				title={`Make a new ${renewing ? SECRETS[renewing].name : ""}?`}
				message="The old one stops working at once. Everything that uses it fails until you give it the new one."
				confirmText="Make a new one"
				variant="danger"
				requireCaptcha
			/>
		</>
	);
}
