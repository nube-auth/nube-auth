import { Avatar, AvatarFallback, Button, Chip, EmptyState, Icon, IconType, initialsOf } from "@nube-auth/components";
import { DEFAULT_APP_ICON_ID } from "@nube-auth/shared";
import { Link, useNavigate, useParams } from "react-router-dom";
import { EntityIcon } from "../components/EntityIcon";
import { CopyButton, LoadFailed, PageHeader, Panel, StatCard } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useProjectOverview } from "../hooks/api";
import { revenueAmounts } from "../lib/revenue";

export function ProjectDetailPage() {
	const { projectId = "" } = useParams<{ projectId: string }>();
	const navigate = useNavigate();
	const { data: overview, isPending, refetch } = useProjectOverview(projectId);

	if (isPending) return <PageLoader />;
	if (!overview) {
		return (
			<>
				<PageHeader title="Project" />
				<LoadFailed onRetry={refetch}>This project did not load.</LoadFailed>
			</>
		);
	}

	const { project, apps, members, stats } = overview;
	const [paid, ...otherCurrencies] = revenueAmounts(stats.revenueByCurrency);
	const newApp = (
		<Button onClick={() => navigate(`/projects/${projectId}/apps/new`)}>
			<Icon icon={IconType.Add} size={16} />
			New app
		</Button>
	);

	return (
		<>
			<PageHeader
				title={project.name}
				actions={
					<>
						<CopyButton value={project.id} label="Copy project ID" />
						{apps.length > 0 && newApp}
					</>
				}
			>
				{project.description && <p className="max-w-2xl">{project.description}</p>}
				<p>
					Project ID <span className="font-mono text-sm">{project.id}</span>
				</p>
			</PageHeader>

			<dl className="grid grid-cols-2 gap-4 xl:grid-cols-4">
				<StatCard label="Apps" value={stats.totalApps} />
				<StatCard label="Users" value={stats.totalUsers} detail="In all apps together" />
				<StatCard
					label="Licenses in use"
					value={stats.activeLicenses}
					detail={`${stats.totalLicenses} given in total`}
				/>
				<StatCard
					label="Paid so far"
					value={paid}
					detail={otherCurrencies.length > 0 && `and ${otherCurrencies.join(", ")}`}
				/>
			</dl>

			<div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
				<Panel
					title="Apps"
					action={
						apps.length > 0 && (
							<Link to={`/projects/${projectId}/apps`} className="text-sm font-medium text-primary">
								Compare apps
							</Link>
						)
					}
				>
					{apps.length === 0 ? (
						<EmptyState
							icon={IconType.LayoutGrid}
							title="No apps yet"
							description="An app is what your users sign in to."
							action={newApp}
							className="py-8"
						/>
					) : (
						<ul className="divide-y divide-border">
							{apps.map((app) => (
								<li key={app.id}>
									<Link
										to={`/projects/${projectId}/apps/${app.id}`}
										className="group flex items-center gap-3 rounded py-3.5 outline-primary focus-visible:outline-2"
									>
										<span className="grid size-9 shrink-0 place-items-center rounded bg-(--info-bg) text-(--info-text)">
											<EntityIcon id={app.icon} fallbackId={DEFAULT_APP_ICON_ID} size={18} />
										</span>
										<span className="min-w-0 flex-1">
											<span className="block truncate font-medium group-hover:underline">
												{app.name}
											</span>
											<span className="block text-sm text-muted">
												{app.stats
													? `${count(app.stats.users, "user")}, ${count(app.stats.licenses, "license")}`
													: "Test app, not counted"}
											</span>
										</span>
										{app.stats && (
											<span className="text-right text-sm tabular-nums">
												{revenueAmounts(app.stats.revenueByCurrency).map((amount) => (
													<span key={amount} className="block">
														{amount}
													</span>
												))}
											</span>
										)}
										<Icon icon={IconType.ArrowRight} size={16} className="text-muted" />
									</Link>
								</li>
							))}
						</ul>
					)}
				</Panel>

				<Panel
					title="Team"
					action={
						<Link to={`/projects/${projectId}/team`} className="text-sm font-medium text-primary">
							Open team
						</Link>
					}
				>
					<ul className="divide-y divide-border">
						{members.map((member) => (
							<li key={member.id} className="flex items-center gap-3 py-3">
								<Avatar size="sm">
									<AvatarFallback>{initialsOf(member.name || "?")}</AvatarFallback>
								</Avatar>
								<span className="min-w-0 flex-1 truncate font-medium">{member.name || "No name"}</span>
								<Chip size="sm" variant="outline" className="capitalize">
									{member.role}
								</Chip>
							</li>
						))}
					</ul>
				</Panel>
			</div>
		</>
	);
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
