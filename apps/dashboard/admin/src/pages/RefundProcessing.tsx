import {
	Button,
	DataTable,
	DataTableRow,
	EmptyState,
	Field,
	FieldLabel,
	formatDate,
	formatMoney,
	IconType,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
} from "@nube-auth/components";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { DateRange } from "../components/DateRange";
import { Pager, Person, StatusChip, TestChip } from "../components/List";
import { LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { REFUND_REASONS } from "../components/RefundDialog";
import { Select } from "../components/Select";
import { useBillingRefunds } from "../hooks/api";
import { providerLabel, providerOptions } from "../lib/providers";

const LIMIT = 50;
const NO_FILTERS = { status: "", provider: "", start_date: "", end_date: "" };

export function RefundProcessingPage() {
	const navigate = useNavigate();
	const [filters, setFilters] = useState(NO_FILTERS);
	const filtered = Object.values(filters).some(Boolean);

	return (
		<>
			<PageHeader
				title="Refunds"
				actions={<Button onClick={() => navigate("/billing?tab=purchases")}>Refund a purchase</Button>}
			>
				Money you sent back to customers.
			</PageHeader>

			<div className="flex flex-wrap items-end gap-3">
				<Field className="w-full sm:w-44">
					<FieldLabel>Status</FieldLabel>
					<Select
						value={filters.status}
						onChange={(status) => setFilters({ ...filters, status })}
						options={[
							{ value: "", label: "Any status" },
							{ value: "success", label: "Done" },
							{ value: "pending", label: "Pending" },
							{ value: "failed", label: "Failed" },
						]}
						className="w-full"
					/>
				</Field>
				<Field className="w-full sm:w-44">
					<FieldLabel>Provider</FieldLabel>
					<Select
						value={filters.provider}
						onChange={(provider) => setFilters({ ...filters, provider })}
						options={[{ value: "", label: "Any provider" }, ...providerOptions]}
						className="w-full"
					/>
				</Field>
				<DateRange
					from={filters.start_date}
					to={filters.end_date}
					onChange={({ from, to }) => setFilters({ ...filters, start_date: from, end_date: to })}
				/>
				{filtered && (
					<Button variant="outline" onClick={() => setFilters(NO_FILTERS)}>
						Clear filters
					</Button>
				)}
			</div>

			{/* A new key starts the list at its first page again. */}
			<Refunds key={JSON.stringify(filters)} filters={filters} filtered={filtered} />
		</>
	);
}

function Refunds({ filters, filtered }: { filters: typeof NO_FILTERS; filtered: boolean }) {
	const [offset, setOffset] = useState(0);
	const { data, isPending, refetch } = useBillingRefunds({ ...filters, limit: LIMIT, offset });
	if (isPending) return <PageLoader />;
	if (!data) return <LoadFailed onRetry={refetch}>The refunds did not load.</LoadFailed>;

	return (
		<div className="space-y-3">
			<DataTable
				isEmpty={data.refunds.length === 0}
				emptyState={
					<EmptyState
						icon={IconType.Refresh}
						title="No refunds"
						description={filtered ? "No refund matches these filters." : "Refunds you make show up here."}
					/>
				}
			>
				<TableHeader>
					<tr>
						<TableHead>Customer</TableHead>
						<TableHead className="max-md:hidden">App</TableHead>
						<TableHead>Amount</TableHead>
						<TableHead className="max-lg:hidden">Provider</TableHead>
						<TableHead className="max-lg:hidden">Reason</TableHead>
						<TableHead className="max-sm:hidden">Date</TableHead>
						<TableHead className="max-sm:hidden">Status</TableHead>
					</tr>
				</TableHeader>
				<TableBody>
					{data.refunds.map((refund) => (
						<DataTableRow key={refund.id}>
							<TableCell className="w-full max-w-0">
								<Person name={refund.purchase?.user?.name} email={refund.purchase?.user?.email} />
							</TableCell>
							<TableCell className="whitespace-nowrap max-md:hidden">
								{refund.purchase?.app?.name ?? "—"}
							</TableCell>
							<TableCell className="whitespace-nowrap font-medium tabular-nums">
								{formatMoney(Math.round(refund.amount * 100), refund.currency)}
								<div className="mt-1 flex flex-col items-start gap-1 sm:hidden">
									<StatusChip status={refund.status} />
									{refund.purchase?.test && <TestChip />}
								</div>
							</TableCell>
							<TableCell className="max-lg:hidden">{providerLabel(refund.provider)}</TableCell>
							<TableCell className="min-w-44 text-muted max-lg:hidden">
								{REFUND_REASONS.find(({ value }) => value === refund.reason)?.label ??
									(refund.reason || "—")}
							</TableCell>
							<TableCell className="whitespace-nowrap text-muted max-sm:hidden">
								{formatDate(refund.created_at)}
							</TableCell>
							<TableCell className="max-sm:hidden">
								<div className="flex flex-wrap gap-1">
									<StatusChip status={refund.status} />
									{refund.purchase?.test && <TestChip />}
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

export default RefundProcessingPage;
