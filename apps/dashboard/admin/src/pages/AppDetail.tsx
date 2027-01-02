import { Button, EmptyState, formatDate, Icon, IconType } from "@nube-auth/components";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Shares, WeekChart } from "../components/Charts";
import { Person } from "../components/List";
import { type AttentionItem, NeedsAttention, plural } from "../components/NeedsAttention";
import { CopyButton, LoadFailed, PageHeader, PaidCard, Panel, StatCard } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { useApp, useAppStats, useAppUsers, useV2Subscriptions, useWebhookHealth } from "../hooks/api";

const MONTH = 30 * 86_400_000;

export function AppDetailPage() {
	const { projectId = "", appId = "" } = useParams<{ projectId: string; appId: string }>();
	const navigate = useNavigate();
	const { data: app, isPending, refetch } = useApp(projectId, appId);
	const stats = useAppStats(projectId, appId);
	const users = useAppUsers(projectId, appId);
	const subscriptions = useV2Subscriptions(appId);
	const health = useWebhookHealth(appId);

	if (isPending) return <PageLoader />;
	if (!app) {
		return (
			<>
				<PageHeader title="App" />
				<LoadFailed onRetry={refetch}>This app did not load.</LoadFailed>
			</>
		);
	}

	const base = `/projects/${projectId}/apps/${appId}`;
	const all = subscriptions.data?.subscriptions ?? [];
	const pastDue = all.filter((sub) => sub.status === "past_due").length;
	const endingTrials = all.filter(
		(sub) =>
			sub.status === "trialing" &&
			sub.billingPeriodEnd &&
			new Date(sub.billingPeriodEnd).getTime() < Date.now() + MONTH,
	).length;
	const failedDeliveries = health.data?.health.failed ?? 0;
	const attention: AttentionItem[] = [];
	if (app.redirectUris.length === 0)
		attention.push({
			icon: IconType.Alert,
			title: "Nobody can sign in yet",
			detail: "The app has no address to send people back to.",
			to: `${base}/settings?tab=sign-in`,
			link: "Add an address",
			urgent: true,
		});
	if (failedDeliveries > 0)
		attention.push({
			icon: IconType.Webhook,
			title: `${plural(failedDeliveries, "webhook delivery", "webhook deliveries")} failed`,
			detail: "In the last 7 days.",
			to: `${base}/webhooks`,
			link: "See webhooks",
			urgent: true,
		});
	if (pastDue > 0)
		attention.push({
			icon: IconType.CreditCard,
			title: `${plural(pastDue, "subscription")} past due`,
			detail: "The last payment did not go through.",
			to: `${base}/subscriptions?status=past_due`,
			link: "See subscriptions",
			urgent: true,
		});
	if (endingTrials > 0)
		attention.push({
			icon: IconType.Clock,
			title: `${plural(endingTrials, "trial")} ending`,
			detail: "In the next 30 days.",
			to: `${base}/subscriptions?status=trialing`,
			link: "See trials",
		});

	const newest = [...(users.data?.users ?? [])].sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);

	return (
		<>
			<PageHeader
				title={app.name}
				actions={
					<>
						<CopyButton value={app.id} label="Copy app ID" />
						<Button onClick={() => navigate(`${base}/developers`)}>
							<Icon icon={IconType.Code} size={16} />
							Connect your app
						</Button>
					</>
				}
			>
				{app.description && <p className="max-w-2xl">{app.description}</p>}
				<p>
					App ID <span className="font-mono text-sm">{app.id}</span>
				</p>
			</PageHeader>

			{stats.isPending ? (
				<PageLoader />
			) : !stats.data ? (
				<LoadFailed onRetry={stats.refetch}>The numbers did not load.</LoadFailed>
			) : (
				<>
					<dl className="grid grid-cols-2 gap-4 xl:grid-cols-4">
						<StatCard
							label="Users"
							value={stats.data.totalUsers}
							detail={`${stats.data.newUsersByWeek.slice(-1)[0] ?? 0} new in the last 7 days`}
						/>
						<StatCard
							label="Licenses in use"
							value={stats.data.activeLicenses}
							detail={`${stats.data.totalLicenses} given in total`}
						/>
						<StatCard
							label="Open sessions"
							value={stats.data.totalSessions}
							detail={`They end after ${plural(app.sessionTtlDays, "day")} without use`}
						/>
						<PaidCard live={stats.data.revenueByCurrency} test={stats.data.testRevenueByCurrency} />
					</dl>
					<div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
						<Panel title="New users per week">
							<WeekChart weeks={stats.data.newUsersByWeek} until={stats.dataUpdatedAt} />
						</Panel>
						<Panel
							title="Licenses in use, by plan"
							action={
								<Link to={`${base}/licenses`} className="text-sm font-medium text-primary">
									Edit plans
								</Link>
							}
						>
							<Shares
								rows={stats.data.licensesInUseByPlan.map((row) => ({
									key: row.plan,
									name: row.plan,
									count: row.count,
								}))}
								empty="Nobody has a license yet."
							/>
						</Panel>
					</div>
				</>
			)}

			<div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
				<NeedsAttention items={attention} failed={subscriptions.isError || health.isError} />
				<Panel
					title="Newest users"
					action={
						<Link to={`${base}/users`} className="text-sm font-medium text-primary">
							All users
						</Link>
					}
				>
					{users.isError ? (
						<p role="alert" className="py-6 text-center text-muted">
							The users did not load.
						</p>
					) : users.data && newest.length === 0 ? (
						<EmptyState
							icon={IconType.UserMultiple}
							title="No users yet"
							description="People show up here after they sign in to your app."
							className="py-6"
						/>
					) : (
						<ul className="divide-y divide-border">
							{newest.map((user) => (
								<li key={user.id} className="flex items-center justify-between gap-3 py-3">
									<Person name={user.name} email={user.email} />
									<span className="text-sm whitespace-nowrap text-muted">
										{formatDate(user.createdAt * 1000)}
									</span>
								</li>
							))}
						</ul>
					)}
				</Panel>
			</div>
		</>
	);
}
