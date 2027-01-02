import {
	Alert,
	Button,
	Card,
	DataTable,
	DataTableRow,
	EmptyState,
	formatDate,
	formatMoney,
	Icon,
	IconType,
	MenuItem,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	Tabs,
	TabsItem,
	TabsList,
	TabsPanel,
} from "@nube-auth/components";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DateRange, type Dates } from "../components/DateRange";
import { Pager, Person, SearchField, StatusChip, TestChip } from "../components/List";
import { LoadFailed, PageHeader, Panel, StatCard } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { RefundDialog } from "../components/RefundDialog";
import { RowMenu } from "../components/RowMenu";
import {
	type Amounts,
	type BillingTransaction,
	useBillingPurchases,
	useBillingStats,
	useBillingTransactions,
} from "../hooks/api";
import { providerLabel } from "../lib/providers";
import { revenueAmounts } from "../lib/revenue";

export const TRANSACTION_TYPES: Record<BillingTransaction["type"], string> = {
	purchase: "Purchase",
	renewal: "Renewal",
	refund: "Refund",
	chargeback: "Chargeback",
	manual_adjustment: "Manual adjustment",
};

const LIMIT = 20;

interface ListFilters {
	customer: string;
	start_date: string;
	end_date: string;
}

export function BillingDashboardPage() {
	const [params, setParams] = useSearchParams();
	const tab = params.get("tab") === "transactions" ? "transactions" : "purchases";
	const [dates, setDates] = useState<Dates>({ from: "", to: "" });
	const [search, setSearch] = useState("");
	const [customer, setCustomer] = useState("");
	useEffect(() => {
		const timer = setTimeout(() => setCustomer(search.trim()), 300);
		return () => clearTimeout(timer);
	}, [search]);

	const filters = { customer, start_date: dates.from, end_date: dates.to };
	// A new key starts the list at its first page again.
	const key = JSON.stringify(filters);

	return (
		<>
			<PageHeader title="Billing">What customers paid, and their subscriptions.</PageHeader>

			<div className="flex flex-wrap items-end gap-3">
				<DateRange {...dates} onChange={setDates} />
				{(dates.from || dates.to) && (
					<Button variant="outline" onClick={() => setDates({ from: "", to: "" })}>
						Any time
					</Button>
				)}
			</div>

			<Totals dates={dates} />

			<Tabs value={tab} onValueChange={(value) => setParams({ tab: String(value) }, { replace: true })}>
				<div className="mb-3 flex flex-wrap items-center justify-between gap-3">
					<TabsList>
						<TabsItem value="purchases">Purchases</TabsItem>
						<TabsItem value="transactions">Transactions</TabsItem>
					</TabsList>
					<SearchField value={search} onChange={setSearch} label="Customer name or email" />
				</div>
				<TabsPanel value="purchases">
					<Purchases key={key} filters={filters} />
				</TabsPanel>
				<TabsPanel value="transactions">
					<Transactions key={key} filters={filters} />
				</TabsPanel>
			</Tabs>
		</>
	);
}

const anyMoney = (amounts: Amounts) => Object.values(amounts).some((amount) => amount !== 0);

