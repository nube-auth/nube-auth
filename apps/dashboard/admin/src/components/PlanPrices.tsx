import {
	Alert,
	Button,
	Card,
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
	Field,
	FieldLabel,
	formatPrice,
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
import { useCreateV2Price, useSyncPrice, useUpdateV2Price, useV2Prices, type V2Plan, type V2Price } from "../hooks/api";
import { providerLabel } from "../lib/providers";
import { ConfirmModal } from "./ConfirmModal";
import { MetadataEditor, metadataFromRows, rowsFromMetadata } from "./MetadataEditor";
import { LoadFailed } from "./Page";
import { PageLoader } from "./PageLoader";
import { RowMenu } from "./RowMenu";
import { Select } from "./Select";
import { useToast } from "./Toast";

const CURRENCIES = {
	usd: "US dollar",
	eur: "Euro",
	gbp: "British pound",
	cad: "Canadian dollar",
	aud: "Australian dollar",
	inr: "Indian rupee",
};

const priceText = (price: Pick<V2Price, "amountCents" | "currency" | "interval">) =>
	formatPrice(price.amountCents, price.currency.toUpperCase(), price.interval);

export function PlanPrices({
	appId,
	plan,
	adding,
	onAddingChange,
}: {
	appId: string;
	plan: V2Plan;
	adding: boolean;
	onAddingChange: (adding: boolean) => void;
}) {
	const { showToast } = useToast();
	const query = useV2Prices(appId, plan.planId);
	const sync = useSyncPrice(appId, plan.planId);
	const update = useUpdateV2Price(appId, plan.planId);
	const [editing, setEditing] = useState<V2Price | null>(null);
	const [toggling, setToggling] = useState<V2Price | null>(null);
	const [showArchived, setShowArchived] = useState(false);

	const failed = (error: unknown) => showToast(error instanceof Error ? error.message : "That did not work", "error");
	const prices = query.data?.prices;
	const archived = (prices ?? []).filter((price) => !price.isActive);
	const shown = [...(prices ?? []).filter((price) => price.isActive), ...(showArchived ? archived : [])];

	return (
		<>
			{query.isPending ? (
				<PageLoader />
			) : !prices ? (
				<LoadFailed onRetry={query.refetch}>The prices of {plan.name} did not load.</LoadFailed>
			) : shown.length === 0 ? (
				<Card className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
					<p className="text-muted">
						{archived.length > 0 ? "All prices are archived" : "No prices yet"}, so people cannot buy this
						plan.
					</p>
					<Button variant="outline" size="sm" onClick={() => onAddingChange(true)}>
						Add a price
					</Button>
				</Card>
			) : (
				<DataTable>
					<TableHeader>
						<tr>
							<TableHead>Price</TableHead>
							<TableHead className="max-sm:hidden">Payment provider</TableHead>
							<TableHead>
								<span className="sr-only">Actions</span>
							</TableHead>
						</tr>
					</TableHeader>
					<TableBody>
						{shown.map((price) => (
							<DataTableRow key={price.priceId}>
								<TableCell className="w-full">
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-medium tabular-nums">{priceText(price)}</span>
										{!price.isActive && <Chip size="sm">Archived</Chip>}
									</div>
									<div className="flex flex-wrap gap-x-3 text-sm text-muted">
										{price.trialEnabled && price.trialDays && (
											<span>{price.trialDays}-day free trial</span>
										)}
										{price.durationDays && <span>Access for {price.durationDays} days</span>}
										{Object.entries(price.metadata ?? {}).map(([key, value]) => (
											<span key={key}>
												{key}: {String(value)}
											</span>
										))}
									</div>
									<code className="text-xs break-all text-muted">{price.priceId}</code>
								</TableCell>
								<TableCell className="whitespace-nowrap text-muted max-sm:hidden">
									{price.externalProvider ? providerLabel(price.externalProvider) : "Not sent yet"}
								</TableCell>
								<TableCell className="text-right">
									<RowMenu label={`Actions for ${priceText(price)}`}>
										<MenuItem onClick={() => setEditing(price)}>
											<Icon icon={IconType.Edit} />
											Edit
										</MenuItem>
										<MenuItem
											onClick={() =>
												sync.mutate(price.priceId, {
													onSuccess: () =>
														showToast(
															"Sending to your payment providers. This can take a moment.",
															"info",
														),
													onError: failed,
												})
											}
										>
											<Icon icon={IconType.Refresh} />
											Send to payment providers
										</MenuItem>
										<MenuItem
											onClick={() =>
												navigator.clipboard.writeText(price.priceId).then(
													() => showToast("Price ID copied", "success"),
													() => showToast("Could not copy", "error"),
												)
											}
										>
											<Icon icon={IconType.Copy} />
											Copy price ID
										</MenuItem>
										<MenuItem onClick={() => setToggling(price)}>
											<Icon icon={IconType.Flash} />
											{price.isActive ? "Archive" : "Restore"}
										</MenuItem>
									</RowMenu>
								</TableCell>
							</DataTableRow>
						))}
					</TableBody>
				</DataTable>
			)}
			{archived.length > 0 && (
				<Button
					variant="plain"
					size="sm"
					className="self-start text-muted"
					aria-expanded={showArchived}
					onClick={() => setShowArchived(!showArchived)}
				>
					{showArchived ? "Hide" : "Show"} {archived.length} archived{" "}
					{archived.length === 1 ? "price" : "prices"}
				</Button>
			)}

			{(adding || editing) && (
				<PriceDialog
					appId={appId}
					plan={plan}
					price={editing}
					onClose={() => {
						setEditing(null);
						onAddingChange(false);
					}}
				/>
			)}

			<ConfirmModal
				isOpen={!!toggling}
				onClose={() => setToggling(null)}
				onConfirm={async () => {
					if (!toggling) return;
					const isActive = !toggling.isActive;
					await update
						.mutateAsync({ priceId: toggling.priceId, data: { isActive } })
						.then(() => showToast(isActive ? "Price restored" : "Price archived", "success"), failed);
				}}
				title={`${toggling?.isActive ? "Archive" : "Restore"} ${toggling ? priceText(toggling) : ""}?`}
				message={
					toggling?.isActive
						? "It can no longer be bought. Licenses and payment records stay."
						: "People can buy it again."
				}
				confirmText={toggling?.isActive ? "Archive" : "Restore"}
				variant={toggling?.isActive ? "warning" : "info"}
			/>
		</>
	);
}

/** Amount, currency and billing are fixed once a price exists, as payment providers treat them. */
function PriceDialog({
	appId,
	plan,
	price,
	onClose,
}: {
	appId: string;
	plan: V2Plan;
	price: V2Price | null;
	onClose: () => void;
}) {
	const { showToast } = useToast();
	const create = useCreateV2Price(appId, plan.planId);
	const update = useUpdateV2Price(appId, plan.planId);
	const [billing, setBilling] = useState("month");
	const [amount, setAmount] = useState("");
	const [currency, setCurrency] = useState("usd");
	const [trialEnabled, setTrialEnabled] = useState(!!price?.trialEnabled);
	const [trialDays, setTrialDays] = useState(String(price?.trialDays ?? 7));
	const [isActive, setIsActive] = useState(price?.isActive ?? true);
	const [rows, setRows] = useState(() => rowsFromMetadata(price?.metadata));
	const [invalid, setInvalid] = useState("");

	const recurring = price ? price.billingType === "recurring" : billing !== "once";
	const isPending = create.isPending || update.isPending;
	const error = invalid || (create.error ?? update.error)?.message;
	const cents = Math.round(Number(amount) * 100);

	const submit = (event: FormEvent) => {
		event.preventDefault();
		const meta = metadataFromRows(rows);
		if ("error" in meta) return setInvalid(meta.error);
		setInvalid("");
		const trial = recurring
			? { trialEnabled, trialDays: trialEnabled ? Number(trialDays) : null }
			: { trialEnabled: false, trialDays: null };
		const onSuccess = () => {
			showToast("Price saved", "success");
			onClose();
		};
		if (price) {
			update.mutate(
				{
					priceId: price.priceId,
					data: { metadata: meta.metadata, isActive, ...(recurring ? trial : {}) },
				},
				{ onSuccess },
			);
		} else {
			create.mutate(
				{
					billingType: recurring ? "recurring" : "one_time",
					interval: recurring ? billing : null,
					amountCents: cents,
					currency,
					...trial,
					metadata: meta.metadata,
				},
				{ onSuccess },
			);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className="flex max-h-[calc(100dvh-2rem)] w-lg flex-col">
				<DialogHeader>
					<DialogTitle>{price ? `Edit ${priceText(price)}` : `Add a price to ${plan.name}`}</DialogTitle>
				</DialogHeader>
				<form onSubmit={submit} className="flex min-h-0 flex-col">
					<DialogBody className="min-h-0 space-y-5 overflow-y-auto">
						{price ? (
							<>
								<p className="text-sm text-muted">
									The amount, currency and billing period cannot change. To charge a different amount,
									add a new price and archive this one.
								</p>
								<Label className="flex cursor-pointer items-center gap-2">
									<Checkbox checked={isActive} onCheckedChange={(on) => setIsActive(on === true)} />
									Offered for sale
								</Label>
							</>
						) : (
							<>
								<Field>
									<FieldLabel>Billing</FieldLabel>
									<Select
										value={billing}
										onChange={setBilling}
										options={[
											{ value: "month", label: "Every month" },
											{ value: "year", label: "Every year" },
											{ value: "once", label: "Once" },
										]}
										className="w-full"
									/>
								</Field>
								<div className="grid gap-4 sm:grid-cols-2">
									<Field>
										<FieldLabel>Currency</FieldLabel>
										<Select
											value={currency}
											onChange={setCurrency}
											options={Object.entries(CURRENCIES).map(([code, name]) => ({
												value: code,
												label: `${code.toUpperCase()}, ${name}`,
											}))}
											className="w-full"
										/>
									</Field>
									<Field>
										<Label htmlFor="price-amount">Amount</Label>
										<Input
											id="price-amount"
											type="number"
											min="0"
											step="0.01"
											required
											aria-describedby="price-preview"
											value={amount}
											onChange={(event) => setAmount(event.target.value)}
										/>
									</Field>
								</div>
								<p id="price-preview" className="text-sm text-muted">
									{amount
										? formatPrice(cents, currency.toUpperCase(), recurring ? billing : null)
										: "The amount in the chosen currency."}
								</p>
							</>
						)}
						{recurring && (
							<div className="space-y-3">
								<Label className="flex cursor-pointer items-center gap-2">
									<Checkbox
										checked={trialEnabled}
										onCheckedChange={(on) => setTrialEnabled(on === true)}
									/>
									Free trial
								</Label>
								{trialEnabled && (
									<Field>
										<Label htmlFor="price-trial">Trial days</Label>
										<Input
											id="price-trial"
											type="number"
											min="1"
											step="1"
											required
											value={trialDays}
											onChange={(event) => setTrialDays(event.target.value)}
										/>
									</Field>
								)}
							</div>
						)}
						<fieldset className="space-y-2">
							<legend className="mb-2">Metadata</legend>
							<MetadataEditor
								rows={rows}
								onChange={setRows}
								hint="Sent with this price in webhooks and API responses, so your app can tell prices apart. Numbers and true/false are kept as such."
							/>
						</fieldset>
						{error && (
							<Alert variant="danger" role="alert">
								<span>{error}</span>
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
