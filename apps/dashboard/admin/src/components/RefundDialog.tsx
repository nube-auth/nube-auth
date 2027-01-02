import {
	Alert,
	Button,
	Dialog,
	DialogBody,
	DialogFooter,
	DialogHeader,
	DialogPopup,
	DialogTitle,
	Field,
	FieldDescription,
	FieldLabel,
	formatMoney,
	Input,
	Label,
} from "@nube-auth/components";
import { type FormEvent, useState } from "react";
import { useBillingPurchaseDetail, useCreateRefund } from "../hooks/api";
import { providerLabel } from "../lib/providers";
import { TestChip } from "./List";
import { LoadFailed } from "./Page";
import { PageLoader } from "./PageLoader";
import { Select } from "./Select";
import { useToast } from "./Toast";

export const REFUND_REASONS = [
	{ value: "customer_request", label: "Customer request" },
	{ value: "product_defect", label: "Product defect" },
	{ value: "duplicate_purchase", label: "Duplicate purchase" },
	{ value: "service_issue", label: "Service issue" },
	{ value: "user_error", label: "User error" },
	{ value: "other", label: "Other" },
];

type Purchase = NonNullable<ReturnType<typeof useBillingPurchaseDetail>["data"]>["data"];

export function RefundDialog({ purchaseId, onClose }: { purchaseId: string; onClose: () => void }) {
	const { data, isPending, refetch } = useBillingPurchaseDetail(purchaseId);
	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className="flex max-h-[calc(100dvh-2rem)] w-lg flex-col">
				<DialogHeader>
					<DialogTitle>Refund a purchase</DialogTitle>
				</DialogHeader>
				{data ? (
					<RefundForm purchase={data.data} onClose={onClose} />
				) : (
					<>
						<DialogBody>
							{isPending ? (
								<PageLoader />
							) : (
								<LoadFailed onRetry={refetch}>The purchase did not load.</LoadFailed>
							)}
						</DialogBody>
						<DialogFooter>
							<Button type="button" variant="outline" onClick={onClose}>
								Cancel
							</Button>
						</DialogFooter>
					</>
				)}
			</DialogPopup>
		</Dialog>
	);
}

function RefundForm({ purchase, onClose }: { purchase: Purchase; onClose: () => void }) {
	const left = purchase.refundable_cents;
	const currency = purchase.currency ?? "usd";
	const [amount, setAmount] = useState((left / 100).toFixed(2));
	const [reason, setReason] = useState("");
	const { mutate, isPending, error } = useCreateRefund();
	const { showToast } = useToast();

	const submit = (event: FormEvent) => {
		event.preventDefault();
		const cents = Math.round(Number(amount) * 100);
		if (!reason || !(cents > 0 && cents <= left)) return;
		mutate(
			{ purchase_id: purchase.id, amount: cents, reason },
			{
				onSuccess: () => {
					showToast(
						`Refund of ${formatMoney(cents, currency)} sent to ${providerLabel(purchase.provider)}`,
						"success",
					);
					onClose();
				},
			},
		);
	};

	const facts = [
		["Customer", purchase.user?.name || purchase.user?.email || "No name"],
		["Email", purchase.user?.name ? purchase.user.email : null],
		["App", purchase.app?.name],
		["Paid", purchase.amount === null ? "Nothing" : formatMoney(Math.round(purchase.amount * 100), currency)],
		["Paid through", providerLabel(purchase.provider)],
		["Can still be refunded", formatMoney(left, currency)],
	];

	return (
		<form onSubmit={submit} className="flex min-h-0 flex-col">
			<DialogBody className="min-h-0 space-y-5 overflow-y-auto">
				<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
					{facts.map(
						([label, value]) =>
							value && (
								<div key={label} className="contents">
									<dt className="text-muted">{label}</dt>
									<dd className="min-w-0 break-words text-right font-medium">{value}</dd>
								</div>
							),
					)}
				</dl>
				{purchase.test && (
					<p className="flex items-center gap-2 text-sm text-muted">
						<TestChip /> This was a test payment. No real money moves.
					</p>
				)}
				{left > 0 ? (
					<>
						<Field>
							<Label htmlFor="refund-amount">Amount ({currency.toUpperCase()})</Label>
							<Input
								id="refund-amount"
								type="number"
								inputMode="decimal"
								required
								min="0.01"
								max={(left / 100).toFixed(2)}
								step="0.01"
								value={amount}
								onChange={(event) => setAmount(event.target.value)}
							/>
							<FieldDescription>
								A full refund ends the license once the payment provider confirms it. A partial refund
								leaves the license as it is.
							</FieldDescription>
						</Field>
						<Field>
							<FieldLabel>Reason</FieldLabel>
							<Select
								value={reason}
								onChange={setReason}
								options={REFUND_REASONS}
								placeholder="Choose a reason"
								className="w-full"
							/>
						</Field>
					</>
				) : (
					<p>There is nothing left to refund on this purchase.</p>
				)}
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
				{left > 0 && (
					<Button type="submit" disabled={isPending || !reason}>
						{isPending ? "Refunding…" : "Refund"}
					</Button>
				)}
			</DialogFooter>
		</form>
	);
}
