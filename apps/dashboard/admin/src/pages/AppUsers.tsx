import {
	Alert,
	Button,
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
	FieldLabel,
	formatDate,
	formatValidUntil,
	Icon,
	IconType,
	MenuItem,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
} from "@nube-auth/components";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { GiveLicenseDialog } from "../components/GrantLicense";
import { Pager, Person, SearchField, StatusChip } from "../components/List";
import { plural } from "../components/NeedsAttention";
import { CopyButton, LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { RowMenu } from "../components/RowMenu";
import { Select } from "../components/Select";
import { SidePanel } from "../components/SidePanel";
import { useToast } from "../components/Toast";
import { type AppUser, useAppUsers, useRemoveAppUser, useUpdateV2License, useV2Plans } from "../hooks/api";

type OwnedLicense = AppUser["licenses"][number];

const PAGE = 50;
const SHOWN = 2;

export function AppUsersPage() {
	const { projectId = "", appId = "" } = useParams<{ projectId: string; appId: string }>();
	const { data, isPending, refetch } = useAppUsers(projectId, appId);
	const [search, setSearch] = useState("");
	const [status, setStatus] = useState("");
	const [plan, setPlan] = useState("");
	const [offset, setOffset] = useState(0);
	const [openId, setOpenId] = useState<string | null>(null);

	const users = data?.users ?? [];
	const plans = [...new Set(users.flatMap((user) => user.licenses.map((license) => license.plan)))].sort();
	const text = search.trim().toLowerCase();
	const found = users.filter(
		(user) =>
			`${user.name ?? ""} ${user.email}`.toLowerCase().includes(text) &&
			(!status ||
				(status === "no_license"
					? user.licenses.length === 0
					: user.licenses.some((license) => license.status === status))) &&
			(!plan || user.licenses.some((license) => license.plan === plan)),
	);
	const open = users.find((user) => user.id === openId);
	const filter = (set: (value: string) => void) => (value: string) => {
		set(value);
		setOffset(0);
	};

	return (
		<>
			<PageHeader title="Users">
				{data
					? `${plural(users.length, "person", "people")} signed in to this app.`
					: "People who signed in to this app."}
			</PageHeader>

			{isPending ? (
				<PageLoader />
			) : !data ? (
				<LoadFailed onRetry={refetch}>The users did not load.</LoadFailed>
			) : users.length === 0 ? (
				<DataTable
					isEmpty
					emptyState={
						<EmptyState
							icon={IconType.UserMultiple}
							title="No users yet"
							description="People show up here after they sign in to your app."
						/>
					}
				/>
			) : (
				<>
					<div className="flex flex-wrap gap-2">
						<SearchField value={search} onChange={filter(setSearch)} label="Name or email" />
						<Select
							label="License status"
							value={status}
							onChange={filter(setStatus)}
							className="w-44"
							options={[
								{ value: "", label: "Any status" },
								{ value: "active", label: "Active" },
								{ value: "trialing", label: "Trial" },
								{ value: "suspended", label: "Suspended" },
								{ value: "canceled", label: "Canceled" },
								{ value: "expired", label: "Expired" },
								{ value: "no_license", label: "No license" },
							]}
						/>
						<Select
							label="Plan"
							value={plan}
							onChange={filter(setPlan)}
							className="w-44"
							options={[
								{ value: "", label: "Any plan" },
								...plans.map((name) => ({ value: name, label: name })),
							]}
						/>
					</div>
					<DataTable
						isEmpty={found.length === 0}
						emptyState={<p className="py-8 text-center text-muted">Nobody matches.</p>}
					>
						<TableHeader>
							<tr>
								<TableHead>User</TableHead>
								<TableHead>Licenses</TableHead>
								<TableHead className="max-md:hidden">Last seen</TableHead>
								<TableHead className="max-lg:hidden">Joined</TableHead>
							</tr>
						</TableHeader>
						<TableBody>
							{found.slice(offset, offset + PAGE).map((user) => (
								<DataTableRow key={user.id} onClick={() => setOpenId(user.id)}>
									<TableCell className="w-full max-w-0">
										<button
											type="button"
											aria-haspopup="dialog"
											className="w-full cursor-pointer rounded text-left outline-primary focus-visible:outline-2"
											onClick={(event) => {
												event.stopPropagation();
												setOpenId(user.id);
											}}
										>
											<Person name={user.name} email={user.email} />
										</button>
									</TableCell>
									<TableCell>
										{user.licenses.length === 0 ? (
											<span className="text-muted">None</span>
										) : (
											<ul className="flex flex-col gap-1.5 whitespace-nowrap">
												{user.licenses.slice(0, SHOWN).map((license) => (
													<li key={license.licenseId} className="flex items-center gap-2">
														{license.plan} <StatusChip status={license.status} />
													</li>
												))}
												{user.licenses.length > SHOWN && (
													<li className="text-sm text-muted">
														{user.licenses.length - SHOWN} more
													</li>
												)}
											</ul>
										)}
									</TableCell>
									<TableCell className="whitespace-nowrap text-muted max-md:hidden">
										{formatDate(user.lastSeenAt * 1000)}
									</TableCell>
									<TableCell className="whitespace-nowrap text-muted max-lg:hidden">
										{formatDate(user.createdAt * 1000)}
									</TableCell>
								</DataTableRow>
							))}
						</TableBody>
					</DataTable>
					<Pager offset={offset} limit={PAGE} total={found.length} onChange={setOffset} />
				</>
			)}

			{open && <UserPanel projectId={projectId} appId={appId} user={open} onClose={() => setOpenId(null)} />}
		</>
	);
}

function endOf({ status, validUntil }: OwnedLicense) {
	const end = formatValidUntil(validUntil);
	if (end === "Lifetime") return "No end date.";
	return status === "expired" ? `Ended ${end}.` : `Valid until ${end}.`;
}

function UserPanel({
	projectId,
	appId,
	user,
	onClose,
}: {
	projectId: string;
	appId: string;
	user: AppUser;
	onClose: () => void;
}) {
	const { showToast } = useToast();
	const update = useUpdateV2License(appId);
	const remove = useRemoveAppUser(projectId, appId);
	const [giving, setGiving] = useState(false);
	const [changing, setChanging] = useState<OwnedLicense | null>(null);
	const [removing, setRemoving] = useState(false);
	const name = user.name || user.email;
	const failed = (error: unknown) => showToast(error instanceof Error ? error.message : "That did not work", "error");

	return (
		<SidePanel
			title={
				<>
					<span className="block truncate">{name}</span>
					{user.name && <span className="block truncate text-sm font-normal text-muted">{user.email}</span>}
				</>
			}
			onClose={onClose}
			footer={
				<>
					<Button onClick={() => setGiving(true)}>Give a license</Button>
					<Button variant="danger" onClick={() => setRemoving(true)}>
						Remove from app
					</Button>
				</>
			}
		>
			<section aria-labelledby="user-licenses">
				<h3 id="user-licenses" className="font-semibold">
					Licenses
				</h3>
				{user.licenses.length === 0 ? (
					<p className="mt-2 text-muted">None. Give one to let them use what you sell.</p>
				) : (
					<ul className="mt-2 divide-y divide-border">
						{user.licenses.map((license) => (
							<li key={license.licenseId} className="flex items-start gap-3 py-3">
								<div className="min-w-0 flex-1">
									<div className="flex flex-wrap items-center gap-2 font-medium">
										{license.plan} <StatusChip status={license.status} />
									</div>
									<p className="text-sm text-muted">
										{endOf(license)} Given {formatDate(license.createdAt)}.
									</p>
									<p className="font-mono text-[13px] text-muted">{license.licenseId}</p>
								</div>
								<RowMenu label={`Actions for the ${license.plan} license`}>
									<MenuItem onClick={() => setChanging(license)}>
										<Icon icon={IconType.Edit} />
										Change plan
									</MenuItem>
									<MenuItem
										disabled={update.isPending}
										onClick={() => {
											const status = license.status === "suspended" ? "active" : "suspended";
											update.mutate(
												{ licenseId: license.licenseId, data: { status } },
												{
													onSuccess: () =>
														showToast(
															`${license.plan} is ${status === "active" ? "active again" : "suspended"}`,
															"success",
														),
													onError: failed,
												},
											);
										}}
									>
										<Icon icon={IconType.Shield} />
										{license.status === "suspended" ? "Make active again" : "Suspend"}
									</MenuItem>
								</RowMenu>
							</li>
						))}
					</ul>
				)}
			</section>
			<section aria-labelledby="user-facts">
				<h3 id="user-facts" className="font-semibold">
					Account
				</h3>
				<dl className="mt-2 divide-y divide-border text-sm">
					{[
						["Email checked", user.primaryEmailVerified ? "Yes" : "No"],
						["Joined", formatDate(user.createdAt * 1000)],
						["Last seen", formatDate(user.lastSeenAt * 1000)],
						["User ID", user.id],
					].map(([label, value]) => (
						<div key={label} className="flex justify-between gap-4 py-2.5">
							<dt className="text-muted">{label}</dt>
							<dd className="break-all">{value}</dd>
						</div>
					))}
				</dl>
				<div className="mt-3">
					<CopyButton value={user.id} label="Copy user ID" />
				</div>
			</section>

			{giving && (
				<GiveLicenseDialog
					projectId={projectId}
					appId={appId}
					userId={user.id}
					onClose={() => setGiving(false)}
				/>
			)}
			{changing && (
				<ChangePlanDialog appId={appId} license={changing} who={name} onClose={() => setChanging(null)} />
			)}
			<ConfirmModal
				isOpen={removing}
				onClose={() => setRemoving(false)}
				onConfirm={async () => {
					try {
						await remove.mutateAsync(user.id);
						showToast(`${name} was removed`, "success");
						onClose();
					} catch (error) {
						failed(error);
					}
				}}
				title={`Remove ${name}?`}
				message="Their sessions in this app end, their licenses are removed, and running subscriptions are canceled at the payment provider. Their Nube Auth account stays, and they can sign in again."
				confirmText="Remove"
				variant="danger"
			/>
		</SidePanel>
	);
}

function ChangePlanDialog({
	appId,
	license,
	who,
	onClose,
}: {
	appId: string;
	license: OwnedLicense;
	who: string;
	onClose: () => void;
}) {
	const { showToast } = useToast();
	const { data } = useV2Plans(appId);
	const { mutate: update, isPending, error } = useUpdateV2License(appId);
	const plans = (data?.plans ?? []).filter((plan) => plan.isActive);
	const [planId, setPlanId] = useState("");
	const chosen = planId || plans.find((plan) => plan.name === license.plan)?.planId || "";

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup>
				<DialogHeader>
					<DialogTitle>Change plan</DialogTitle>
				</DialogHeader>
				<form
					onSubmit={(event) => {
						event.preventDefault();
						update(
							{ licenseId: license.licenseId, data: { planId: chosen } },
							{
								onSuccess: () => {
									showToast("Plan changed", "success");
									onClose();
								},
							},
						);
					}}
				>
					<DialogBody className="space-y-5">
						<p className="text-muted">
							For {who}. This changes what the license allows, not what a subscription costs.
						</p>
						<Field>
							<FieldLabel>Plan</FieldLabel>
							<Select
								value={chosen}
								onChange={setPlanId}
								options={plans.map((plan) => ({ value: plan.planId, label: plan.name }))}
								className="w-full"
							/>
						</Field>
						{error && (
							<Alert variant="danger" role="alert">
								{error.message}
							</Alert>
						)}
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>
							Cancel
						</Button>
						<Button type="submit" disabled={isPending || !chosen}>
							{isPending ? "Saving…" : "Change plan"}
						</Button>
					</DialogFooter>
				</form>
			</DialogPopup>
		</Dialog>
	);
}
