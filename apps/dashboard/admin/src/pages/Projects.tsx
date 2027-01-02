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
import { DEFAULT_PROJECT_ICON_ID } from "@nube-auth/shared";
import { useNavigate } from "react-router-dom";
import { EntityLink, LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useProjects, useProjectsStats } from "../hooks/api";
import { revenueAmounts } from "../lib/revenue";

export default function Projects() {
	const { data: projects, isPending, refetch } = useProjects();
	const { data: statsMap, isError: statsFailed, refetch: refetchStats } = useProjectsStats();
	const navigate = useNavigate();

	const newProject = (
		<Button onClick={() => navigate("/projects/new")}>
			<Icon icon={IconType.Add} size={16} />
			New project
		</Button>
	);

	return (
		<>
			<PageHeader title="Projects" actions={projects?.length ? newProject : undefined}>
				A project holds your apps, your team and your payment accounts.
			</PageHeader>

			{isPending ? (
				<PageLoader />
			) : !projects ? (
				<LoadFailed onRetry={refetch}>Your projects did not load.</LoadFailed>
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
						isEmpty={projects.length === 0}
						emptyState={
							<EmptyState
								icon={IconType.Folder}
								title="Create your first project"
								description="Then add an app to it, and your users can sign in."
								action={newProject}
							/>
						}
					>
						<TableHeader>
							<tr>
								<TableHead>Project</TableHead>
								<TableHead className="text-right max-sm:hidden">Apps</TableHead>
								<TableHead className="text-right">Users</TableHead>
								<TableHead className="text-right max-md:hidden">Licenses in use</TableHead>
								<TableHead className="text-right max-sm:hidden">Paid so far</TableHead>
							</tr>
						</TableHeader>
						<TableBody>
							{projects.map((project) => {
								const stats = statsMap?.[project.id];
								return (
									<DataTableRow
										key={project.id}
										onClick={() => navigate(`/projects/${project.id}`)}
										className="tabular-nums"
									>
										<TableCell>
											<EntityLink
												to={`/projects/${project.id}`}
												icon={project.icon}
												fallbackIcon={DEFAULT_PROJECT_ICON_ID}
												name={project.name}
												detail={project.description || project.slug}
											/>
										</TableCell>
										<TableCell className="text-right max-sm:hidden">
											{stats?.totalApps ?? "–"}
										</TableCell>
										<TableCell className="text-right">{stats?.totalUsers ?? "–"}</TableCell>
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
