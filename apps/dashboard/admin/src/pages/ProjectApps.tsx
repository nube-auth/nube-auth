import {
	Alert,
	Button,
	DataTable,
	DataTableRow,
	EmptyState,
	Icon,
	IconType,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
} from "@nube-auth/components";
import { DEFAULT_APP_ICON_ID } from "@nube-auth/shared";
import { useNavigate, useParams } from "react-router-dom";
import { EntityLink, LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useProjectApps, useProjectAppsStats } from "../hooks/api";
import { revenueAmounts } from "../lib/revenue";

export function ProjectAppsPage() {
	const { projectId = "" } = useParams<{ projectId: string }>();
	const navigate = useNavigate();
	const { data: apps, isPending, refetch } = useProjectApps(projectId);
	const { data: appsStats, isError: statsFailed, refetch: refetchStats } = useProjectAppsStats(projectId);

	const newApp = (
		<Button onClick={() => navigate(`/projects/${projectId}/apps/new`)}>
			<Icon icon={IconType.Add} size={16} />
			New app
		</Button>
	);

	return (
		<>
			<PageHeader title="Apps" actions={apps?.length ? newApp : undefined}>
				Each app has its own users, plans and keys.
			</PageHeader>

			{isPending ? (
				<PageLoader />
			) : !apps ? (
				<LoadFailed onRetry={refetch}>The apps did not load.</LoadFailed>
			) : (
				<>
					{statsFailed && (
						<Alert variant="warning" role="alert" className="justify-between">
							The numbers did not load.
							<Button variant="outline" size="sm" onClick={() => refetchStats()}>
								Try again
							</Button>
						</Alert>
					)}
					<DataTable
						isEmpty={apps.length === 0}
						emptyState={
							<EmptyState
								icon={IconType.LayoutGrid}
								title="No apps yet"
								description="An app is what your users sign in to."
								action={newApp}
							/>
						}
					>
						<TableHeader>
							<tr>
								<TableHead>App</TableHead>
								<TableHead className="text-right">Users</TableHead>
								<TableHead className="text-right max-md:hidden">Licenses in use</TableHead>
								<TableHead className="text-right max-sm:hidden">Paid so far</TableHead>
								<TableHead className="max-sm:hidden">
									<span className="sr-only">Actions</span>
								</TableHead>
							</tr>
						</TableHeader>
						<TableBody>
							{apps.map((app) => {
								const stats = appsStats?.stats[app.id];
								return (
									<DataTableRow
										key={app.id}
										onClick={() => navigate(`/projects/${projectId}/apps/${app.id}`)}
										className="tabular-nums"
									>
										<TableCell>
											<EntityLink
												to={`/projects/${projectId}/apps/${app.id}`}
												icon={app.icon}
												fallbackIcon={DEFAULT_APP_ICON_ID}
												name={app.name}
												detail={app.description || app.slug}
											/>
										</TableCell>
										<TableCell className="text-right">{stats?.users ?? "–"}</TableCell>
										<TableCell className="text-right max-md:hidden">
											{stats?.activeLicenses ?? "–"}
										</TableCell>
										<TableCell className="text-right max-sm:hidden">
											{stats
												? revenueAmounts(stats.revenueByCurrency).map((amount) => (
														<div key={amount}>{amount}</div>
													))
												: "–"}
										</TableCell>
										<TableCell className="text-right max-sm:hidden">
											<Button
												size="sm"
												variant="outline"
												aria-label={`Settings of ${app.name}`}
												onClick={(event) => {
													event.stopPropagation();
													navigate(`/projects/${projectId}/apps/${app.id}/settings`);
												}}
											>
												Settings
											</Button>
										</TableCell>
									</DataTableRow>
								);
							})}
						</TableBody>
					</DataTable>
				</>
			)}
		</>
	);
}
