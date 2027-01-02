import { useParams } from "react-router-dom";
import { Shares, WeekChart } from "../components/Charts";
import { LoadFailed, PageHeader, Panel } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useProjectApps, useProjectAppsStats, useProjectStats } from "../hooks/api";
import { revenueAmounts, testNote } from "../lib/revenue";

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
						<p className="text-sm text-muted">
							{["Purchases and renewals, before refunds.", testNote(stats.testRevenueByCurrency)]
								.filter(Boolean)
								.join(" ")}
						</p>
					</Panel>
				</div>
			)}
		</>
	);
}
