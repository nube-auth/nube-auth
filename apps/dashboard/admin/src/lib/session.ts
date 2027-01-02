import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api-error";

export const ME_KEY = ["admin", "me"];

export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			// A clear no stays a no. Only a failed server or network is worth another try.
			retry: (failures, error) => failures < 3 && !(error instanceof ApiError && error.status < 500),
		},
	},
});

/** Every page that needs a session then goes to the sign-in page, and comes back after. */
export function signedOut() {
	queryClient.setQueryData(ME_KEY, null);
}

const LAST_REQUEST = "nube-admin-last-request";

/** The API counts idle time from the last request. All tabs share a session, so they share this too. */
export const noteRequest = () => localStorage.setItem(LAST_REQUEST, String(Date.now()));
export const lastRequest = () => Number(localStorage.getItem(LAST_REQUEST));

/** A page of this dashboard from a `next` parameter. Any other address becomes the home page. */
export function nextPage(next: string | null): string {
	if (!next || !URL.canParse(next, location.origin)) return "/home";
	const url = new URL(next, location.origin);
	return url.origin === location.origin ? url.pathname + url.search : "/home";
}
