import { toastManager } from "@nube-auth/components";
import { useEffect } from "react";
import { fetchAPI, useMe } from "../hooks/api";
import { lastRequest, signedOut } from "../lib/session";

const WARN_MS = 2 * 60_000;
/** The API notes a request at most once a minute, so its clock may be that much ahead of ours. */
const SLACK_MS = 60_000;

/** Says so before the session ends, and goes to the sign-in page when it does. */
export function SessionWatch() {
	const session = useMe().data?.session;

	useEffect(() => {
		if (!session) return;
		let warning: string | undefined;
		const tick = () => {
			const idleEnd = lastRequest() + session.idleSeconds * 1000 - SLACK_MS;
			const idle = idleEnd < session.endsAt;
			const end = Math.min(idleEnd, session.endsAt);
			const left = end - Date.now();
			if (left > WARN_MS) {
				if (warning) toastManager.close(warning);
				warning = undefined;
				return;
			}
			if (left <= 0) return signedOut();
			if (warning) return;
			const time = new Date(end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
			warning = toastManager.add({
				type: "warning",
				priority: "high",
				timeout: 0,
				title: `You will be signed out at ${time}`,
				description: idle ? "Nothing happened here for a while." : "Save your work, then sign in again.",
				...(idle && {
					actionProps: {
						children: "Stay signed in",
						onClick: () => fetchAPI("/v1/admin/me").then(tick, () => {}),
					},
				}),
			});
		};
		const timer = setInterval(tick, 5000);
		return () => {
			clearInterval(timer);
			if (warning) toastManager.close(warning);
		};
	}, [session]);

	return null;
}
