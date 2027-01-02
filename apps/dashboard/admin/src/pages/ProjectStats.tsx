import { formatDate } from "@nube-auth/components";
import { useParams } from "react-router-dom";
import { LoadFailed, PageHeader, Panel } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useProjectApps, useProjectAppsStats, useProjectStats } from "../hooks/api";
import { revenueAmounts } from "../lib/revenue";

const WEEK = 7 * 86_400_000;

export function ProjectStatsPage() {
	const { projectId = "" } = useParams<{ projectId: string }>();
	const { data: stats, isPending, refetch, dataUpdatedAt } = useProjectStats(projectId);
	const { data: apps } = useProjectApps(projectId);
	const { data: appsStats } = useProjectAppsStats(projectId);

	const usersByApp = (apps ?? [])
		.flatMap((app) => {
			const users = appsStats?.stats[app.id]?.users;
			return users === undefined ? [] : [{ key: app.id, name: app.name, count: users }];
		})
		.sort((a, b) => b.count - a.count);

	return (
		<>
			<PageHeader title="Statistics">How this project grows, in all its apps together.</PageHeader>
			{isPending ? (
				<PageLoader />
			) : !stats ? (
				<LoadFailed onRetry={refetch}>The statistics did not load.</LoadFailed>
			) : (
				<div className="grid items-start gap-4 xl:grid-cols-2">
					<Panel title="New users per week" className="xl:col-span-2">
						<WeekChart weeks={stats.newUsersByWeek} until={dataUpdatedAt} />
					</Panel>
					<Panel title="Licenses in use, by plan">
						<Shares
							rows={stats.licensesInUseByPlan.map((row) => ({
								key: `${row.app} ${row.plan}`,
								name: row.plan,
								detail: row.app,
								count: row.count,
							}))}
							empty="Nobody has a license yet."
						/>
					</Panel>
					<Panel title="Users, by app">
						<Shares rows={usersByApp} empty="Nobody has signed in yet." />
					</Panel>
					<Panel title="Paid so far" className="xl:col-span-2">
						<ul className="flex flex-wrap gap-x-10 gap-y-2 py-2 text-2xl font-semibold tracking-tight tabular-nums">
							{revenueAmounts(stats.revenueByCurrency).map((amount) => (
								<li key={amount}>{amount}</li>
							))}
						</ul>
						<p className="text-sm text-muted">Purchases and renewals, before refunds.</p>
					</Panel>
				</div>
			)}
		</>
	);
}

function WeekChart({ weeks, until }: { weeks: number[]; until: number }) {
	const most = Math.max(...weeks, 1);
	const startOf = (index: number) => formatDate(until - (weeks.length - index) * WEEK);
	return (
		<ol className="flex h-52 items-end gap-1.5 pt-4 sm:gap-4">
			{weeks.map((count, index) => {
				const isLast = index === weeks.length - 1;
				return (
					<li
						key={index}
						className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5 text-sm text-muted tabular-nums"
					>
						<span className="sr-only">{isLast ? "The last 7 days" : `Week from ${startOf(index)}`}: </span>
						<span>{count}</span>
						<span
							aria-hidden="true"
							className={`w-full max-w-12 rounded-t ${isLast ? "bg-primary" : "bg-primary/35"}`}
							style={{ height: `max(3px, ${(count / most) * 75}%)` }}
						/>
						<span aria-hidden="true" className="h-5 whitespace-nowrap text-[13px]">
							{isLast ? "Now" : index % 4 === 0 ? startOf(index).slice(0, -5) : ""}
						</span>
					</li>
				);
			})}
		</ol>
	);
}

function Shares({
	rows,
	empty,
}: {
	rows: { key: string; name: string; detail?: string; count: number }[];
	empty: string;
}) {
	if (rows.length === 0) return <p className="py-6 text-center text-muted">{empty}</p>;
	const most = Math.max(...rows.map((row) => row.count), 1);
	return (
		<ul className="flex flex-col gap-3.5 py-2">
			{rows.map((row) => (
				<li key={row.key}>
					<div className="flex justify-between gap-3">
						<span className="min-w-0 truncate">
							<span className="font-medium">{row.name}</span>
							{row.detail && <span className="text-sm text-muted"> {row.detail}</span>}
						</span>
						<span className="tabular-nums">{row.count}</span>
					</div>
					<div aria-hidden="true" className="mt-1.5 h-1.5 rounded-full bg-(--track)">
						<div
							className="h-full rounded-full bg-primary"
							style={{ width: `${(row.count / most) * 100}%` }}
						/>
					</div>
				</li>
			))}
		</ul>
	);
}
