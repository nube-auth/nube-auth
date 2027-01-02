import { IconType } from "@nube-auth/components";
import { useConnections } from "../api";
import { ListCard, ListRow, PageTitle } from "../components/Section";
import { formatDate } from "../lib/format";

const PROVIDERS: Record<string, { name: string; icon: typeof IconType.Google | typeof IconType.GitHub }> = {
	google: { name: "Google", icon: IconType.Google },
	github: { name: "GitHub", icon: IconType.GitHub },
};

export function SecurityPage() {
	const { data, failed, isLoading, reload } = useConnections();
	const stateOf = (list: unknown[] | undefined) =>
		isLoading ? "loading" : failed ? "failed" : list?.length ? "full" : "empty";

	return (
		<div className="flex flex-col gap-6">
			<PageTitle title="Security">
				Your account has no password, so there is none to lose. Your email and the accounts below are the way
				in.
			</PageTitle>
			<ListCard
				title="How you sign in"
				state={stateOf(data?.signIn)}
				onRetry={reload}
				empty={{
					icon: IconType.Key,
					title: "By email",
					description: "You sign in with a code we send to your email.",
				}}
			>
				{data?.signIn.map((identity) => {
					const provider = PROVIDERS[identity.provider];
					return (
						<ListRow
							key={`${identity.provider} ${identity.email}`}
							icon={provider?.icon ?? IconType.Key}
							title={provider?.name ?? identity.provider}
							detail={identity.email ?? "Connected"}
						/>
					);
				})}
			</ListCard>
			<ListCard
				title="Your apps"
				state={stateOf(data?.apps)}
				onRetry={reload}
				empty={{
					icon: IconType.LayoutGrid,
					title: "No apps yet",
					description: "An app appears here after you sign in to it with Nube Auth.",
				}}
			>
				{data?.apps.map((app) => (
					<ListRow
						key={app.id}
						icon={IconType.LayoutGrid}
						title={app.name}
						detail={`Since ${formatDate(app.createdAt)}. Last used ${formatDate(app.lastSeenAt)}`}
					/>
				))}
			</ListCard>
		</div>
	);
}
