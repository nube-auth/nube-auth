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
	FieldLabel,
	formatDate,
	formatMoney,
	Icon,
	IconType,
	Input,
	Label,
	MenuItem,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
} from "@nube-auth/components";
import { type FormEvent, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { RowMenu } from "../components/RowMenu";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import {
	useApp,
	useCreateV2PromoCode,
	useCreateV2Promotion,
	useDeactivateV2PromoCode,
	useDeactivateV2Promotion,
	useUpdateV2Promotion,
	useV2Plans,
	useV2Promotions,
	type V2PromoCode,
	type V2Promotion,
} from "../hooks/api";

const discountText = (promo: V2Promotion) =>
	promo.discountType === "percent" ? `${promo.discountValue}% off` : `${formatMoney(promo.discountValue, "USD")} off`;

const usedText = (used: number, max: number | null) => (max ? `${used} of ${max}` : String(used));

function State({ promo }: { promo: V2Promotion }) {
	const now = Date.now();
	const [label, variant] = !promo.isActive
		? (["Off", "default"] as const)
		: promo.endsAt && new Date(promo.endsAt).getTime() < now
			? (["Ended", "default"] as const)
			: new Date(promo.startsAt).getTime() > now
				? (["Scheduled", "warning"] as const)
				: (["Active", "success"] as const);
	return (
		<Chip size="sm" variant={variant}>
			{label}
		</Chip>
	);
}

/** A date as a datetime-local input holds it: in the reader's own time zone. */
const toLocalInput = (date: string | null) => {
	if (!date) return "";
	const at = new Date(date);
	return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function AppPromotionsPage() {
	const { projectId = "", appId = "" } = useParams<{ projectId: string; appId: string }>();
	const { showToast } = useToast();
	const app = useApp(projectId, appId);
	const query = useV2Promotions(appId);
	const deactivate = useDeactivateV2Promotion(appId);
	const [editing, setEditing] = useState<V2Promotion | "new" | null>(null);
	const [codesOf, setCodesOf] = useState<string | null>(null);
	const [turningOff, setTurningOff] = useState<V2Promotion | null>(null);

	if (app.isPending) return <PageLoader />;
	if (!app.data) return <LoadFailed onRetry={app.refetch}>This app did not load.</LoadFailed>;

	const promotions = query.data?.promotions;
	const withCodes = promotions?.find((promo) => promo.promotionId === codesOf);
	const add = (
		<Button onClick={() => setEditing("new")}>
			<Icon icon={IconType.Add} size={16} />
			Add a promotion
		</Button>
	);

	return (
		<>
			<PageHeader title="Promotions" actions={promotions?.length ? add : undefined}>
				Discounts on the plans of {app.data.name}, used with a code.
			</PageHeader>

			{query.isPending ? (
				<PageLoader />
			) : !promotions ? (
				<LoadFailed onRetry={query.refetch}>The promotions did not load.</LoadFailed>
			) : (
				<DataTable
					isEmpty={promotions.length === 0}
					emptyState={
						<EmptyState
							icon={IconType.Ticket}
							title="No promotions yet"
							description="Add one to give a discount on your plans."
							action={add}
						/>
					}
				>
					<TableHeader>
						<tr>
							<TableHead>Name</TableHead>
							<TableHead className="max-sm:hidden">Discount</TableHead>
							<TableHead className="max-md:hidden">Used</TableHead>
							<TableHead className="max-lg:hidden">Runs</TableHead>
							<TableHead>Status</TableHead>
							<TableHead>
								<span className="sr-only">Actions</span>
							</TableHead>
						</tr>
					</TableHeader>
					<TableBody>
						{promotions.map((promo) => (
							<DataTableRow key={promo.promotionId}>
								<TableCell className="w-full">
									<div className="font-medium">{promo.name}</div>
									<div className="text-sm sm:hidden">{discountText(promo)}</div>
									<div className="text-sm text-muted">
										{promo.plans.map((plan) => plan.name).join(", ")}
										{promo.isNewCustomersOnly && " · New customers only"}
									</div>
								</TableCell>
								<TableCell className="whitespace-nowrap max-sm:hidden">{discountText(promo)}</TableCell>
								<TableCell className="whitespace-nowrap tabular-nums max-md:hidden">
									{usedText(promo.currentRedemptions, promo.maxRedemptions)}
								</TableCell>
								<TableCell className="whitespace-nowrap text-muted max-lg:hidden">
									{formatDate(promo.startsAt)} to {promo.endsAt ? formatDate(promo.endsAt) : "no end"}
								</TableCell>
								<TableCell>
									<State promo={promo} />
								</TableCell>
								<TableCell className="text-right">
									<RowMenu label={`Actions for ${promo.name}`}>
										<MenuItem onClick={() => setCodesOf(promo.promotionId)}>
											<Icon icon={IconType.Ticket} />
											Codes
										</MenuItem>
										<MenuItem onClick={() => setEditing(promo)}>
											<Icon icon={IconType.Edit} />
											Edit
										</MenuItem>
										{promo.isActive && (
											<MenuItem onClick={() => setTurningOff(promo)}>
												<Icon icon={IconType.Flash} />
												Turn off
											</MenuItem>
										)}
									</RowMenu>
								</TableCell>
							</DataTableRow>
						))}
					</TableBody>
				</DataTable>
			)}

			{editing && (
				<PromotionDialog
					projectId={projectId}
					appId={appId}
					promo={editing === "new" ? null : editing}
					onClose={() => setEditing(null)}
				/>
			)}
			{withCodes && <CodesDialog appId={appId} promo={withCodes} onClose={() => setCodesOf(null)} />}

			<ConfirmModal
				isOpen={!!turningOff}
				onClose={() => setTurningOff(null)}
				onConfirm={async () => {
					if (!turningOff) return;
					await deactivate.mutateAsync(turningOff.promotionId).then(
						() => showToast("Promotion turned off", "success"),
						(error: Error) => showToast(error.message, "error"),
					);
				}}
				title={`Turn off ${turningOff?.name}?`}
				message="Its codes stop working at checkout. You cannot turn it back on here."
				confirmText="Turn off"
				variant="warning"
			/>
		</>
	);
}

function PromotionDialog({
	projectId,
	appId,
	promo,
	onClose,
}: {
	projectId: string;
	appId: string;
	promo: V2Promotion | null;
	onClose: () => void;
}) {
	const { showToast } = useToast();
	const plans = useV2Plans(appId);
	const create = useCreateV2Promotion(appId);
	const update = useUpdateV2Promotion(appId);
	const [name, setName] = useState(promo?.name ?? "");
	const [type, setType] = useState("percent");
	const [value, setValue] = useState("");
	const [max, setMax] = useState(promo?.maxRedemptions?.toString() ?? "");
	const [startsAt, setStartsAt] = useState(toLocalInput(promo?.startsAt ?? null));
	const [endsAt, setEndsAt] = useState(toLocalInput(promo?.endsAt ?? null));
	const [newOnly, setNewOnly] = useState(promo?.isNewCustomersOnly ?? false);
	const [planIds, setPlanIds] = useState<string[]>(promo?.plans.map((plan) => plan.planId) ?? []);
	const isPending = create.isPending || update.isPending;
	const error = create.error ?? update.error ?? plans.error;
	const active = plans.data?.plans.filter((plan) => plan.isActive) ?? [];

	const submit = (event: FormEvent) => {
		event.preventDefault();
		const iso = (local: string) => new Date(local).toISOString();
		const data = { name, isNewCustomersOnly: newOnly, planIds };
		const onSuccess = () => {
			showToast("Promotion saved", "success");
			onClose();
		};
		if (promo) {
			update.mutate(
				{
					promoId: promo.promotionId,
					data: {
						...data,
						maxRedemptions: max ? Number(max) : null,
						startsAt: startsAt ? iso(startsAt) : undefined,
						endsAt: endsAt ? iso(endsAt) : null,
					},
				},
				{ onSuccess },
			);
		} else {
			// The API needs a start, and takes no null for the rest.
			create.mutate(
				{
					...data,
					discountType: type,
					discountValue: type === "fixed" ? Math.round(Number(value) * 100) : Number(value),
					maxRedemptions: max ? Number(max) : undefined,
					startsAt: startsAt ? iso(startsAt) : new Date().toISOString(),
					endsAt: endsAt ? iso(endsAt) : undefined,
				},
				{ onSuccess },
			);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className="flex max-h-[calc(100dvh-2rem)] w-lg flex-col">
				<DialogHeader>
					<DialogTitle>{promo ? `Edit ${promo.name}` : "Add a promotion"}</DialogTitle>
				</DialogHeader>
				<form onSubmit={submit} className="flex min-h-0 flex-col">
					<DialogBody className="min-h-0 space-y-5 overflow-y-auto">
						<Field>
							<Label htmlFor="promo-name">Name</Label>
							<Input
								id="promo-name"
								required
								maxLength={255}
								value={name}
								onChange={(event) => setName(event.target.value)}
							/>
						</Field>
						{promo ? (
							<p className="text-sm text-muted">
								{discountText(promo)}. The discount cannot change. To give another one, turn this
								promotion off and add a new one.
							</p>
						) : (
							<div className="grid grid-cols-2 gap-4">
								<Field>
									<FieldLabel>Discount type</FieldLabel>
									<Select
										value={type}
										onChange={(next) => {
											setType(next);
											setValue("");
										}}
										options={[
											{ value: "percent", label: "Percentage" },
											{ value: "fixed", label: "Fixed amount" },
										]}
										className="w-full"
									/>
								</Field>
								<Field>
									<Label htmlFor="promo-value">
										{type === "fixed" ? "Dollars off" : "Percent off"}
									</Label>
									<Input
										id="promo-value"
										type="number"
										required
										min={type === "fixed" ? "0.01" : "1"}
										max={type === "fixed" ? undefined : "100"}
										step={type === "fixed" ? "0.01" : "1"}
										value={value}
										onChange={(event) => setValue(event.target.value)}
									/>
								</Field>
							</div>
						)}
						<Field>
							<Label htmlFor="promo-max">
								Most times it can be used <span className="text-muted">(optional)</span>
							</Label>
							<Input
								id="promo-max"
								type="number"
								min="1"
								step="1"
								value={max}
								onChange={(event) => setMax(event.target.value)}
							/>
						</Field>
						<div className="grid gap-4 sm:grid-cols-2">
							<Field>
								<Label htmlFor="promo-start">Starts</Label>
								<Input
									id="promo-start"
									type="datetime-local"
									aria-describedby="promo-when"
									value={startsAt}
									onChange={(event) => setStartsAt(event.target.value)}
								/>
							</Field>
							<Field>
								<Label htmlFor="promo-end">Ends</Label>
								<Input
									id="promo-end"
									type="datetime-local"
									aria-describedby="promo-when"
									value={endsAt}
									onChange={(event) => setEndsAt(event.target.value)}
								/>
							</Field>
						</div>
						<p id="promo-when" className="text-sm text-muted">
							{promo ? "Leave the end empty for none." : "Empty means it starts now and has no end."}
						</p>
						<Label className="flex cursor-pointer items-center gap-2">
							<Checkbox checked={newOnly} onCheckedChange={(on) => setNewOnly(on === true)} />
							New customers only
						</Label>
						<fieldset className="space-y-2">
							<legend className="mb-2 font-semibold">Plans it applies to</legend>
							{plans.isSuccess && active.length === 0 && (
								<p className="text-sm text-muted">
									A promotion needs a plan.{" "}
									<Link className="underline" to={`/projects/${projectId}/apps/${appId}/licenses`}>
										Add a plan first
									</Link>
									.
								</p>
							)}
							{active.map((plan) => (
								<Label key={plan.planId} className="flex cursor-pointer items-center gap-2 font-normal">
									<Checkbox
										checked={planIds.includes(plan.planId)}
										onCheckedChange={(on) =>
											setPlanIds(
												on
													? [...planIds, plan.planId]
													: planIds.filter((id) => id !== plan.planId),
											)
										}
									/>
									{plan.name}
								</Label>
							))}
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
						<Button type="submit" disabled={isPending || planIds.length === 0}>
							{isPending ? "Saving…" : "Save"}
						</Button>
					</DialogFooter>
				</form>
			</DialogPopup>
		</Dialog>
	);
}

function CodesDialog({ appId, promo, onClose }: { appId: string; promo: V2Promotion; onClose: () => void }) {
	const { showToast } = useToast();
	const create = useCreateV2PromoCode(appId);
	const deactivate = useDeactivateV2PromoCode(appId);
	const [code, setCode] = useState("");
	const [max, setMax] = useState("");
	const [turningOff, setTurningOff] = useState<V2PromoCode | null>(null);

	const submit = (event: FormEvent) => {
		event.preventDefault();
		create.mutate(
			{ promoId: promo.promotionId, data: { code, maxUses: max ? Number(max) : undefined } },
			{
				onSuccess: () => {
					showToast("Code added", "success");
					setCode("");
					setMax("");
				},
			},
		);
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className="flex max-h-[calc(100dvh-2rem)] w-lg flex-col">
				<DialogHeader>
					<DialogTitle>Codes for {promo.name}</DialogTitle>
				</DialogHeader>
				<DialogBody className="min-h-0 space-y-4 overflow-y-auto">
					{promo.codes.length === 0 ? (
						<p className="text-muted">No codes yet. People need a code to get this discount.</p>
					) : (
						<ul className="divide-y divide-border">
							{promo.codes.map((item) => (
								<li key={item.codeId} className="flex min-h-12 items-center gap-3 py-2">
									<div className="min-w-0 flex-1">
										<code className="font-medium break-all">{item.code}</code>
										<div className="text-sm text-muted">
											Used {usedText(item.currentUses, item.maxUses)}
										</div>
									</div>
									{item.isActive ? (
										<Button variant="outline" size="sm" onClick={() => setTurningOff(item)}>
											Turn off<span className="sr-only"> {item.code}</span>
										</Button>
									) : (
										<Chip size="sm">Off</Chip>
									)}
								</li>
							))}
						</ul>
					)}

					<form onSubmit={submit} className="flex flex-wrap items-end gap-2 border-t border-border pt-4">
						<Field className="min-w-40 flex-1">
							<Label htmlFor="code-name">New code</Label>
							<Input
								id="code-name"
								required
								maxLength={50}
								className="font-mono"
								value={code}
								onChange={(event) => setCode(event.target.value.toUpperCase())}
							/>
						</Field>
						<Field className="w-28">
							<Label htmlFor="code-max">Most uses</Label>
							<Input
								id="code-max"
								type="number"
								min="1"
								step="1"
								placeholder="No limit"
								value={max}
								onChange={(event) => setMax(event.target.value)}
							/>
						</Field>
						<Button type="submit" variant="outline" disabled={create.isPending}>
							{create.isPending ? "Adding…" : "Add code"}
						</Button>
					</form>
					{create.error && (
						<Alert variant="danger" role="alert">
							<span>{create.error.message}</span>
						</Alert>
					)}
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onClose}>
						Close
					</Button>
				</DialogFooter>
				<ConfirmModal
					isOpen={!!turningOff}
					onClose={() => setTurningOff(null)}
					onConfirm={async () => {
						if (!turningOff) return;
						await deactivate.mutateAsync({ promoId: promo.promotionId, codeId: turningOff.codeId }).then(
							() => showToast("Code turned off", "success"),
							(error: Error) => showToast(error.message, "error"),
						);
					}}
					title={`Turn off ${turningOff?.code}?`}
					message="It stops working at checkout. You cannot turn it back on here."
					confirmText="Turn off"
					variant="warning"
				/>
			</DialogPopup>
		</Dialog>
	);
}