function Totals({ dates }: { dates: Dates }) {
	const { data, isPending, refetch } = useBillingStats({ start_date: dates.from, end_date: dates.to });
	if (isPending) return <PageLoader />;
	if (!data) return <LoadFailed onRetry={refetch}>The totals did not load.</LoadFailed>;

	const { live, test, subscriptions, webhooks } = data.data;
	const [paid, ...morePaid] = revenueAmounts(live.paid);
	const [refunded, ...moreRefunded] = revenueAmounts(live.refunded);
	const running = subscriptions.reduce((sum, row) => sum + row.count, 0);
	const pastDue = subscriptions.reduce((sum, row) => sum + (row.status === "past_due" ? row.count : 0), 0);
	const hasTest = test.payments > 0 || anyMoney(test.refunded);
	const also = (amounts: string[]) => (amounts.length ? `and ${amounts.join(", ")}` : undefined);

	return (
		<>
			{hasTest && (
				<Alert variant="info">
					<p>
						{live.payments === 0 && "No live payments here yet. "}
						Test mode, not real money: {revenueAmounts(test.paid).join(" and ")} paid in {test.payments}{" "}
						{test.payments === 1 ? "payment" : "payments"}
						{anyMoney(test.refunded) && `, ${revenueAmounts(test.refunded).join(" and ")} refunded`}. The
						totals below count live money only.
					</p>
				</Alert>
			)}

			{webhooks.failed > 0 && (
				<Card className="px-5 py-3">
					<Link to="/webhooks?status=failed" className="font-medium underline underline-offset-4">
						{webhooks.failed} provider {webhooks.failed === 1 ? "event" : "events"} failed
					</Link>
				</Card>
			)}

			<dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
				<StatCard label="Paid" value={paid} detail={also(morePaid)} />
				<StatCard label="Refunded" value={refunded} detail={also(moreRefunded)} />
				<StatCard label="Payments" value={live.payments} />
				<StatCard
					label="Running subscriptions"
					value={running}
					detail={pastDue > 0 ? `${pastDue} past due` : "Now, whatever the dates"}
				/>
			</dl>

			{live.payments > 0 && (
				<div className="grid gap-3 md:grid-cols-2">
					<Breakdown title="Paid by provider" rows={live.byProvider} name={providerLabel} />
					<Breakdown
						title="Paid by type"
						rows={live.byType}
						name={(type) => TRANSACTION_TYPES[type as BillingTransaction["type"]] ?? type}
					/>
				</div>
			)}
		</>
	);
}

function Breakdown({
	title,
	rows,
	name,
}: {
	title: string;
	rows: Record<string, Amounts>;
	name: (key: string) => string;
}) {
	return (
		<Panel title={title}>
			<dl className="mt-1 space-y-1">
				{Object.entries(rows).map(([key, amounts]) => (
					<div key={key} className="flex justify-between gap-4">
						<dt className="text-muted">{name(key)}</dt>
						<dd className="text-right font-medium tabular-nums">
							{revenueAmounts(amounts).map((amount) => (
								<div key={amount}>{amount}</div>
							))}
						</dd>
					</div>
				))}
			</dl>
		</Panel>
	);
}

const money = (amount: number | null, currency: string | null) =>
	amount === null || !currency ? "—" : formatMoney(Math.round(amount * 100), currency);

const emptyState = (what: string, filters: ListFilters) => (
	<EmptyState
		icon={IconType.CreditCard}
		title={`No ${what}`}
		description={
			filters.customer || filters.start_date || filters.end_date
				? "Nothing matches the customer and dates you chose."
				: `${what[0]?.toUpperCase()}${what.slice(1)} show up here once someone pays.`
		}
	/>
);

