import { Card, Icon, IconType, type IconTypeName } from "@nube-auth/components";
import { Link } from "react-router-dom";
import { useConnections, useSubscriptions } from "../api";
import { PageTitle } from "../components/Section";
import { useMe, useSessions } from "../hooks/api";

function NavCard({ to, icon, title, detail }: { to: string; icon: IconTypeName; title: string; detail: string }) {
	return (
		<Link to={to} className="group rounded-xl text-foreground no-underline">
			<Card className="flex h-full items-center gap-3.5 p-5 transition-shadow group-hover:ring-(--card-hover-border)">
				<span className="grid size-10 shrink-0 place-items-center rounded-md bg-(--info-bg) text-(--info-text)">
					<Icon icon={icon} size={20} />
				</span>
				<span className="min-w-0 flex-1">
					<span className="block font-semibold">{title}</span>
					<span className="block text-sm text-muted">{detail}</span>
				</span>
				<Icon icon={IconType.ArrowRight} size={16} className="text-muted" />
			</Card>
		</Link>
	);
}

/** "3 devices", or a plain sentence while the number is not known. */
const count = (n: number | undefined, one: string, many: string, unknown: string) =>
	n === undefined ? unknown : `${n} ${n === 1 ? one : many}`;

export function HomePage() {
	const { user } = useMe();
	const { sessions, isLoading, error } = useSessions();
	const subscriptions = useSubscriptions();
	const connections = useConnections();
	const running = subscriptions.data?.subscriptions.filter((sub) => !sub.endedAt).length;
	const devices = isLoading || error ? undefined : sessions.length;

	return (
		<div className="flex flex-col gap-6">
			<PageTitle title={user?.name ? `Hello, ${user.name.split(" ")[0]}` : "Your account"}>
				One account for every app that uses Nube Auth.
			</PageTitle>
			<div className="grid gap-4 sm:grid-cols-2">
				<NavCard
					to="/profile"
					icon={IconType.User}
					title="Profile"
					detail={user?.email ?? "Your name and email"}
				/>
				<NavCard
					to="/subscriptions"
					icon={IconType.CreditCard}
					title="Subscriptions"
					detail={count(running, "subscription", "subscriptions", "What you pay for")}
				/>
				<NavCard
					to="/sessions"
					icon={IconType.Computer}
					title="Sessions"
					detail={count(devices, "open session", "open sessions", "Where you are signed in")}
				/>
				<NavCard
					to="/security"
					icon={IconType.Shield}
					title="Security"
					detail={count(
						connections.data?.apps.length,
						"connected app",
						"connected apps",
						"Your apps and sign-in",
					)}
				/>
			</div>
		</div>
	);
}
