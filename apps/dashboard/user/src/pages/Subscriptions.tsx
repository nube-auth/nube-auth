import {
	Alert,
	AlertDialog,
	AlertDialogBody,
	AlertDialogClose,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogPopup,
	AlertDialogTitle,
	Button,
	Chip,
	IconType,
} from "@nube-auth/components";
import { useState } from "react";
import { changeSubscription, type Subscription, useSubscriptions } from "../api";
import { ListCard, ListRow, PageTitle } from "../components/Section";
import { formatDate, formatMoney } from "../lib/format";

type Variant = "success" | "warning" | "danger" | "default";

/** What the subscription's state means for the person who pays it. */
function describe(sub: Subscription): { label: string; variant: Variant; detail: string } {
	const until = sub.periodEnd ? formatDate(sub.periodEnd) : null;
	if (sub.endedAt || sub.status === "ended") {
		return {
			label: "Ended",
			variant: "default",
			detail: sub.endedAt ? `Ended on ${formatDate(sub.endedAt)}` : "Ended",
		};
	}
	if (sub.status === "canceled") {
		return { label: "Canceled", variant: "warning", detail: until ? `You can use it until ${until}` : "Canceled" };
	}
	if (sub.status === "past_due" || sub.status === "unpaid") {
		return { label: "Payment failed", variant: "danger", detail: "The last payment did not go through" };
	}
	if (sub.status === "trialing") {
		return {
			label: "Trial",
			variant: "warning",
			detail: until ? `The first payment is on ${until}` : "Free trial",
		};
	}
	return { label: "Active", variant: "success", detail: until ? `The next payment is on ${until}` : "Active" };
}

export function SubscriptionsPage() {
	const { data, failed, isLoading, reload } = useSubscriptions();
	const [canceling, setCanceling] = useState<Subscription | null>(null);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
	const list = data?.subscriptions;

	const change = async (sub: Subscription, action: "cancel" | "resume") => {
		setBusy(true);
		setMessage(null);
		try {
			await changeSubscription(sub.id, action);
			setMessage({
				ok: true,
				text:
					action === "cancel"
						? `${sub.app} ${sub.plan} is canceled.`
						: `${sub.app} ${sub.plan} goes on as before.`,
			});
			await reload();
		} catch {
			setMessage({ ok: false, text: "Nothing was changed. Please try again in a moment." });
		}
		setBusy(false);
		setCanceling(null);
	};

	return (
		<div className="flex flex-col gap-6">
			<PageTitle title="Subscriptions">What you pay for, in every app that uses Nube Auth.</PageTitle>
			{message && (
				<Alert variant={message.ok ? "success" : "danger"} role={message.ok ? "status" : "alert"}>
					{message.text}
				</Alert>
			)}
			<ListCard
				title="Your subscriptions"
				state={isLoading ? "loading" : failed ? "failed" : list?.length ? "full" : "empty"}
				onRetry={reload}
				empty={{
					icon: IconType.CreditCard,
					title: "No subscriptions",
					description: "A subscription you buy in an app appears here.",
				}}
			>
				{list?.map((sub) => {
					const state = describe(sub);
					return (
						<ListRow
							key={sub.id}
							icon={IconType.CreditCard}
							title={
								<>
									{sub.app} {sub.plan}
									<Chip variant={state.variant} size="sm">
										{state.label}
									</Chip>
								</>
							}
							detail={`${formatMoney(sub.amountCents, sub.currency)} a ${sub.interval}. ${state.detail}`}
						>
							{sub.canCancel && (
								<Button
									variant="outline"
									size="sm"
									disabled={busy}
									aria-label={`Cancel ${sub.app} ${sub.plan}`}
									onClick={() => setCanceling(sub)}
								>
									Cancel
								</Button>
							)}
							{sub.canResume && (
								<Button
									variant="outline"
									size="sm"
									disabled={busy}
									aria-label={`Resume ${sub.app} ${sub.plan}`}
									onClick={() => change(sub, "resume")}
								>
									Resume
								</Button>
							)}
						</ListRow>
					);
				})}
			</ListCard>

			<AlertDialog open={canceling !== null} onOpenChange={(open) => !open && !busy && setCanceling(null)}>
				{canceling && (
					<AlertDialogPopup>
						<AlertDialogHeader>
							<AlertDialogTitle>
								Cancel {canceling.app} {canceling.plan}?
							</AlertDialogTitle>
						</AlertDialogHeader>
						<AlertDialogBody>
							<AlertDialogDescription>
								{canceling.status === "trialing"
									? "Your trial ends now, and you lose what this plan gives you."
									: `You will not be charged again. You can use it until ${canceling.periodEnd ? formatDate(canceling.periodEnd) : "the end of the paid time"}.`}
							</AlertDialogDescription>
						</AlertDialogBody>
						<AlertDialogFooter>
							<AlertDialogClose disabled={busy}>Keep it</AlertDialogClose>
							<Button variant="danger" disabled={busy} onClick={() => change(canceling, "cancel")}>
								{busy ? "Canceling…" : "Cancel subscription"}
							</Button>
						</AlertDialogFooter>
					</AlertDialogPopup>
				)}
			</AlertDialog>
		</div>
	);
}
