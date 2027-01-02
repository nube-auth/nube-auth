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
	formatDate,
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
import { useParams, useSearchParams } from "react-router-dom";
import { Pager, Person, SearchField, StatusChip } from "../components/List";
import { LoadFailed, PageHeader, StatCard } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { RowMenu } from "../components/RowMenu";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { useV2SubscriptionAction, useV2Subscriptions, type V2Subscription } from "../hooks/api";
import { providerLabel } from "../lib/providers";

const PAGE = 50;
const RUNNING = ["active", "trialing", "past_due", "paused"];

/** Canceled, but paid until the end of the period. */
const isEnding = (sub: V2Subscription) =>
	sub.cancelAtPeriodEnd && !!sub.billingPeriodEnd && new Date(sub.billingPeriodEnd).getTime() > Date.now();

export function AppSubscriptionsPage() {
	const { appId = "" } = useParams<{ appId: string }>();
	const { data, isPending, refetch } = useV2Subscriptions(appId);
	const [params, setParams] = useSearchParams();
	const status = params.get("status") ?? "";
	const [search, setSearch] = useState("");
	const [offset, setOffset] = useState(0);
	const [acting, setActing] = useState<{ sub: V2Subscription; action: "cancel" | "resume" } | null>(null);

	const all = data?.subscriptions ?? [];
	const count = (name: string) => all.filter((sub) => sub.status === name).length;
	const text = search.trim().toLowerCase();
	const found = all.filter(
		(sub) =>
			`${sub.userName ?? ""} ${sub.userEmail ?? ""}`.toLowerCase().includes(text) &&
			(!status || (status === "ending" ? isEnding(sub) : sub.status === status)),
	);

	return (
		<>
			<PageHeader title="Subscriptions">Plans that people pay for every month or year.</PageHeader>

			{isPending ? (
				<PageLoader />
			) : !data ? (
				<LoadFailed onRetry={refetch}>The subscriptions did not load.</LoadFailed>
			) : all.length === 0 ? (
				<DataTable
					isEmpty
					emptyState={
						<EmptyState
							icon={IconType.Repeat}
							title="No subscriptions yet"
							description="They show up here when someone buys a plan with a monthly or yearly price."
						/>
					}
				/>
			) : (
				<>
					<dl className="grid grid-cols-2 gap-4 xl:grid-cols-4">
						<StatCard label="Active" value={count("active")} />
						<StatCard label="On trial" value={count("trialing")} />
						<StatCard label="Past due" value={count("past_due")} detail="The last payment failed" />
						<StatCard
							label="Ending"
							value={all.filter(isEnding).length}
							detail="Canceled, still paid for"
						/>
					</dl>
					<div className="flex flex-wrap gap-2">
						<SearchField
							value={search}
							onChange={(value) => {
								setSearch(value);
								setOffset(0);
							}}
							label="Name or email"
						/>
						<Select
							label="Status"
							value={status}
							onChange={(value) => {
								setParams(value ? { status: value } : {}, { replace: true });
								setOffset(0);
							}}
							className="w-44"
							options={[
								{ value: "", label: "Any status" },
								{ value: "active", label: "Active" },
								{ value: "trialing", label: "On trial" },
								{ value: "past_due", label: "Past due" },
								{ value: "unpaid", label: "Unpaid" },
								{ value: "ending", label: "Ending" },
								{ value: "canceled", label: "Canceled" },
								{ value: "ended", label: "Ended" },
							]}
						/>
					</div>
					<DataTable
						isEmpty={found.length === 0}
						emptyState={<p className="py-8 text-center text-muted">No subscription matches.</p>}
					>
						<TableHeader>
							<tr>
								<TableHead>Customer</TableHead>
								<TableHead className="max-sm:hidden">Plan</TableHead>
								<TableHead className="max-md:hidden">Price</TableHead>
								<TableHead>Status</TableHead>
								<TableHead className="max-lg:hidden">Next</TableHead>
								<TableHead>
									<span className="sr-only">Actions</span>
								</TableHead>
							</tr>
						</TableHeader>
						<TableBody>
							{found.slice(offset, offset + PAGE).map((sub) => {
								const ending = isEnding(sub);
								const canEnd = RUNNING.includes(sub.status) || ending;
								const who = sub.userName || sub.userEmail || "this customer";
								return (
									<DataTableRow key={sub.subscriptionId}>
										<TableCell className="w-full max-w-0">
											<Person name={sub.userName} email={sub.userEmail} />
										</TableCell>
										<TableCell className="whitespace-nowrap max-sm:hidden">
											{sub.plan?.name ?? "Unknown plan"}
										</TableCell>
										<TableCell className="whitespace-nowrap tabular-nums max-md:hidden">
											{sub.amountCents !== null && sub.currency
												? formatPrice(sub.amountCents, sub.currency, sub.billingInterval)
												: "–"}
										</TableCell>
										<TableCell>
											<StatusChip
												status={ending ? "paused" : sub.status}
												label={ending ? "Ending" : undefined}
											/>
										</TableCell>
										<TableCell className="whitespace-nowrap text-muted max-lg:hidden">
											{!sub.billingPeriodEnd || !canEnd
												? "–"
												: `${ending ? "Ends" : sub.status === "trialing" ? "Trial ends" : "Renews"} ${formatDate(sub.billingPeriodEnd)}`}
										</TableCell>
										<TableCell className="text-right">
											{canEnd && (
												<RowMenu label={`Actions for ${who}`}>
													{ending && (
														<MenuItem onClick={() => setActing({ sub, action: "resume" })}>
															<Icon icon={IconType.Repeat} />
															Keep it running
														</MenuItem>
													)}
													<MenuItem onClick={() => setActing({ sub, action: "cancel" })}>
														<Icon icon={IconType.Cancel} />
														End now
													</MenuItem>
												</RowMenu>
											)}
										</TableCell>
									</DataTableRow>
								);
							})}
						</TableBody>
					</DataTable>
					<Pager offset={offset} limit={PAGE} total={found.length} onChange={setOffset} />
				</>
			)}

			{acting && <ActionDialog appId={appId} {...acting} onClose={() => setActing(null)} />}
		</>
	);
}

