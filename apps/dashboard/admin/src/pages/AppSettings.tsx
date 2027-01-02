import {
	Alert,
	Breadcrumb,
	BreadcrumbButton,
	BreadcrumbItem,
	BreadcrumbList,
	Button,
	Card,
	CardBody,
	Checkbox,
	Heading,
	Icon,
	IconType,
	Input,
	Label,
	Tabs,
	TabsItem,
	TabsList,
	TabsPanel,
	Text,
	Textarea,
} from "@nube-auth/components";
import { DEFAULT_APP_ICON_ID } from "@nube-auth/shared";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { IconPicker } from "../components/IconPicker";
import { PageLoader } from "../components/PageLoader";
import { useToast } from "../components/Toast";
import config from "../config";
import { useApp, useProject, useUpdateApp } from "../hooks/api";
import { csrfHeaders } from "../lib/csrf";
import { pingpong } from "../lib/pingpong";
import type { App } from "../types/admin";

export function AppSettingsPage() {
	const { projectId, appId } = useParams<{ projectId: string; appId: string }>();
	const navigate = useNavigate();
	const { data: project, isLoading: projectLoading } = useProject(projectId || "");
	const { data: app, isLoading: appLoading } = useApp(projectId || "", appId || "");
	const updateAppMutation = useUpdateApp(projectId || "", appId || "");

	const [formData, setFormData] = useState<Partial<App> | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const [showDeleteModal, setShowDeleteModal] = useState(false);
	const { showToast } = useToast();

	// Initialize formData when app data is loaded
	if (app && !formData) {
		setFormData({
			name: app.name,
			slug: app.slug,
			description: app.description,
			icon: app.icon || DEFAULT_APP_ICON_ID,
			redirectUris: app.redirectUris || [],
			allowedHosts: app.allowedHosts || [],
			sessionTtlDays: app.sessionTtlDays || 30,
			corsOrigins: app.corsOrigins || [],
			requiresLicensing: app.requiresLicensing ?? false,
			multipleLicenses: app.multipleLicenses ?? false,
		});
	}

	const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
		const { name, value, type } = e.target;
		if (!formData) return;

		if (type === "checkbox") {
			setFormData((prev: Partial<App> | null) => ({
				...prev,
				[name]: (e.target as HTMLInputElement).checked,
			}));
		} else if (type === "number") {
			setFormData((prev: Partial<App> | null) => ({
				...prev,
				[name]: parseInt(value, 10),
			}));
		} else {
			setFormData((prev: Partial<App> | null) => ({
				...prev,
				[name]: value,
			}));
		}
	};

	const handleArrayFieldChange = (field: string, index: number, value: string) => {
		if (!formData) return;
		setFormData((prev: Partial<App> | null) => {
			if (!prev) return null;
			const arr = [...(prev[field as keyof typeof formData] as string[])];
			arr[index] = value;
			return {
				...prev,
				[field]: arr,
			};
		});
	};

	const addArrayField = (field: string) => {
		if (!formData) return;
		setFormData((prev: Partial<App> | null) => {
			if (!prev) return null;
			return {
				...prev,
				[field]: [...(prev[field as keyof typeof formData] as string[]), ""],
			};
		});
	};

	const removeArrayField = (field: string, index: number) => {
		if (!formData) return;
		setFormData((prev: Partial<App> | null) => {
			if (!prev) return null;
			const arr = [...(prev[field as keyof typeof formData] as string[])];
			arr.splice(index, 1);
			return {
				...prev,
				[field]: arr,
			};
		});
	};

	const handleSave = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!formData) return;

		setIsSaving(true);

		const dataToSend = {
			name: formData.name,
			slug: formData.slug,
			description: formData.description ?? undefined,
			icon: formData.icon,
			redirectUris: (formData.redirectUris || []).filter((uri: string) => uri.trim()),
			allowedHosts: (formData.allowedHosts || []).filter((host: string) => host.trim()),
			sessionTtlDays: formData.sessionTtlDays || 30,
			corsOrigins: (formData.corsOrigins || []).filter((origin: string) => origin.trim()),
			requiresLicensing: formData.requiresLicensing,
			multipleLicenses: formData.multipleLicenses,
		};

		try {
			await updateAppMutation.mutateAsync(dataToSend);
			showToast("Settings saved successfully", "success");
		} catch (error) {
			// The server can refuse a change (for example, turning off several licenses per user
			// while users hold several); show the saved state again rather than the refused one.
			if (app) {
				setFormData((prev) => ({
					...prev,
					requiresLicensing: app.requiresLicensing ?? false,
					multipleLicenses: app.multipleLicenses ?? false,
				}));
			}
			showToast(error instanceof Error ? error.message : "Failed to save settings", "error");
		} finally {
			setIsSaving(false);
		}
	};

	if (projectLoading || appLoading) {
		return <PageLoader />;
	}

	if (!project || !app || !formData) {
		return <Alert variant="danger">App not found</Alert>;
	}

	return (
		<div className="space-y-6">
			{/* Breadcrumb */}
			<Breadcrumb>
				<BreadcrumbList>
					<BreadcrumbItem>
						<BreadcrumbButton render={<Link to="/projects" />}>Projects</BreadcrumbButton>
					</BreadcrumbItem>
					<BreadcrumbItem>
						<BreadcrumbButton render={<Link to={`/projects/${projectId}`} />}>
							{project.name}
						</BreadcrumbButton>
					</BreadcrumbItem>
					<BreadcrumbItem>
						<BreadcrumbButton render={<Link to={`/projects/${projectId}/apps/${appId}`} />}>
							{app.name}
						</BreadcrumbButton>
					</BreadcrumbItem>
					<BreadcrumbItem>
						<BreadcrumbButton active>Settings</BreadcrumbButton>
					</BreadcrumbItem>
				</BreadcrumbList>
			</Breadcrumb>

			{/* Page Header */}
			<Text className="text-muted">Configure your application settings and preferences</Text>

			{/* Tabs */}
			<Tabs defaultValue="general">
				<TabsList>
					<TabsItem value="general">General</TabsItem>
					<TabsItem value="authentication">Authentication</TabsItem>
					<TabsItem value="licensing">Licensing</TabsItem>
					<TabsItem value="danger">Danger Zone</TabsItem>
				</TabsList>

				{/* General Tab */}
				<TabsPanel value="general">
					<form onSubmit={handleSave} className="space-y-6">
						<Card>
							<CardBody className="space-y-5">
								<Heading level={3} size="sm">
									Basic Information
								</Heading>

								<div className="space-y-1.5">
									<Label htmlFor="name" className="inline-flex items-center gap-1">
										<span>App Name</span>
										<span className="text-danger">*</span>
									</Label>
									<Input
										id="name"
										name="name"
										value={formData.name || ""}
										onChange={handleInputChange}
										required
										placeholder="My Awesome App"
									/>
									<Text className="text-muted text-xs">The public name of your application</Text>
								</div>

								<div className="space-y-1.5">
									<Label htmlFor="slug" className="inline-flex items-center gap-1">
										<span>App Slug</span>
										<span className="text-danger">*</span>
									</Label>
									<Input
										id="slug"
										name="slug"
										value={formData.slug || ""}
										onChange={handleInputChange}
										required
										pattern="[a-z0-9-]+"
										placeholder="my-awesome-app"
									/>
									<Text className="text-muted text-xs">
										URL-friendly identifier (lowercase, hyphens only)
									</Text>
								</div>

								<div className="space-y-1.5">
									<Label htmlFor="description">Description</Label>
									<Textarea
										id="description"
										name="description"
										value={formData.description || ""}
										onChange={handleInputChange}
										rows={3}
										placeholder="A brief description of your application..."
									/>
									<Text className="text-muted text-xs">
										Optional description for internal reference
									</Text>
								</div>

								<div className="space-y-1.5">
									<IconPicker
										selectedIconId={formData.icon || DEFAULT_APP_ICON_ID}
										onSelect={(icon) => setFormData((prev) => ({ ...prev, icon }))}
										label="App Icon"
									/>
								</div>
							</CardBody>
						</Card>

						<div className="flex gap-3">
							<Button type="submit" disabled={isSaving || updateAppMutation.isPending}>
								{isSaving || updateAppMutation.isPending ? "Saving..." : "Save Changes"}
							</Button>
							<Button
								type="button"
								variant="secondary"
								onClick={() => navigate(`/projects/${projectId}/apps/${appId}`)}
							>
								Cancel
							</Button>
						</div>
					</form>
				</TabsPanel>

				{/* Authentication Tab */}
				<TabsPanel value="authentication">
					<form onSubmit={handleSave} className="space-y-6">
						<Card>
							<CardBody className="space-y-5">
								<Heading level={3} size="sm">
									Sessions
								</Heading>
								<div className="space-y-1.5">
									<Label htmlFor="sessionTtlDays">Session length (days)</Label>
									<Input
										id="sessionTtlDays"
										name="sessionTtlDays"
										type="number"
										min={1}
										max={365}
										value={formData.sessionTtlDays ?? ""}
										onChange={handleInputChange}
									/>
									<Text className="text-muted text-xs">
										How long a user stays signed in to this app, from 1 to 365 days. Sign-in
										providers are chosen on the{" "}
										<Link
											to={`/projects/${projectId}/apps/${appId}/oauth`}
											className="text-primary"
										>
											OAuth page
										</Link>
										.
									</Text>
								</div>
							</CardBody>
						</Card>

						<Card>
							<CardBody className="space-y-5">
								<div>
									<Heading level={3} size="sm">
										Redirect URIs
									</Heading>
									<Text className="text-muted text-sm mt-1">
										Allowed callback URLs after successful authentication
									</Text>
								</div>

								<div className="space-y-3">
									{(formData.redirectUris || []).map((uri: string, index: number) => (
										<div key={`redirectUri-${index}`} className="flex gap-2">
											<Input
												className="flex-1"
												type="url"
												value={uri}
												onChange={(e) =>
													handleArrayFieldChange("redirectUris", index, e.target.value)
												}
												placeholder="https://myapp.com/callback"
											/>
											<Button
												type="button"
												variant="danger"
												size="sm"
												onClick={() => removeArrayField("redirectUris", index)}
											>
												Remove
											</Button>
										</div>
									))}
								</div>

								<Button
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => addArrayField("redirectUris")}
								>
									<Icon icon={IconType.Add} size={14} />
									Add Redirect URI
								</Button>
							</CardBody>
						</Card>

						<Card>
							<CardBody className="space-y-5">
								<div>
									<Heading level={3} size="sm">
										Allowed Hosts
									</Heading>
									<Text className="text-muted text-sm mt-1">
										Domains allowed to make requests to your app
									</Text>
								</div>

								<div className="space-y-3">
									{(formData.allowedHosts || []).map((host: string, index: number) => (
										<div key={`allowedHost-${index}`} className="flex gap-2">
											<Input
												className="flex-1"
												value={host}
												onChange={(e) =>
													handleArrayFieldChange("allowedHosts", index, e.target.value)
												}
												placeholder="myapp.com or localhost:3000"
											/>
											<Button
												type="button"
												variant="danger"
												size="sm"
												onClick={() => removeArrayField("allowedHosts", index)}
											>
												Remove
											</Button>
										</div>
									))}
								</div>

								<Button
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => addArrayField("allowedHosts")}
								>
									<Icon icon={IconType.Add} size={14} />
									Add Allowed Host
								</Button>
							</CardBody>
						</Card>

						<Card>
							<CardBody className="space-y-5">
								<div>
									<Heading level={3} size="sm">
										CORS Origins
									</Heading>
									<Text className="text-muted text-sm mt-1">
										Origins permitted to make cross-origin requests to your app's API
									</Text>
								</div>

								<div className="space-y-3">
									{(formData.corsOrigins || []).map((origin: string, index: number) => (
										<div key={`corsOrigin-${index}`} className="flex gap-2">
											<Input
												className="flex-1"
												type="url"
												value={origin}
												onChange={(e) =>
													handleArrayFieldChange("corsOrigins", index, e.target.value)
												}
												placeholder="https://myapp.com"
											/>
											<Button
												type="button"
												variant="danger"
												size="sm"
												onClick={() => removeArrayField("corsOrigins", index)}
											>
												Remove
											</Button>
										</div>
									))}
								</div>

								<Button
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => addArrayField("corsOrigins")}
								>
									<Icon icon={IconType.Add} size={14} />
									Add CORS Origin
								</Button>
							</CardBody>
						</Card>

						<div className="flex gap-3">
							<Button type="submit" disabled={isSaving || updateAppMutation.isPending}>
								{isSaving || updateAppMutation.isPending ? "Saving..." : "Save Changes"}
							</Button>
							<Button
								type="button"
								variant="secondary"
								onClick={() => navigate(`/projects/${projectId}/apps/${appId}`)}
							>
								Cancel
							</Button>
						</div>
					</form>
				</TabsPanel>

				{/* Licensing Tab */}
				<TabsPanel value="licensing">
					<form onSubmit={handleSave} className="space-y-6">
						<Card>
							<CardBody className="space-y-5">
								<Heading level={3} size="sm">
									Licensing
								</Heading>

								<div className="space-y-1.5">
									<Label className="flex items-center gap-3 cursor-pointer">
										<Checkbox
											checked={!!formData.requiresLicensing}
											onCheckedChange={(checked) =>
												setFormData((prev) => ({
													...prev,
													requiresLicensing: checked === true,
												}))
											}
										/>
										<span className="font-semibold">Licensing & payments</span>
									</Label>
									<Text className="text-muted text-xs">
										When on, each user gets the app's default plan the first time they sign in.
										Plans, prices and licenses are managed on{" "}
										<Link
											to={`/projects/${projectId}/apps/${appId}/licenses`}
											className="text-primary"
										>
											Licenses & Plans
										</Link>
										.
									</Text>
								</div>

								<div className="space-y-1.5">
									<Label className="flex items-center gap-3 cursor-pointer">
										<Checkbox
											checked={!!formData.multipleLicenses}
											onCheckedChange={(checked) =>
												setFormData((prev) => ({ ...prev, multipleLicenses: checked === true }))
											}
										/>
										<span className="font-semibold">Allow several licenses per user</span>
									</Label>
									<Text className="text-muted text-xs">
										Each purchase or subscription gets a license of its own, so a user can hold
										several at once, such as a product license and an add-on subscription. Renewals,
										cancellations and refunds change only the license they belong to, and webhooks
										name it. Your app decides what the licenses add up to. When off, a user has one
										license and a new purchase replaces it.
									</Text>
									{app.multipleLicenses && (
										<Alert variant="warning">
											This can't be turned off once users hold several licenses in this app.
										</Alert>
									)}
								</div>
							</CardBody>
						</Card>

						<div className="flex gap-3">
							<Button type="submit" disabled={isSaving || updateAppMutation.isPending}>
								{isSaving || updateAppMutation.isPending ? "Saving..." : "Save Changes"}
							</Button>
							<Button
								type="button"
								variant="secondary"
								onClick={() => navigate(`/projects/${projectId}/apps/${appId}`)}
							>
								Cancel
							</Button>
						</div>
					</form>
				</TabsPanel>

				{/* Danger Zone Tab */}
				<TabsPanel value="danger">
					<Card className="border-danger/30 bg-danger/5">
						<CardBody className="space-y-5">
							<div>
								<Heading level={3} size="sm" className="text-danger">
									Danger Zone
								</Heading>
								<Text className="text-muted text-sm mt-1">
									These actions are permanent and cannot be undone.
								</Text>
							</div>

							<div className="rounded-lg border border-danger/25 bg-danger/10 p-5 space-y-4">
								<div>
									<Text className="font-semibold text-danger text-sm">Delete This App</Text>
									<Text className="text-muted text-sm mt-1">
										Once you delete an app, there is no going back. This will:
									</Text>
								</div>
								<ul className="text-muted text-sm list-disc pl-5 space-y-1">
									<li>Delete all user data and sessions</li>
									<li>Revoke all active licenses</li>
									<li>Remove all API keys and integrations</li>
									<li>Cancel all active subscriptions</li>
								</ul>
								<Button variant="danger" onClick={() => setShowDeleteModal(true)}>
									Delete App
								</Button>
							</div>
						</CardBody>
					</Card>
				</TabsPanel>
			</Tabs>

			{/* Delete Confirmation Modal with Captcha */}
			<ConfirmModal
				isOpen={showDeleteModal}
				onClose={() => setShowDeleteModal(false)}
				onConfirm={async () => {
					try {
						const _response = await pingpong(
							`${config.gatewayUrl}/v1/admin/projects/${projectId}/apps/${appId}`,
							{
								method: "DELETE",
								credentials: "include",
								headers: csrfHeaders(),
							},
						);

						showToast("App deleted successfully", "success");
						setShowDeleteModal(false);
						navigate(`/projects/${projectId}/apps`);
					} catch (error) {
						showToast(error instanceof Error ? error.message : "Failed to delete app", "error");
					}
				}}
				title="Delete Application"
				message={`Are you sure you want to delete "${app?.name}"? This action cannot be undone and will permanently delete all user data, sessions, licenses, API keys, and integrations.`}
				confirmText="Delete App"
				variant="danger"
				requireCaptcha={true}
			/>
		</div>
	);
}
