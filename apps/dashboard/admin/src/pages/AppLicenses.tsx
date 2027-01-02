import {
	Alert,
	Button,
	Checkbox,
	Chip,
	DataTable,
	DataTableRow,
	Dialog,
	DialogBody,
	DialogFooter,
	DialogHeader,
	DialogPopup,
	DialogTitle,
	EmptyState,
	Field,
	FieldDescription,
	formatDateTime,
	formatValidUntil,
	Icon,
	IconType,
	Input,
	Label,
	MenuItem,
	MenuSeparator,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	Tabs,
	TabsItem,
	TabsList,
	TabsPanel,
	Textarea,
} from "@nube-auth/components";
import { type FormEvent, type KeyboardEvent, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { GiveLicenseDialog } from "../components/GrantLicense";
import { Person, SearchField, StatusChip, TestChip } from "../components/List";
import { LoadFailed, PageHeader, StatCard } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { PlanPrices } from "../components/PlanPrices";
import { RowMenu } from "../components/RowMenu";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import {
	useApp,
	useCreateV2Plan,
	useDeleteV2Plan,
	useRevokeV2License,
	useUpdateV2Plan,
	useV2LicenseHistory,
	useV2LicenseSummary,
	useV2Licenses,
	useV2Plans,
	type V2License,
	type V2Plan,
} from "../hooks/api";

type Features = V2Plan["features"];

const SOURCES: Record<string, string> = {
	purchase: "Bought",
	auto_free: "Free at sign-up",
	admin_grant: "Given by an admin",
	app_grant: "Given by the app",
	invitation: "Invitation",
	webhook: "From a webhook",
};

const STATUSES: Record<string, string> = {
	active: "Active",
	trialing: "Trial",
	canceled: "Canceled",
	expired: "Expired",
	suspended: "Suspended",
};

const words = (value: string) => value.replace(/_/g, " ");
const featureText = (value: boolean | number | string) =>
	value === true ? "yes" : value === false ? "no" : value === -1 ? "unlimited" : String(value);
const errorText = (error: unknown) => (error instanceof Error ? error.message : "That did not work");

export function AppLicensesPage() {
	const { projectId = "", appId = "" } = useParams<{ projectId: string; appId: string }>();
	const app = useApp(projectId, appId);
	const [search, setSearch] = useSearchParams();
	const tab = search.get("tab") === "licenses" ? "licenses" : "plans";
	const [editing, setEditing] = useState<V2Plan | "new" | null>(null);
	const [giving, setGiving] = useState(false);

	if (app.isPending) return <PageLoader />;
	if (!app.data) return <LoadFailed onRetry={app.refetch}>This app did not load.</LoadFailed>;

	return (
		<>
			<PageHeader
				title="Licenses & plans"
				actions={
					<Button onClick={() => (tab === "plans" ? setEditing("new") : setGiving(true))}>
						<Icon icon={IconType.Add} size={16} />
						{tab === "plans" ? "Add a plan" : "Give a license"}
					</Button>
				}
			>
				What {app.data.name} sells, and who has it.
			</PageHeader>

			<Tabs
				value={tab}
				onValueChange={(value) => setSearch(value === "licenses" ? { tab: value } : {}, { replace: true })}
			>
				<TabsList className="self-start">
					<TabsItem value="plans">Plans</TabsItem>
					<TabsItem value="licenses">Licenses</TabsItem>
				</TabsList>
				<TabsPanel value="plans" className="mt-4">
					<Plans appId={appId} editing={editing} onEdit={setEditing} />
				</TabsPanel>
				<TabsPanel value="licenses" className="mt-4">
					<Licenses appId={appId} />
				</TabsPanel>
			</Tabs>

			{giving && <GiveLicenseDialog projectId={projectId} appId={appId} onClose={() => setGiving(false)} />}
		</>
	);
}

function Plans({
	appId,
	editing,
	onEdit,
}: {
	appId: string;
	editing: V2Plan | "new" | null;
	onEdit: (plan: V2Plan | "new" | null) => void;
}) {
	const { showToast } = useToast();
	const query = useV2Plans(appId);
	const remove = useDeleteV2Plan(appId);
	const [deleting, setDeleting] = useState<V2Plan | null>(null);
	const [pricing, setPricing] = useState<string | null>(null);
	const plans = query.data?.plans;

	if (query.isPending) return <PageLoader />;
	if (!plans) return <LoadFailed onRetry={query.refetch}>The plans did not load.</LoadFailed>;

	return (
		<div className="space-y-10">
			{plans.length === 0 && (
				<EmptyState
					icon={IconType.Key}
					title="No plans yet"
					description="A plan says what someone gets. Its prices say what they pay."
				/>
			)}
			{plans.map((plan) => (
				<section key={plan.planId} aria-labelledby={plan.planId} className="space-y-3">
					<div className="flex items-start justify-between gap-3">
						<div className="min-w-0 space-y-1">
							<div className="flex flex-wrap items-center gap-2">
								<h2 id={plan.planId} className="text-lg font-semibold">
									{plan.name}
								</h2>
								{plan.isDefault && (
									<Chip size="sm" variant="info">
										Default
									</Chip>
								)}
								{!plan.isActive && <Chip size="sm">Off</Chip>}
							</div>
							{plan.description && <p className="text-muted">{plan.description}</p>}
							<p className="text-xs break-all text-muted">
								<code>{plan.slug}</code> · <code>{plan.planId}</code>
							</p>
							{Object.keys(plan.features).length > 0 && (
								<ul aria-label="Features" className="flex flex-wrap gap-1.5 pt-1">
									{Object.entries(plan.features).map(([key, value]) => (
										<li key={key}>
											<Chip size="sm" variant="outline">
												{words(key)}: {featureText(value)}
											</Chip>
										</li>
									))}
								</ul>
							)}
						</div>
						<RowMenu label={`Actions for the ${plan.name} plan`}>
							<MenuItem onClick={() => onEdit(plan)}>
								<Icon icon={IconType.Edit} />
								Edit
							</MenuItem>
							<MenuItem onClick={() => setPricing(plan.planId)}>
								<Icon icon={IconType.Add} />
								Add a price
							</MenuItem>
							<MenuItem
								onClick={() =>
									navigator.clipboard.writeText(plan.planId).then(
										() => showToast("Plan ID copied", "success"),
										() => showToast("Could not copy", "error"),
									)
								}
							>
								<Icon icon={IconType.Copy} />
								Copy plan ID
							</MenuItem>
							<MenuSeparator />
							<MenuItem onClick={() => setDeleting(plan)}>
								<Icon icon={IconType.Delete} />
								Delete
							</MenuItem>
						</RowMenu>
					</div>
					<PlanPrices
						appId={appId}
						plan={plan}
						adding={pricing === plan.planId}
						onAddingChange={(adding) => setPricing(adding ? plan.planId : null)}
					/>
				</section>
			))}

			{editing && (
				<PlanDialog appId={appId} plan={editing === "new" ? null : editing} onClose={() => onEdit(null)} />
			)}

			<ConfirmModal
				isOpen={!!deleting}
				onClose={() => setDeleting(null)}
				onConfirm={async () => {
					if (!deleting) return;
					await remove.mutateAsync(deleting.planId).then(
						() => showToast("Plan deleted", "success"),
						(error) => showToast(errorText(error), "error"),
					);
				}}
				title={`Delete the ${deleting?.name} plan?`}
				message={`It can no longer be bought. Licenses and running subscriptions stay, but license checks stop returning this plan and its features.${deleting?.isDefault ? " The app will have no default plan." : ""} You cannot undo this.`}
				confirmText="Delete"
				variant="danger"
			/>
		</div>
	);
}

function PlanDialog({ appId, plan, onClose }: { appId: string; plan: V2Plan | null; onClose: () => void }) {
	const { showToast } = useToast();
	const create = useCreateV2Plan(appId);
	const update = useUpdateV2Plan(appId);
	const [name, setName] = useState(plan?.name ?? "");
	const [slug, setSlug] = useState(plan?.slug ?? "");
	const [description, setDescription] = useState(plan?.description ?? "");
	const [order, setOrder] = useState(String(plan?.displayOrder ?? 0));
	const [isDefault, setIsDefault] = useState(plan?.isDefault ?? false);
	const [features, setFeatures] = useState<Features>({ ...plan?.features });
	const [key, setKey] = useState("");
	const [value, setValue] = useState("");
	const isPending = create.isPending || update.isPending;
	const error = create.error ?? update.error;

	const addFeature = () => {
		if (!key.trim()) return;
		const number = Number(value);
		const parsed =
			value === "true"
				? true
				: value === "false"
					? false
					: value !== "" && Number.isInteger(number)
						? number
						: value;
		setFeatures({ ...features, [key.trim()]: parsed });
		setKey("");
		setValue("");
	};
	const onEnter = (event: KeyboardEvent) => {
		if (event.key !== "Enter") return;
		event.preventDefault();
		addFeature();
	};

	const submit = (event: FormEvent) => {
		event.preventDefault();
		const data = { name, features, displayOrder: Number(order) || 0, isDefault };
		const onSuccess = () => {
			showToast("Plan saved", "success");
			onClose();
		};
		// The API takes no null description on a new plan, and never changes a slug.
		if (plan)
			update.mutate({ planId: plan.planId, data: { ...data, description: description || null } }, { onSuccess });
		else create.mutate({ ...data, slug, description: description || undefined }, { onSuccess });
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className="flex max-h-[calc(100dvh-2rem)] w-lg flex-col">
				<DialogHeader>
					<DialogTitle>{plan ? `Edit ${plan.name}` : "Add a plan"}</DialogTitle>
				</DialogHeader>
				<form onSubmit={submit} className="flex min-h-0 flex-col">
					<DialogBody className="min-h-0 space-y-5 overflow-y-auto">
						<Field>
							<Label htmlFor="plan-name">Name</Label>
							<Input
								id="plan-name"
								required
								maxLength={255}
								value={name}
								onChange={(event) => setName(event.target.value)}
							/>
						</Field>
						<Field>
							<Label htmlFor="plan-slug">Slug</Label>
							<Input
								id="plan-slug"
								required
								disabled={!!plan}
								maxLength={100}
								pattern="[a-z0-9_\-]+"
								aria-describedby="plan-slug-help"
								value={slug}
								onChange={(event) => setSlug(event.target.value)}
							/>
							<FieldDescription id="plan-slug-help">
								{plan
									? "Your code uses it, so it cannot change."
									: "The name your code uses. Lowercase letters, numbers, - and _."}
							</FieldDescription>
						</Field>
						<Field>
							<Label htmlFor="plan-description">
								Description <span className="text-muted">(optional)</span>
							</Label>
							<Textarea
								id="plan-description"
								value={description}
								onChange={(event) => setDescription(event.target.value)}
							/>
						</Field>
						<Field>
							<Label htmlFor="plan-order">Display order</Label>
							<Input
								id="plan-order"
								type="number"
								min="0"
								step="1"
								value={order}
								onChange={(event) => setOrder(event.target.value)}
							/>
						</Field>
						<Label className="flex cursor-pointer items-center gap-2">
							<Checkbox checked={isDefault} onCheckedChange={(on) => setIsDefault(on === true)} />
							Default plan: people get it when they first sign in
						</Label>
						<fieldset className="space-y-2">
							<legend className="font-semibold">Features</legend>
							<p className="text-sm text-muted">
								True or false turns a feature on or off. A number sets a limit, and -1 means unlimited.
								Text works too.
							</p>
							<div className="flex flex-wrap gap-2">
								<Input
									className="min-w-32 flex-1"
									aria-label="Feature key"
									placeholder="api_calls"
									value={key}
									onChange={(event) => setKey(event.target.value.replace(/\s+/g, "_").toLowerCase())}
									onKeyDown={onEnter}
								/>
								<Input
									className="min-w-24 flex-1"
									aria-label="Feature value"
									placeholder="100"
									value={value}
									onChange={(event) => setValue(event.target.value)}
									onKeyDown={onEnter}
								/>
								<Button type="button" variant="outline" onClick={addFeature}>
									Add
								</Button>
							</div>
							<ul className="space-y-1">
								{Object.entries(features).map(([feature, current]) => (
									<li key={feature} className="flex items-center justify-between gap-2">
										<span className="min-w-0 break-all">
											<code className="text-sm">{feature}</code>: {featureText(current)}
										</span>
										<Button
											type="button"
											variant="plain"
											size="sm-icon"
											aria-label={`Remove ${feature}`}
											onClick={() => {
												const { [feature]: _removed, ...rest } = features;
												setFeatures(rest);
											}}
										>
											<Icon icon={IconType.Cancel} size={16} />
										</Button>
									</li>
								))}
							</ul>
						</fieldset>
						{error && (
							<Alert variant="danger" role="alert">
								<span>{error.message}</span>
							</Alert>
						)}
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>
							Cancel
						</Button>
						<Button type="submit" disabled={isPending}>
							{isPending ? "Saving…" : "Save"}
						</Button>
					</DialogFooter>
				</form>
			</DialogPopup>
		</Dialog>
	);
}

function Licenses({ appId }: { appId: string }) {
	const { showToast } = useToast();
	const [status, setStatus] = useState("");
	const [source, setSource] = useState("");
	const [search, setSearch] = useState("");
	const query = useV2Licenses(appId, { status: status || undefined, source: source || undefined });
	const summary = useV2LicenseSummary(appId);
	const plans = useV2Plans(appId).data?.plans ?? [];
	const revoke = useRevokeV2License(appId);
	const [history, setHistory] = useState<V2License | null>(null);
	const [revoking, setRevoking] = useState<V2License | null>(null);

	const term = search.trim().toLowerCase();
	const licenses = query.data?.licenses.filter((license) =>
		`${license.userName ?? ""} ${license.userEmail ?? ""}`.toLowerCase().includes(term),
	);
	const counts = Object.entries(summary.data?.statusCounts ?? {});
	// The API moves a revoked license to the plan with this slug, when there is one.
	const freePlan = plans.find((plan) => plan.slug === "free");
	const who = (license: V2License) => license.userName || license.userEmail || "this person";
	const filtered = !!(status || source || term);

	return (
		<div className="space-y-4">
			{counts.length > 0 && (
				<dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
					{counts.map(([name, count]) => (
						<StatCard key={name} label={STATUSES[name] ?? words(name)} value={count} />
					))}
				</dl>
			)}

			<div className="flex flex-wrap gap-2">
				<SearchField value={search} onChange={setSearch} label="Name or email" />
				<Select
					label="Status"
					className="w-full sm:w-48"
					value={status}
					onChange={setStatus}
					options={[
						{ value: "", label: "All statuses" },
						...Object.entries(STATUSES).map(([value, label]) => ({ value, label })),
					]}
				/>
				<Select
					label="Source"
					className="w-full sm:w-48"
					value={source}
					onChange={setSource}
					options={[
						{ value: "", label: "All sources" },
						...Object.entries(SOURCES).map(([value, label]) => ({ value, label })),
					]}
				/>
			</div>

			{query.isPending ? (
				<PageLoader />
			) : !licenses ? (
				<LoadFailed onRetry={query.refetch}>The licenses did not load.</LoadFailed>
			) : (
				<DataTable
					isEmpty={licenses.length === 0}
					emptyState={
						<EmptyState
							icon={IconType.License}
							title={filtered ? "No license matches" : "No licenses yet"}
							description={
								filtered
									? "Try another name, status or source."
									: "A license appears when someone gets a plan."
							}
						/>
					}
				>
					<TableHeader>
						<tr>
							<TableHead>Person</TableHead>
							<TableHead className="max-sm:hidden">Plan</TableHead>
							<TableHead>Status</TableHead>
							<TableHead className="max-lg:hidden">Source</TableHead>
							<TableHead className="max-md:hidden">Valid until</TableHead>
							<TableHead>
								<span className="sr-only">Actions</span>
							</TableHead>
						</tr>
					</TableHeader>
					<TableBody>
						{licenses.map((license) => (
							<DataTableRow key={license.licenseId}>
								<TableCell className="w-full max-w-0">
									<Person name={license.userName} email={license.userEmail} />
									<div className="truncate text-sm text-muted sm:hidden">
										{license.plan?.name ?? "Deleted plan"}
									</div>
								</TableCell>
								<TableCell className="whitespace-nowrap max-sm:hidden">
									{license.plan?.name ?? "Deleted plan"}
								</TableCell>
								<TableCell>
									<div className="flex gap-1">
										<StatusChip status={license.status} />
										{license.isTest && <TestChip />}
									</div>
								</TableCell>
								<TableCell className="whitespace-nowrap text-muted max-lg:hidden">
									{SOURCES[license.source] ?? words(license.source)}
								</TableCell>
								<TableCell className="whitespace-nowrap text-muted max-md:hidden">
									{formatValidUntil(license.validUntil)}
								</TableCell>
								<TableCell className="text-right">
									<RowMenu label={`Actions for the license of ${who(license)}`}>
										<MenuItem onClick={() => setHistory(license)}>
											<Icon icon={IconType.Clock} />
											History
										</MenuItem>
										<MenuItem
											onClick={() =>
												navigator.clipboard.writeText(license.licenseId).then(
													() => showToast("License ID copied", "success"),
													() => showToast("Could not copy", "error"),
												)
											}
										>
											<Icon icon={IconType.Copy} />
											Copy license ID
										</MenuItem>
										<MenuSeparator />
										<MenuItem onClick={() => setRevoking(license)}>
											<Icon icon={IconType.Delete} />
											Revoke
										</MenuItem>
									</RowMenu>
								</TableCell>
							</DataTableRow>
						))}
					</TableBody>
				</DataTable>
			)}

			{history && (
				<HistoryDialog appId={appId} license={history} plans={plans} onClose={() => setHistory(null)} />
			)}

			<ConfirmModal
				isOpen={!!revoking}
				onClose={() => setRevoking(null)}
				onConfirm={async () => {
					if (!revoking) return;
					await revoke.mutateAsync(revoking.licenseId).then(
						() => showToast("License revoked", "success"),
						(error) => showToast(errorText(error), "error"),
					);
				}}
				title={`Revoke the license of ${revoking ? who(revoking) : ""}?`}
				message={`A subscription that pays for it is canceled at once. Nothing is refunded. ${
					freePlan
						? `The license moves to the ${freePlan.name} plan, with no end date.`
						: "The license is removed and this person loses what it gave."
				}`}
				confirmText="Revoke"
				variant="danger"
			/>
		</div>
	);
}

const CHANGES: Record<string, string> = {
	created: "Created",
	status_changed: "Status changed",
	plan_changed: "Plan changed",
	expiry_extended: "End date moved later",
	expiry_reduced: "End date moved earlier",
	renewed: "Renewed",
	expired: "Expired",
	deleted: "Removed",
};

const REASONS: Record<string, string> = {
	admin_manual: "By an admin",
	admin_canceled: "Canceled by an admin",
	user_canceled: "Canceled by the person",
	app_canceled: "Canceled by the app",
	purchase: "Purchase",
	renewal: "Renewal",
};

function HistoryDialog({
	appId,
	license,
	plans,
	onClose,
}: {
	appId: string;
	license: V2License;
	plans: V2Plan[];
	onClose: () => void;
}) {
	const query = useV2LicenseHistory(appId, license.licenseId);
	const history = query.data?.history;

	// The API stores what changed as an object. A plan may be an internal number there, which has no name here.
	const describe = (change: unknown) => {
		if (!change || typeof change !== "object") return "";
		const record = change as Record<string, unknown>;
		const parts: string[] = [];
		const plan = plans.find((p) => p.planId === record["plan_id"]);
		if (plan) parts.push(`Plan: ${plan.name}`);
		const status = record["status"];
		if (typeof status === "string") parts.push(`Status: ${STATUSES[status] ?? words(status)}`);
		if ("valid_until" in record) {
			parts.push(`Valid until: ${formatValidUntil(record["valid_until"] as string | null)}`);
		}
		if (record["subscription_status"] === "canceled") parts.push("Subscription canceled at the end of the period");
		if (record["resumed"]) parts.push("Subscription resumed");
		return parts.join(" · ");
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className="flex max-h-[calc(100dvh-2rem)] w-lg flex-col">
				<DialogHeader>
					<DialogTitle>History of {license.userName || license.userEmail || "this license"}</DialogTitle>
				</DialogHeader>
				<DialogBody className="min-h-0 overflow-y-auto">
					<p className="text-xs break-all text-muted">
						<code>{license.licenseId}</code>
					</p>
					{query.isPending ? (
						<PageLoader />
					) : !history ? (
						<LoadFailed onRetry={query.refetch}>The history did not load.</LoadFailed>
					) : history.length === 0 ? (
						<EmptyState icon={IconType.Clock} title="No changes recorded" />
					) : (
						<ul className="divide-y divide-border">
							{history.map((entry) => (
								<li key={entry.historyId} className="py-3 text-sm">
									<div className="flex flex-wrap justify-between gap-x-3">
										<span className="font-medium">
											{CHANGES[entry.changeType] ?? words(entry.changeType)}
										</span>
										<span className="text-muted">{formatDateTime(entry.createdAt)}</span>
									</div>
									<div className="text-muted">{describe(entry.newValue)}</div>
									{entry.reason && (
										<div className="text-muted">{REASONS[entry.reason] ?? words(entry.reason)}</div>
									)}
									{entry.notes && <div>Note: {entry.notes}</div>}
								</li>
							))}
						</ul>
					)}
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onClose}>
						Close
					</Button>
				</DialogFooter>
			</DialogPopup>
		</Dialog>
	);
}
