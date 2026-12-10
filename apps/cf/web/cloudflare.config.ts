import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// One Worker serves all four frontends. scripts/assemble-site.mjs copies each
// build into site/<app>/ and src/index.ts picks the folder from the hostname.
//
// Custom domains are left out on purpose: those hostnames still point at Railway.
// Add them at cut-over: nubeauth.com, www., home., manage., me., docs., admin., user.
export default defineConfig({
	worker: {
		name: "nube-auth-web",
		compatibilityDate: "2026-12-07",
		entrypoint,
		assets: {
			// The Worker decides which file to serve (per-host folder, SPA fallback, headers).
			runWorkerFirst: true,
			htmlHandling: "none",
			notFoundHandling: "none",
		},
		env: {
			ASSETS: bindings.assets(),
			DOMAIN: bindings.text("nubeauth.com"),
			ENV_TAG: bindings.text("Production"),
			COOKIE_NAMESPACE: bindings.text(""),
		},
	},
});
