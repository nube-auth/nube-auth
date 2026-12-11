import {
	Alert,
	Avatar,
	Breadcrumb,
	BreadcrumbButton,
	BreadcrumbItem,
	BreadcrumbList,
	Button,
	Card,
	CardBody,
	CardHeader,
	CardTitle,
	Chip,
	DataTable,
	DataTableHeader,
	DataTableRow,
	EmptyState,
	Heading,
	Icon,
	IconBox,
	IconType,
	Spinner,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	Text,
} from "@nube-auth/components";
import { DEFAULT_APP_ICON_ID, DEFAULT_PROJECT_ICON_ID } from "@nube-auth/shared";
import { Link, useNavigate, useParams } from "react-router-dom";
import { EntityIcon } from "../components/EntityIcon";
import { PageLoader } from "../components/PageLoader";
import { useProject, useProjectApps, useProjectAppsStats, useProjectMembers, useProjectStats } from "../hooks/api";

export function ProjectDetailPage() {
	const { projectId } = useParams<{ projectId: string }>();
	const navigate = useNavigate();
	const { data: project, isLoading: projectLoading } = useProject(projectId || "");
	const { data: apps, isLoading: appsLoading } = useProjectApps(projectId || "");
	const { data: members, isLoading: membersLoading } = useProjectMembers(projectId || "");
	const { data: stats, isLoading: statsLoading } = useProjectStats(projectId || "");
	const { data: appsStats, isLoading: appsStatsLoading } = useProjectAppsStats(projectId || "");

	if (projectLoading) {
		return <PageLoader />;
	}

	if (!project) {
		return (
			<Alert variant="danger">
				<Icon icon={IconType.AlertCircle} size={20} />
				Project not found
			</Alert>
		);
	}

	return (
		<div className="space-y-6">
			{/* Breadcrumb */}
			<Breadcrumb>
				<BreadcrumbList>
					<BreadcrumbItem>
						<BreadcrumbButton render={<Link to="/projects" />}>Projects</BreadcrumbButton>
					</BreadcrumbItem>
					<BreadcrumbItem>
						<BreadcrumbButton active>{project.name}</BreadcrumbButton>
					</BreadcrumbItem>
				</BreadcrumbList>
			</Breadcrumb>

			{/* Project Header Card */}
			<Card>
				<CardBody>
					<div className="flex items-start justify-between gap-8">
						{/* Left: Main Info */}
						<div className="flex items-start gap-5 flex-1">
							<IconBox size="lg" variant="primary-subtle">
								<EntityIcon id={project.icon} fallbackId={DEFAULT_PROJECT_ICON_ID} size={28} />
							</IconBox>
							<div className="flex-1">
								<div className="mb-2">
									<Chip variant="success" size="sm">
										Active
									</Chip>
								</div>
								{project.description && (
									<Text className="text-muted mb-4 max-w-2xl">{project.description}</Text>
								)}
								<div className="flex items-start gap-6">
									<div>
										<Text className="text-muted mb-1 uppercase font-medium text-xs">Slug</Text>
										<Chip variant="info" size="sm">
											{project.slug}
										</Chip>
									</div>
									<div>
										<Text className="text-muted mb-1 uppercase font-medium text-xs">
											Project ID
										</Text>
										<Chip variant="info" size="sm">
											{project.id}
										</Chip>
									</div>
								</div>
							</div>
						</div>
					</div>
				</CardBody>
			</Card>

			{/* Stats Grid */}
			<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
				<Card>
					<CardBody>
						<IconBox size="md" variant="danger-subtle" className="mb-3">
							<Icon icon={IconType.Dashboard} size={20} />
						</IconBox>
						<Heading className="mb-1">{statsLoading ? "—" : stats?.totalApps || 0}</Heading>
						<Text className="text-muted">Applications</Text>
					</CardBody>
				</Card>

				<Card>
					<CardBody>
						<IconBox size="md" variant="warning-subtle" className="mb-3">
							<Icon icon={IconType.UserMultiple} size={20} />
						</IconBox>
						<Heading className="mb-1">{statsLoading ? "—" : stats?.totalUsers || 0}</Heading>
						<Text className="text-muted">Total Users</Text>
					</CardBody>
				</Card>

				<Card>
					<CardBody>
						<IconBox size="md" variant="success-subtle" className="mb-3">
							<Icon icon={IconType.Key} size={20} />
						</IconBox>
						<Heading className="mb-1">{statsLoading ? "—" : stats?.activeLicenses || 0}</Heading>
						<Text className="text-muted">Active Licenses</Text>
						{!statsLoading && stats && <Text className="text-muted mt-1">{stats.totalLicenses} total</Text>}
					</CardBody>
				</Card>

				<Card>
					<CardBody>
						<IconBox size="md" variant="warning-subtle" className="mb-3">
							<Icon icon={IconType.DollarCircle} size={20} />
						</IconBox>
						<Heading className="mb-1">
							${statsLoading ? "—" : (stats?.totalRevenue || 0).toFixed(2)}
						</Heading>
						<Text className="text-muted">Revenue</Text>
					</CardBody>
				</Card>
			</div>

			{/* Applications Section */}
			{appsLoading || appsStatsLoading ? (
				<Card>
					<CardHeader>
						<div className="flex-1">
							<CardTitle>Applications</CardTitle>
							<Text className="text-muted">Apps registered under this project</Text>
						</div>
					</CardHeader>
					<CardBody>
						<div className="flex items-center justify-center py-8">
							<Spinner />
						</div>
					</CardBody>
				</Card>
			) : (
				<DataTable
					header={<DataTableHeader title="Applications" description="Apps registered under this project" />}
					isEmpty={!apps || apps.length === 0}
					emptyState={
						<EmptyState
							icon={IconType.Dashboard}
							title="No applications yet"
							description="Create your first app to start managing authentication."
							action={
								<Button variant="primary" onClick={() => navigate(`/projects/${projectId}/apps/new`)}>
									<Icon icon={IconType.Add} size={16} />
									Create App
								</Button>
							}
						/>
					}
				>
					<TableHeader>
						<tr>
							<TableHead>Name</TableHead>
							<TableHead>Users</TableHead>
							<TableHead>Licenses</TableHead>
							<TableHead>Revenue</TableHead>
							<TableHead>Status</TableHead>
							<TableHead className="w-8"></TableHead>
						</tr>
					</TableHeader>
					<TableBody>
						{(apps || []).map((app) => {
							const appStat = appsStats?.stats?.[app.id];
							return (
								<DataTableRow
									key={app.id}
									onClick={() => navigate(`/projects/${projectId}/apps/${app.id}`)}
								>
									<TableCell>
										<div className="flex items-center gap-3">
											<IconBox size="sm" variant="secondary-subtle">
												<EntityIcon id={app.icon} fallbackId={DEFAULT_APP_ICON_ID} size={18} />
											</IconBox>
											<Text className="font-medium">{app.name}</Text>
										</div>
									</TableCell>
									<TableCell>
										<Text className="font-semibold">{appStat?.users ?? "—"}</Text>
									</TableCell>
									<TableCell>
										<Text className="font-semibold">{appStat?.licenses ?? "—"}</Text>
									</TableCell>
									<TableCell>
										<Text className="font-semibold">
											{appStat?.revenue != null ? `$${appStat.revenue.toFixed(2)}` : "—"}
										</Text>
									</TableCell>
									<TableCell>
										<Chip variant="success" size="sm">
											Active
										</Chip>
									</TableCell>
									<TableCell className="text-right pr-4">
										<Icon icon={IconType.ArrowRight} size={18} className="text-primary" />
									</TableCell>
								</DataTableRow>
							);
						})}
					</TableBody>
				</DataTable>
			)}

			{/* Members Section */}
			{membersLoading ? (
				<Card>
					<CardHeader>
						<div>
							<CardTitle>Team Members</CardTitle>
							<Text className="text-muted">People with access to this project</Text>
						</div>
					</CardHeader>
					<CardBody>
						<div className="flex items-center justify-center py-8">
							<Spinner />
						</div>
					</CardBody>
				</Card>
			) : (
				<DataTable
					header={<DataTableHeader title="Team Members" description="People with access to this project" />}
					isEmpty={!members || members.length === 0}
					emptyState={<Text className="text-center py-8 text-muted">No team members found</Text>}
				>
					<TableHeader>
						<tr>
							<TableHead>User</TableHead>
							<TableHead>User Id</TableHead>
							<TableHead>Role</TableHead>
							<TableHead>Joined</TableHead>
						</tr>
					</TableHeader>
					<TableBody>
						{(members || []).map((member) => (
							<DataTableRow key={member.id}>
								<TableCell>
									<div className="flex items-center gap-3">
										<Avatar size="sm">{member.name?.charAt(0).toUpperCase() || "?"}</Avatar>
										<Text className="font-medium">{member.name}</Text>
									</div>
								</TableCell>
								<TableCell>
									<code className="px-2 py-1 bg-surface-secondary rounded text-xs font-mono">
										{member.userId}
									</code>
								</TableCell>
								<TableCell>
									<Chip variant={member.role === "owner" ? "info" : "default"} size="sm">
										{member.role}
									</Chip>
								</TableCell>
								<TableCell>
									<Text className="text-muted">
										{new Date(member.createdAt).toLocaleDateString()}
									</Text>
								</TableCell>
							</DataTableRow>
						))}
					</TableBody>
				</DataTable>
			)}
		</div>
	);
}