function Purchases({ filters }: { filters: ListFilters }) {
	const [offset, setOffset] = useState(0);
	const [refunding, setRefunding] = useState<string | null>(null);
	const { data, isPending, refetch } = useBillingPurchases({ ...filters, limit: LIMIT, offset });
	if (isPending) return <PageLoader />;
	if (!data) return <LoadFailed onRetry={refetch}>The purchases did not load.</LoadFailed>;

	return (
		<div className="space-y-3">
			<DataTable isEmpty={data.data.length === 0} emptyState={emptyState("purchases", filters)}>
				<TableHeader>
					<tr>
						<TableHead>Customer</TableHead>
						<TableHead className="max-md:hidden">App</TableHead>
						<TableHead>Amount</TableHead>
						<TableHead className="max-lg:hidden">Provider</TableHead>
						<TableHead className="max-sm:hidden">Date</TableHead>
						<TableHead className="max-sm:hidden">Status</TableHead>
						<TableHead>
							<span className="sr-only">Actions</span>
						</TableHead>
					</tr>
				</TableHeader>
				<TableBody>
					{data.data.map((purchase) => {
						const who = purchase.user?.name || purchase.user?.email || "No name";
						return (
							<DataTableRow key={purchase.id}>
								<TableCell className="w-full max-w-0">
									<Person name={purchase.user?.name} email={purchase.user?.email} />
								</TableCell>
								<TableCell className="whitespace-nowrap max-md:hidden">
									{purchase.app?.name ?? "—"}
								</TableCell>
								<TableCell className="whitespace-nowrap font-medium tabular-nums">
									{money(purchase.amount, purchase.currency)}
									<div className="mt-1 flex flex-col items-start gap-1 sm:hidden">
										<StatusChip status={purchase.status} />
										{purchase.test && <TestChip />}
									</div>
								</TableCell>
								<TableCell className="max-lg:hidden">{providerLabel(purchase.provider)}</TableCell>
								<TableCell className="whitespace-nowrap text-muted max-sm:hidden">
									{formatDate(purchase.created_at)}
								</TableCell>
								<TableCell className="max-sm:hidden">
									<div className="flex flex-wrap gap-1">
										<StatusChip status={purchase.status} />
										{purchase.test && <TestChip />}
									</div>
								</TableCell>
								<TableCell className="text-right">
									{purchase.can_refund && !!purchase.amount && (
										<RowMenu label={`Actions for ${who}`}>
											<MenuItem onClick={() => setRefunding(purchase.id)}>
												<Icon icon={IconType.Refresh} />
												Refund
											</MenuItem>
										</RowMenu>
									)}
								</TableCell>
							</DataTableRow>
						);
					})}
				</TableBody>
			</DataTable>
			<Pager offset={offset} limit={LIMIT} total={data.pagination.total} onChange={setOffset} />
			{refunding && <RefundDialog purchaseId={refunding} onClose={() => setRefunding(null)} />}
		</div>
	);
}

function Transactions({ filters }: { filters: ListFilters }) {
	const [offset, setOffset] = useState(0);
	const { data, isPending, refetch } = useBillingTransactions({ ...filters, limit: LIMIT, offset });
	if (isPending) return <PageLoader />;
	if (!data) return <LoadFailed onRetry={refetch}>The transactions did not load.</LoadFailed>;

	return (
		<div className="space-y-3">
			<DataTable isEmpty={data.data.length === 0} emptyState={emptyState("transactions", filters)}>
				<TableHeader>
					<tr>
						<TableHead>Customer</TableHead>
						<TableHead className="max-md:hidden">App</TableHead>
						<TableHead className="max-lg:hidden">Type</TableHead>
						<TableHead>Amount</TableHead>
						<TableHead className="max-lg:hidden">Provider</TableHead>
						<TableHead className="max-sm:hidden">Date</TableHead>
						<TableHead className="max-sm:hidden">Status</TableHead>
					</tr>
				</TableHeader>
				<TableBody>
					{data.data.map((txn) => (
						<DataTableRow key={txn.id}>
							<TableCell className="w-full max-w-0">
								<Person name={txn.purchase?.user?.name} email={txn.purchase?.user?.email} />
							</TableCell>
							<TableCell className="whitespace-nowrap max-md:hidden">
								{txn.purchase?.app?.name ?? "—"}
							</TableCell>
							<TableCell className="whitespace-nowrap max-lg:hidden">
								{TRANSACTION_TYPES[txn.type]}
							</TableCell>
							<TableCell className="whitespace-nowrap font-medium tabular-nums">
								{(txn.type === "refund" || txn.type === "chargeback") && "−"}
								{money(txn.amount, txn.currency)}
								<div className="mt-1 flex flex-col items-start gap-1 sm:hidden">
									<StatusChip status={txn.status} />
									{txn.purchase?.test && <TestChip />}
								</div>
							</TableCell>
							<TableCell className="max-lg:hidden">{providerLabel(txn.provider)}</TableCell>
							<TableCell className="whitespace-nowrap text-muted max-sm:hidden">
								{formatDate(txn.created_at)}
							</TableCell>
							<TableCell className="max-sm:hidden">
								<div className="flex flex-wrap gap-1">
									<StatusChip status={txn.status} />
									{txn.purchase?.test && <TestChip />}
								</div>
							</TableCell>
						</DataTableRow>
					))}
				</TableBody>
			</DataTable>
			<Pager offset={offset} limit={LIMIT} total={data.pagination.total} onChange={setOffset} />
		</div>
	);
}
