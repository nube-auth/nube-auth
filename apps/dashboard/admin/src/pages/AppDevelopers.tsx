import { Alert, Card, Tabs, TabsItem, TabsList, TabsPanel } from "@nube-auth/components";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { CodeBlock } from "../components/CodeBlock";
import { LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import config from "../config";
import { useApp } from "../hooks/api";

function Step({ title, children }: { title: string; children: ReactNode }) {
	return (
		<Card className="min-w-0 space-y-3 px-5 py-4">
			<h2 className="font-semibold">{title}</h2>
			{children}
		</Card>
	);
}

export function AppDevelopersPage() {
	const { projectId = "", appId = "" } = useParams<{ projectId: string; appId: string }>();
	const query = useApp(projectId, appId);
	const app = query.data;

	return (
		<>
			<PageHeader title="Integration guide">
				Add sign-in and license checks to {app?.name ?? "your app"}.
			</PageHeader>
			{query.isPending ? (
				<PageLoader />
			) : !app ? (
				<LoadFailed onRetry={query.refetch}>The guide did not load.</LoadFailed>
			) : (
				<Guide
					base={`/projects/${projectId}/apps/${appId}`}
					appId={app.id}
					redirectUris={app.redirectUris}
					providers={app.enabledProviders}
				/>
			)}
		</>
	);
}

function Guide({
	base,
	appId,
	redirectUris,
	providers,
}: {
	base: string;
	appId: string;
	redirectUris: string[];
	providers: string[];
}) {
	const gatewayUrl = config.gatewayUrl.replace(/\/$/, "");
	const returnTo = redirectUris[0] ?? "https://yourapp.com/auth/callback";
	// Without a provider the API uses Google, which this app may have turned off.
	const github = !providers.includes("google");
	const link = "text-primary underline";

	const client = `const nube = new NubeAuthClient({
  gatewayUrl: "${gatewayUrl}",
  appId: "${appId}",
});`;
	const buildUrl = (indent: string) =>
		[
			"const { url, codeVerifier } = await nube.app.buildOAuthUrl({",
			`  returnTo: "${returnTo}",`,
			"});",
			...(github ? ["const signInUrl = new URL(url);", 'signInUrl.searchParams.set("provider", "github");'] : []),
		].join(`\n${indent}`);
	const address = github ? "signInUrl.href" : "url";
	let providerText = "This signs people in with Google.";
	if (github) providerText = "The address must say provider=github, because Google is off for this app.";
	else if (providers.includes("github")) providerText += " For GitHub, add provider=github to the address.";
	const providerNote = (
		<p className="text-sm text-muted">
			{providerText} A provider that is switched off sends people back with{" "}
			<code>?error=provider_not_enabled</code>.
		</p>
	);

	return (
		<>
			<Step title="1. Allow your address">
				<p className="text-sm text-muted">After sign-in, people are sent only to a redirect URI of this app.</p>
				{redirectUris.length > 0 ? (
					<ul className="space-y-1 font-mono text-sm break-all">
						{redirectUris.map((uri) => (
							<li key={uri}>{uri}</li>
						))}
					</ul>
				) : (
					<Alert variant="warning">
						This app has no redirect URI, so sign-in does not work yet. Add one before you go on.
					</Alert>
				)}
				<p className="text-sm text-muted">
					Change them in{" "}
					<Link to={`${base}/settings?tab=sign-in`} className={link}>
						App settings
					</Link>
					. If your code calls Nube Auth from a browser, add your site to CORS origins there too.
				</p>
			</Step>

			<Tabs defaultValue="javascript">
				<TabsList className="self-start">
					<TabsItem value="javascript">JavaScript</TabsItem>
					<TabsItem value="react">React</TabsItem>
				</TabsList>

				<TabsPanel value="javascript" className="flex min-w-0 flex-col gap-4">
					<p className="text-sm text-muted">For a website with a server. The token stays on the server.</p>
					<Step title="2. Install">
						<CodeBlock label="Install command" code="npm install @nube-auth/client" />
					</Step>
					<Step title="3. Send people to sign in">
						<CodeBlock
							label="Sign-in code"
							code={`import { NubeAuthClient } from "@nube-auth/client";

export ${client}

// In your /login route
export async function startSignIn() {
  ${buildUrl("  ")}
  // Keep codeVerifier in an httpOnly cookie, then redirect to the address.
  return { redirectTo: ${address}, codeVerifier };
}`}
						/>
						{providerNote}
					</Step>
					<Step title="4. Swap the code for a session">
						<p className="text-sm text-muted">
							Your redirect URI receives <code>?code=</code>. The code works once and lasts 60 seconds.
						</p>
						<CodeBlock
							label="Callback code"
							code={`// In your callback route, with the code and the cookie from step 3
export async function finishSignIn(code: string, codeVerifier: string) {
  const { sessionToken, userId } = await nube.app.exchangeCode(code, { codeVerifier });
  // Keep both in your own session.
  return { sessionToken, userId };
}`}
						/>
					</Step>
					<Step title="5. Check the license">
						<CodeBlock
							label="License code"
							code={`export async function hasLicense(sessionToken: string) {
  const user = new NubeAuthClient({
    gatewayUrl: "${gatewayUrl}",
    appId: "${appId}",
    sessionToken,
  });
  return user.license.isActive();
}`}
						/>
					</Step>
				</TabsPanel>

				<TabsPanel value="react" className="flex min-w-0 flex-col gap-4">
					<p className="text-sm text-muted">For a React app without a server of its own.</p>
					<Step title="2. Install">
						<CodeBlock label="Install command" code="npm install @nube-auth/client" />
					</Step>
					<Step title="3. Send people to sign in">
						<CodeBlock
							label="Sign-in component"
							code={`// sign-in.tsx
import { NubeAuthClient } from "@nube-auth/client";

export ${client}

export function SignInButton() {
  const signIn = async () => {
    ${buildUrl("    ")}
    sessionStorage.setItem("code_verifier", codeVerifier);
    window.location.assign(${address});
  };
  return <button type="button" onClick={signIn}>Sign in</button>;
}`}
						/>
						{providerNote}
					</Step>
					<Step title="4. Swap the code for a session">
						<p className="text-sm text-muted">
							Show this at your redirect URI. The code works once and lasts 60 seconds.
						</p>
						<CodeBlock
							label="Callback component"
							code={`import { useEffect, useRef, useState } from "react";
import { nube } from "./sign-in";

export function Callback() {
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // The code works once, and React's strict mode runs effects twice.
    if (started.current) return;
    started.current = true;

    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const codeVerifier = sessionStorage.getItem("code_verifier");
    if (!code || !codeVerifier) {
      setError(params.get("error") ?? "no code");
      return;
    }
    nube.app.exchangeCode(code, { codeVerifier }).then(
      ({ sessionToken }) => {
        sessionStorage.setItem("session_token", sessionToken);
        window.location.replace("/");
      },
      (reason: Error) => setError(reason.message),
    );
  }, []);

  return <p>{error ? \`Sign-in failed: \${error}\` : "Signing in"}</p>;
}`}
						/>
					</Step>
					<Step title="5. Check the license">
						<CodeBlock
							label="License code"
							code={`export async function hasLicense() {
  const response = await fetch("${gatewayUrl}/v1/license/${appId}?app=${appId}", {
    headers: { Authorization: \`Bearer \${sessionStorage.getItem("session_token")}\` },
  });
  return response.ok && (await response.json()).status === "active";
}`}
						/>
						<p className="text-sm text-muted">
							The <code>@nube-auth/react</code> hooks, such as <code>useLicense</code>, work only when
							your site and the API share a parent domain.
						</p>
					</Step>
				</TabsPanel>
			</Tabs>

			<Step title="6. From your backend">
				<p className="text-sm text-muted">
					This lists the users who have a license. It needs the client secret from{" "}
					<Link to={`${base}/api-keys`} className={link}>
						API keys
					</Link>
					, which never goes into browser code.
				</p>
				<CodeBlock
					label="Backend request"
					code={`curl ${gatewayUrl}/v1/app/${appId}/users \\
  -H "Authorization: Bearer $NUBE_APP_SECRET"`}
				/>
			</Step>

			<p>
				<a href={`${config.docsUrl}/integration/quickstart`} target="_blank" rel="noreferrer" className={link}>
					Read more in the docs
				</a>
			</p>
		</>
	);
}
