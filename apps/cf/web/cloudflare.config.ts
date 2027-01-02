import { bindings, defineConfig, triggers } from "cf/config";
import { DEFAULT_DOMAIN, nubeHosts } from "../../../scripts/nube-hosts.mjs";
import { STAGING_COOKIE_NAMESPACE, STAGING_HOSTS } from "../staging.ts";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// One Worker serves all four frontends. scripts/assemble-site.mjs copies each
// build into site/<app>/ and src/index.ts picks the folder from the hostname.
export default defineConfig(({ mode }) => {
	const staging = mode === "staging";
	const hosts = staging ? STAGING_HOSTS : mode === "production" ? nubeHosts() : undefined;
	return {
		worker: {
			name: staging ? "nube-auth-web-staging" : "nube-auth-web",
			compatibilityDate: "2026-12-07",
			entrypoint,
			observability: {
				redactQueryString: true,
				logs: { enabled: true, headSamplingRate: staging ? 1 : 0.1, invocationLogs: true },
				traces: { enabled: true, headSamplingRate: staging ? 1 : 0.1 },
			},
			triggers: hosts
				? [hosts.site, hosts.admin, hosts.user, hosts.docs].map((site) =>
						triggers.fetch({ pattern: `${new URL(site).hostname}/*`, zone: hosts.domain }),
					)
				: undefined,
			assets: {
				// The Worker decides which file to serve (per-host folder, SPA fallback, headers).
				runWorkerFirst: true,
				htmlHandling: "none",
				notFoundHandling: "none",
			},
			env: {
				ASSETS: bindings.assets(),
				DOMAIN: bindings.text(DEFAULT_DOMAIN),
				DEPLOYMENT: bindings.text(staging ? "staging" : "production"),
				ENV_TAG: bindings.text(staging ? "Staging" : "Production"),
				COOKIE_NAMESPACE: bindings.text(staging ? STAGING_COOKIE_NAMESPACE : ""),
			},
		},
	};
});
