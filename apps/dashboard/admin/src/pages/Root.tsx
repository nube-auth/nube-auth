import { ConsoleLanding, Spinner } from "@nube-auth/components";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import config from "../config";
import { useMe } from "../hooks/api";
import { nextPage } from "../lib/session";

const OAUTH_ERRORS: Record<string, string> = {
	access_denied: "Access denied. Please try again.",
	invalid_invite: "This invite link is invalid or has expired.",
	unauthorized: "You are not authorized to access the Admin Console.",
};

function AdminLanding({ sessionCheckFailed }: { sessionCheckFailed: boolean }) {
	const [searchParams] = useSearchParams();
	const [isRedirecting, setIsRedirecting] = useState(false);

	const errorCode = searchParams.get("error");
	const inviteCode = searchParams.get("invite") || "";
	const errorMessage = errorCode
		? (OAUTH_ERRORS[errorCode] ?? "Authentication failed. Please try again.")
		: sessionCheckFailed
			? "We couldn't check your session. Refresh the page to try again."
			: null;

	const handleSignIn = () => {
		setIsRedirecting(true);
		const returnTo = inviteCode ? `/login?invite=${inviteCode}` : nextPage(searchParams.get("next"));
		window.location.href = `${config.gatewayUrl}/v1/auth/start?provider=google&audience=admin&return_to=${encodeURIComponent(returnTo)}&invite=${encodeURIComponent(inviteCode)}`;
	};

	return (
		<ConsoleLanding
			title="Sign in to the admin"
			subtitle="Manage your apps, users and payments."
			envTag={config.envTag}
			errorMessage={errorMessage}
			notice={searchParams.has("next") ? "You are signed out. Sign in to go on where you were." : null}
			busy={isRedirecting}
			onSignIn={handleSignIn}
			termsUrl={`${config.homeUrl}/terms`}
			privacyUrl={`${config.homeUrl}/privacy`}
		/>
	);
}

export function RootPage() {
	const { data: user, isLoading, isError } = useMe();
	const navigate = useNavigate();
	const [searchParams] = useSearchParams();
	const next = nextPage(searchParams.get("next"));

	useEffect(() => {
		if (!isLoading && user) {
			navigate(next, { replace: true });
		}
	}, [user, isLoading, navigate, next]);

	if (isLoading) {
		return (
			<div className="flex min-h-screen items-center justify-center">
				<Spinner />
			</div>
		);
	}

	if (user) return null;

	return <AdminLanding sessionCheckFailed={isError} />;
}
