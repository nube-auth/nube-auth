import { useCallback, useEffect, useState } from "react";
import { config } from "./config";
import { csrfHeaders } from "./lib/csrf";
import { pingpong } from "./lib/pingpong";

export interface Subscription {
	id: string;
	app: string;
	plan: string;
	status: string;
	amountCents: number;
	currency: string;
	interval: string;
	periodEnd: string | null;
	endedAt: string | null;
	canCancel: boolean;
	canResume: boolean;
}

export interface Connections {
	signIn: Array<{ provider: string; email: string | null }>;
	apps: Array<{ id: string; name: string; createdAt: string; lastSeenAt: string }>;
}

/** Reads one of the user's own lists. The error stays until a reload works. */
function useApi<T>(path: string) {
	const [data, setData] = useState<T>();
	const [failed, setFailed] = useState(false);

	const reload = useCallback(async () => {
		try {
			const res = await pingpong(`${config.gatewayUrl}${path}`, { credentials: "include" });
			if (!res.ok()) throw new Error(`API error: ${res.status}`);
			setData(res.data as T);
			setFailed(false);
		} catch {
			setFailed(true);
		}
	}, [path]);

	useEffect(() => {
		void reload();
	}, [reload]);

	return { data, failed, isLoading: !data && !failed, reload };
}

export const useSubscriptions = () => useApi<{ subscriptions: Subscription[] }>("/v1/me/subscriptions");
export const useConnections = () => useApi<Connections>("/v1/me/connections");

export async function changeSubscription(id: string, action: "cancel" | "resume") {
	const res = await pingpong(`${config.gatewayUrl}/v1/me/subscriptions/${id}/${action}`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...csrfHeaders() },
		body: "{}",
		credentials: "include",
	});
	if (!res.ok()) throw new Error(`API error: ${res.status}`);
}
