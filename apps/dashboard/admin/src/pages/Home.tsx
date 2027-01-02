import { Button, EmptyState, IconType } from "@nube-auth/components";
import { DEFAULT_PROJECT_ICON_ID } from "@nube-auth/shared";
import { Link, useNavigate } from "react-router-dom";
import { EntityIcon } from "../components/EntityIcon";
import { MyInvitations } from "../components/MyInvitations";
import { type AttentionItem, NeedsAttention, plural } from "../components/NeedsAttention";
import { LoadFailed, PageHeader, PaidCard, Panel, StatCard } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useBillingStats, useMe, useProjects, useProjectsStats } from "../hooks/api";

export function HomePage() {
	const navigate = useNavigate();
	const { data: me } = useMe();
	const projects = useProjects();
	const stats = useProjectsStats();
	const billing = useBillingStats();

	const firstName = me?.name?.split(" ")[0];
	const title = firstName ? `Hello, ${firstName}` : "Home";

	if (projects.isPending) return <PageLoader />;
	if (!projects.data) {
		return (
			<>
				<PageHeader title={title} />
				<LoadFailed onRetry={projects.refetch}>Your projects did not load.</LoadFailed>
			</>
		);
	}
	if (projects.data.length === 0) {
		return (
			<>
				<PageHeader title={title} />
				<MyInvitations />
				<Panel title="Start here">
					<EmptyState
						icon={IconType.Folder}
						title="You have no project yet"
						description="Three short steps, and people can sign in to your app."
						action={<Button onClick={() => navigate("/onboarding")}>Get started</Button>}
						className="py-8"
					/>
				</Panel>
			</>
		);
	}

	const sum = (pick: (row: NonNullable<typeof stats.data>[string]) => number) =>
		stats.data ? Object.values(stats.data).reduce((total, row) => total + pick(row), 0) : "–";
	const attention: AttentionItem[] = [];
	if (me?.twoFactor === false)
		attention.push({
			icon: IconType.Shield,
			title: "Two-factor codes are off",
			detail: "You need them to see secrets, make refunds and change payment accounts.",
			to: "/profile",
			link: "Turn them on",
		});
	const failedEvents = billing.data?.data.webhooks.failed ?? 0;
	if (failedEvents > 0)
		attention.push({
			icon: IconType.Webhook,
			title: `${plural(failedEvents, "payment event")} failed`,
			detail: "A purchase or renewal may be missing here.",
			to: "/webhooks?status=failed",
			link: "See events",
			urgent: true,
		});
	for (const row of billing.data?.data.subscriptions ?? []) {
		const to = `/projects/${row.projectId}/apps/${row.appId}/subscriptions?status=${row.status}`;
		if (row.status === "past_due")
			attention.push({
				icon: IconType.CreditCard,
				title: `${plural(row.count, "subscription")} past due`,
				detail: row.appName,
				to,
				link: "See subscriptions",
				urgent: true,
			});
		if (row.status === "trialing")
			attention.push({
				icon: IconType.Clock,
				title: `${plural(row.count, "person", "people")} on trial`,
				detail: row.appName,
				to,
				link: "See trials",
			});
	}
	attention.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent));

	return (
		<>
			<PageHeader title={title}>All your projects together.</PageHeader>
			<MyInvitations />

			<dl className="grid grid-cols-2 gap-4 xl:grid-cols-4">
				<StatCard
					label="Apps"
					value={sum((row) => row.totalApps)}
					detail={`In ${plural(projects.data.length, "project")}`}
				/>
				<StatCard label="Users" value={sum((row) => row.totalUsers)} />
				<StatCard label="Licenses in use" value={sum((row) => row.activeLicenses)} />
				{billing.data ? (
					<PaidCard live={billing.data.data.live.paid} test={billing.data.data.test.paid} />
				) : (
					<StatCard label="Paid so far" value="–" />
				)}
			</dl>
			{(stats.isError || billing.isError) && (
				<LoadFailed
					onRetry={() => {
						stats.refetch();
						billing.refetch();
					}}
				>
					Some numbers did not load.
				</LoadFailed>
			)}

			<div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
				<NeedsAttention items={attention} failed={billing.isError} />
				<Panel
					title="Projects"
					action={
						<Link to="/projects" className="text-sm font-medium text-primary">
							All projects
						</Link>
					}
				>
					<ul className="divide-y divide-border">
						{projects.data.slice(0, 6).map((project) => (
							<li key={project.id}>
								<Link
									to={`/projects/${project.id}`}
									className="group flex items-center gap-3 rounded py-3 outline-primary focus-visible:outline-2"
								>
									<span className="grid size-9 shrink-0 place-items-center rounded bg-(--info-bg) text-(--info-text)">
										<EntityIcon id={project.icon} fallbackId={DEFAULT_PROJECT_ICON_ID} size={18} />
									</span>
									<span className="min-w-0">
										<span className="block truncate font-medium group-hover:underline">
											{project.name}
										</span>
										{stats.data?.[project.id] && (
											<span className="block text-sm text-muted">
												{plural(stats.data[project.id]?.totalApps ?? 0, "app")},{" "}
												{plural(stats.data[project.id]?.totalUsers ?? 0, "user")}
											</span>
										)}
									</span>
								</Link>
							</li>
						))}
					</ul>
				</Panel>
			</div>
		</>
	);
}