function ActionDialog({
	appId,
	sub,
	action,
	onClose,
}: {
	appId: string;
	sub: V2Subscription;
	action: "cancel" | "resume";
	onClose: () => void;
}) {
	const { showToast } = useToast();
	const { mutate, isPending, error } = useV2SubscriptionAction(appId);
	const [note, setNote] = useState("");
	const who = sub.userName || sub.userEmail || "this customer";
	const ends = action === "cancel";

	const submit = (event: FormEvent) => {
		event.preventDefault();
		mutate(
			{ subId: sub.subscriptionId, action, note: note.trim() || undefined },
			{
				onSuccess: () => {
					showToast(ends ? "Subscription ended" : "Subscription keeps running", "success");
					onClose();
				},
			},
		);
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup>
				<DialogHeader>
					<DialogTitle>{ends ? "End this subscription now?" : "Keep this subscription running?"}</DialogTitle>
				</DialogHeader>
				<form onSubmit={submit}>
					<DialogBody className="space-y-5">
						<p>
							{ends
								? `${who} loses the paid plan at once, and ${providerLabel(sub.provider)} stops charging them. Nothing is refunded.`
								: `${who} canceled, but the paid time is not over. It will renew${sub.billingPeriodEnd ? ` on ${formatDate(sub.billingPeriodEnd)}` : ""} and ${providerLabel(sub.provider)} charges them again.`}
						</p>
						<Field>
							<Label htmlFor="subscription-note">
								Reason <span className="text-muted">(optional)</span>
							</Label>
							<Input
								id="subscription-note"
								value={note}
								onChange={(event) => setNote(event.target.value)}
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
							Go back
						</Button>
						<Button type="submit" variant={ends ? "danger" : "primary"} disabled={isPending}>
							{isPending ? "Saving…" : ends ? "End now" : "Keep it running"}
						</Button>
					</DialogFooter>
				</form>
			</DialogPopup>
		</Dialog>
	);
}
