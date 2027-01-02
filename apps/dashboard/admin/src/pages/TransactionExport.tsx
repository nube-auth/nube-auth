import {
	Alert,
	Button,
	Card,
	DataTable,
	DataTableRow,
	EmptyState,
	Field,
	FieldLabel,
	formatDate,
	formatMoney,
	Icon,
	IconType,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
} from "@nube-auth/components";
import { useState } from "react";
import { DateRange } from "../components/DateRange";
import { Person, StatusChip, TestChip } from "../components/List";
import { LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { type BillingTransaction, fetchAllTransactions, useBillingTransactions } from "../hooks/api";
import { providerLabel, providerOptions } from "../lib/providers";
import { TRANSACTION_TYPES } from "./BillingDashboard";

const NO_FILTERS = { type: "", status: "", provider: "", start_date: "", end_date: "" };

/** A spreadsheet runs a cell that starts like a formula, and customers choose their own names. */
function csvCell(value: string | number | null | undefined) {
	let text = String(value ?? "");
	if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
	return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** New columns go at the end, so spreadsheets built on the old ones keep working. */
function toCsv(transactions: BillingTransaction[]) {
	const header = [
		"ID",
		"Date",
		"Type",
		"Status",
		"Amount",
		"Currency",
		"Provider",
		"Purchase ID",
		"Created At",
		"Customer email",
		"App",
		"Test",
	];
	const rows = transactions.map((txn) => [
		txn.id,
		new Date(txn.created_at).toLocaleString(),
		txn.type,
		txn.status,
		txn.amount,
		txn.currency,
		txn.provider,
		txn.purchase_id,
		new Date(txn.created_at).toISOString(),
		txn.purchase?.user?.email,
		txn.purchase?.app?.name,
		txn.purchase?.test ? "yes" : "no",
	]);
	return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}

function toJson(transactions: BillingTransaction[], filters: typeof NO_FILTERS) {
	const content = {
		exportedAt: new Date().toISOString(),
		totalCount: transactions.length,
		transactionsCount: transactions.length,
		filters: {
			type: filters.type || null,
			status: filters.status || null,
			provider: filters.provider || null,
			start_date: filters.start_date || null,
			end_date: filters.end_date || null,
		},
		transactions: transactions.map((txn) => ({
			id: txn.id,
			date: new Date(txn.created_at).toISOString(),
			type: txn.type,
			status: txn.status,
			amount: txn.amount,
			currency: txn.currency,
			provider: txn.provider,
			purchase_id: txn.purchase_id,
			created_at: txn.created_at,
			updated_at: txn.updated_at,
			customer_email: txn.purchase?.user?.email ?? null,
			app: txn.purchase?.app?.name ?? null,
			test: txn.purchase?.test ?? false,
		})),
	};
	return JSON.stringify(content, null, 2);
}

const payments = (count: number) => `${count} ${count === 1 ? "payment" : "payments"}`;

export function TransactionExportPage() {
	const [filters, setFilters] = useState(NO_FILTERS);
	const [format, setFormat] = useState("csv");
	const [collecting, setCollecting] = useState(false);
	const [error, setError] = useState("");
	const { showToast } = useToast();
	// The newest ten, and with them the number that match.
	const { data, isPending, refetch } = useBillingTransactions({ ...filters, limit: 10 });
	const total = data?.pagination.total ?? 0;
	const filtered = Object.values(filters).some(Boolean);

	const download = async () => {
		setCollecting(true);
		setError("");
		try {
			const all = await fetchAllTransactions(filters);
			const link = document.createElement("a");
			link.href = URL.createObjectURL(
				new Blob([format === "csv" ? toCsv(all) : toJson(all, filters)], {
					type: `${format === "csv" ? "text/csv" : "application/json"};charset=utf-8;`,
				}),
			);
			link.download = `transactions-export-${new Date().toISOString().split("T")[0]}.${format}`;
			link.click();
			URL.revokeObjectURL(link.href);
			showToast(`Downloaded ${payments(all.length)}`, "success");
		} catch (failure) {
			const why = failure instanceof Error ? failure.message : "Something went wrong";
			setError(`Nothing was downloaded. ${why}`);
		} finally {
			setCollecting(false);
		}
	};

	const filter = (
		label: string,
		name: "type" | "status" | "provider",
		options: { value: string; label: string }[],
	) => (
		<Field className="w-full sm:w-40">
			<FieldLabel>{label}</FieldLabel>
			<Select
				value={filters[name]}
				onChange={(value) => setFilters({ ...filters, [name]: value })}
				options={options}
				className="w-full"
			/>
		</Field>
	);

	return (
		<>
			<PageHeader title="Export">Download payments as a file, test payments included.</PageHeader>

			<Card className="flex flex-col gap-4 px-5 py-4">
				<div className="flex flex-wrap items-end gap-3">
					<Field className="w-full sm:w-40">
						<FieldLabel>Format</FieldLabel>
						<Select
							value={format}
							onChange={setFormat}
							options={[
								{ value: "csv", label: "CSV" },
								{ value: "json", label: "JSON" },
							]}
							className="w-full"
						/>
					</Field>
					{filter("Type", "type", [
						{ value: "", label: "Any type" },
						...Object.entries(TRANSACTION_TYPES).map(([value, label]) => ({ value, label })),
					])}
					{filter("Status", "status", [
						{ value: "", label: "Any status" },
						{ value: "success", label: "Done" },
						{ value: "pending", label: "Pending" },
						{ value: "failed", label: "Failed" },
						{ value: "disputed", label: "Disputed" },
					])}
					{filter("Provider", "provider", [{ value: "", label: "Any provider" }, ...providerOptions])}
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
				{error && (
					<Alert variant="danger" role="alert">
						{error}
					</Alert>
				)}
				<div className="flex flex-wrap items-center gap-3">
					<Button disabled={collecting || total === 0} onClick={download}>
						<Icon icon={IconType.Download} size={16} />
						{collecting ? `Collecting ${payments(total)}…` : `Download ${payments(total)}`}
					</Button>
					<p role="status" className="text-sm text-muted">
						{data && `${payments(total)} match.`}
					</p>
				</div>
			</Card>

			<section aria-labelledby="newest" className="flex flex-col gap-3">
				<h2 id="newest" className="text-lg font-semibold">
					Newest 10
				</h2>
				{isPending ? (
					<PageLoader />
				) : !data ? (
					<LoadFailed onRetry={refetch}>The payments did not load.</LoadFailed>
				) : (
					<DataTable
						isEmpty={data.data.length === 0}
						emptyState={
							<EmptyState
								icon={IconType.Download}
								title="Nothing to download"
								description={
									filtered ? "No payment matches these filters." : "There are no payments yet."
								}
							/>
						}
					>
						<TableHeader>
							<tr>
								<TableHead>Customer</TableHead>
								<TableHead className="max-md:hidden">Type</TableHead>
								<TableHead>Amount</TableHead>
								<TableHead className="max-lg:hidden">Provider</TableHead>
								<TableHead className="max-sm:hidden">Date</TableHead>
								<TableHead>Status</TableHead>
							</tr>
						</TableHeader>
						<TableBody>
							{data.data.map((txn) => (
								<DataTableRow key={txn.id}>
									<TableCell className="w-full max-w-0">
										<Person name={txn.purchase?.user?.name} email={txn.purchase?.user?.email} />
									</TableCell>
									<TableCell className="whitespace-nowrap max-md:hidden">
										{TRANSACTION_TYPES[txn.type]}
									</TableCell>
									<TableCell className="whitespace-nowrap font-medium tabular-nums">
										{formatMoney(Math.round(txn.amount * 100), txn.currency)}
									</TableCell>
									<TableCell className="max-lg:hidden">{providerLabel(txn.provider)}</TableCell>
									<TableCell className="whitespace-nowrap text-muted max-sm:hidden">
										{formatDate(txn.created_at)}
									</TableCell>
									<TableCell>
										<div className="flex flex-wrap gap-1">
											<StatusChip status={txn.status} />
											{txn.purchase?.test && <TestChip />}
										</div>
									</TableCell>
								</DataTableRow>
							))}
						</TableBody>
					</DataTable>
				)}
			</section>
		</>
	);
}

export default TransactionExportPage;
