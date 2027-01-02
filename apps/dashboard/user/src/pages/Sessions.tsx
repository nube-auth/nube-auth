import { Alert, Button, Chip, IconType } from "@nube-auth/components";
import { useState } from "react";
import { ListCard, ListRow, PageTitle } from "../components/Section";
import { useSessions } from "../hooks/api";
import { countryName, describeDevice } from "../lib/device";
import { formatDate } from "../lib/format";

export function SessionsPage() {
	const { sessions, isLoading, error, refetch, deleteSessionAsync } = useSessions();
	const [ending, setEnding] = useState<string[]>([]);
	const [failed, setFailed] = useState(false);
	const others = sessions.filter((session) => !session.isCurrent).map((session) => session.id);

	const end = async (ids: string[]) => {
		setFailed(false);
		setEnding(ids);
		try {
			// One by one: the route that ends them all ends this one too.
			for (const id of ids) await deleteSessionAsync(id);
		} catch {
			setFailed(true);
		}
		setEnding([]);
	};

	return (
		<div className="flex flex-col gap-6">
			<PageTitle title="Sessions">
				Every browser and app you are signed in on. End the ones you do not know.
			</PageTitle>
			{failed && (
				<Alert variant="danger" role="alert">
					A session could not be ended. Please try again.
				</Alert>
			)}
			<ListCard
				title="Where you are signed in"
				state={isLoading ? "loading" : error ? "failed" : sessions.length ? "full" : "empty"}
				onRetry={() => refetch()}
				empty={{
					icon: IconType.Computer,
					title: "No sessions",
					description: "You are not signed in anywhere else.",
				}}
				action={
					others.length > 0 && (
						<Button variant="danger" size="sm" disabled={ending.length > 0} onClick={() => end(others)}>
							{ending.length > 1 ? "Signing out…" : "Sign out everywhere else"}
						</Button>
					)
				}
			>
				{sessions.map((session) => {
					const device = describeDevice(session.userAgent);
					const place = [countryName(session.country), session.ipAddress].filter(Boolean).join(", ");
					return (
						<ListRow
							key={session.id}
							icon={device.mobile ? IconType.Phone : IconType.Computer}
							title={device.name}
							detail={`${place ? `${place}. ` : ""}Signed in on ${formatDate(session.createdAt)}`}
						>
							{session.isCurrent ? (
								<Chip variant="success" size="sm">
									This device
								</Chip>
							) : (
								<Button
									variant="outline"
									size="sm"
									disabled={ending.includes(session.id)}
									aria-label={`End session: ${device.name}, ${place}`}
									onClick={() => end([session.id])}
								>
									End session
								</Button>
							)}
						</ListRow>
					);
				})}
			</ListCard>
		</div>
	);
}
