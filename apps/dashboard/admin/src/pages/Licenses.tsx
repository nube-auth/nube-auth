import {
	DataTable,
	DataTableRow,
	EmptyState,
	formatValidUntil,
	IconType,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
} from "@nube-auth/components";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Pager, Person, SearchField, StatusChip } from "../components/List";
import { LoadFailed, PageHeader, StatCard } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { Select } from "../components/Select";
import { useLicenses } from "../hooks/api";

const LIMIT = 50;

export function LicensesPage() {
	const { data, isPending, refetch } = useLicenses();
	const [search, setSearch] = useState("");
	const [status, setStatus] = useState("");
	const [app, setApp] = useState("");
	const [offset, setOffset] = useState(0);

	// A license past its end date is over, whatever its stored status says.
	const licenses = (data ?? []).map((license) => ({
		...license,
		status:
			(license.status === "active" || license.status === "trialing") &&
			license.validUntil &&
			new Date(license.validUntil) < new Date()
				? ("expired" as const)
				: license.status,
	}));
	const inUse = licenses.filter((license) => license.status === "active").length;
	const onTrial = licenses.filter((license) => license.status === "trialing").length;
	const apps = [...new Map(licenses.map((license) => [license.appId, license.appName ?? "Unnamed app"]))];
	const needle = search.trim().toLowerCase();
	const found = licenses.filter(
		(license) =>
			(!status || license.status === status) &&
			(!app || license.appId === app) &&
			[license.userName, license.userEmail, license.plan].some((text) => text?.toLowerCase().includes(needle)),
	);
	const narrow = (set: (value: string) => void) => (value: string) => {
		set(value);
		setOffset(0);
	};

	return (
		<>
			<PageHeader title="All licenses">Who can use your apps, across every project.</PageHeader>

			{isPending ? (
				<PageLoader />
			) : !data ? (
				<LoadFailed onRetry={refetch}>The licenses did not load.</LoadFailed>
			) : (
				<>
					<dl className="grid grid-cols-3 gap-3">
						<StatCard label="In use" value={inUse} />
						<StatCard label="On trial" value={onTrial} />
						<StatCard label="Not in use" value={licenses.length - inUse - onTrial} />
					</dl>

					<div className="flex flex-wrap items-center gap-3">
						<SearchField value={search} onChange={narrow(setSearch)} label="Name, email or plan" />
						<Select
							label="Status"
							value={status}
							onChange={narrow(setStatus)}
							options={[
								{ value: "", label: "Any status" },
								{ value: "active", label: "Active" },
								{ value: "trialing", label: "Trial" },
								{ value: "expired", label: "Expired" },
								{ value: "canceled", label: "Canceled" },
								{ value: "suspended", label: "Suspended" },
							]}
							className="w-full sm:w-44"
						/>
						<Select
							label="App"
							value={app}
							onChange={narrow(setApp)}
							options={[
								{ value: "", label: "Any app" },
								...apps.map(([value, label]) => ({ value, label })),
							]}
							className="w-full sm:w-52"
						/>
					</div>

					<DataTable
						isEmpty={found.length === 0}
						emptyState={
							<EmptyState
								icon={IconType.Ticket}
								title="No licenses"
								description={
									licenses.length
										? "No license matches your search and filters."
										: "Licenses show up here when someone gets access to one of your apps."
								}
							/>
						}
					>
						<TableHeader>
							<tr>
								<TableHead>Person</TableHead>
								<TableHead>App</TableHead>
								<TableHead className="max-md:hidden">Plan</TableHead>
								<TableHead>Status</TableHead>
								<TableHead className="max-sm:hidden">Valid until</TableHead>
							</tr>
						</TableHeader>
						<TableBody>
							{found.slice(offset, offset + LIMIT).map((license) => (
								<DataTableRow key={license.id}>
									<TableCell className="w-full max-w-0">
										<Person name={license.userName} email={license.userEmail} />
									</TableCell>
									<TableCell>
										{license.projectId ? (
											<Link
												to={`/projects/${license.projectId}/apps/${license.appId}/users`}
												className="font-medium underline-offset-4 outline-primary hover:underline focus-visible:outline-2"
											>
												{license.appName ?? "Unnamed app"}
											</Link>
										) : (
											(license.appName ?? "—")
										)}
									</TableCell>
									<TableCell className="max-md:hidden">
										{license.plan === "unknown" ? "No plan" : license.plan}
									</TableCell>
									<TableCell>
										<StatusChip status={license.status} />
									</TableCell>
									<TableCell className="whitespace-nowrap text-muted max-sm:hidden">
										{formatValidUntil(license.validUntil)}
									</TableCell>
								</DataTableRow>
							))}
						</TableBody>
					</DataTable>
					<Pager offset={offset} limit={LIMIT} total={found.length} onChange={setOffset} />
				</>
			)}
		</>
	);
}
