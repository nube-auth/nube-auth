// Serves the four frontends from one Worker. The hostname picks the folder in
// the static assets (site/<app>/); the rules mirror the old nginx config.

import { type NubeHosts, nubeHosts } from "../../../../scripts/nube-hosts.mjs";

export type App = "home" | "admin" | "user" | "docs";

type Route = { kind: "app"; app: App } | { kind: "redirect"; host: string } | { kind: "unknown" };

const SERVED = new Map<string, App>([
	["www", "home"],
	["home", "home"],
	["manage", "admin"],
	["me", "user"],
	["docs", "docs"],
]);

const STAGING_SERVED = new Map<string, App>([
	["s-home", "home"],
	["s-manage", "admin"],
	["s-me", "user"],
	["s-docs", "docs"],
]);

// Hosts that only redirect. "" is the bare domain.
const REDIRECTS = new Map<string, string>([
	["", "www"],
	["admin", "manage"],
	["user", "me"],
	["doc", "docs"],
	["documents", "docs"],
]);

// Hashed build files that can be cached for a year.
const IMMUTABLE_PREFIXES: Record<App, string[]> = {
	home: ["/_astro/"],
	admin: ["/assets/"],
	user: ["/assets/"],
	docs: ["/assets/"],
};

const SECURITY_HEADERS: Record<string, string> = {
	"X-Content-Type-Options": "nosniff",
	"X-Frame-Options": "DENY",
	"Referrer-Policy": "strict-origin-when-cross-origin",
	"Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

const CONFIG_SCRIPT_PATH = "/__config.js";

export function routeHost(hostname: string, domain: string, staging = false): Route {
	const host = hostname.toLowerCase();
	// *.localhost resolves to this machine, so manage.localhost:8787 works in local dev.
	const base = [domain, "localhost"].find((d) => host === d || host.endsWith(`.${d}`));
	if (!base) return { kind: "unknown" };
	const label = host === base ? "" : host.slice(0, -(base.length + 1));
	if (staging && base !== "localhost") {
		const app = STAGING_SERVED.get(label);
		return app ? { kind: "app", app } : { kind: "unknown" };
	}
	const app = SERVED.get(label);
	if (app) return { kind: "app", app };
	const target = REDIRECTS.get(label);
	if (target !== undefined) return { kind: "redirect", host: `${target}.${base}` };
	return { kind: "unknown" };
}

export async function handle(request: Request, env: Env): Promise<Response> {
	const url = new URL(request.url);
	const hosts = nubeHosts(env.DOMAIN, env.DEPLOYMENT);
	const route = routeHost(url.hostname, hosts.domain, hosts.env === "staging");

	if (route.kind === "unknown") return plain(404, "Not found");
	if (route.kind === "redirect") {
		url.hostname = route.host;
		return Response.redirect(url.toString(), 301);
	}
	if (request.method !== "GET" && request.method !== "HEAD") {
		return plain(405, "Method not allowed", { Allow: "GET, HEAD" });
	}
	if (!isSafePath(url.pathname)) return plain(404, "Not found");

	const { app } = route;
	const path = url.pathname;
	const dashboard = isSpa(app);
	const response =
		dashboard && path === CONFIG_SCRIPT_PATH ? configScript(env, hosts) : await serve(request, env, app, path);
	const page = dashboard && request.method === "GET" ? injectConfig(response, env, hosts) : response;
	return withHeaders(page, app, path, hosts.gateway);
}

function isSpa(app: App): boolean {
	return app === "admin" || app === "user";
}

async function serve(request: Request, env: Env, app: App, path: string): Promise<Response> {
	if (isSpa(app)) {
		if (path === "/") return fetchAsset(request, env, app, "/index.html");
		const file = await fetchAsset(request, env, app, path);
		if (file.status !== 404) return file;
		// Unknown paths are client-side routes, but a missing script or image stays a 404.
		if (hasFileExtension(path) && !path.endsWith(".html")) return plain(404, "Not found");
		return fetchAsset(request, env, app, "/index.html");
	}

	// Static sites: try the path, then path.html, then path/index.html (like nginx try_files).
	const candidates = path.endsWith("/") ? [`${path}index.html`] : [path, `${path}.html`, `${path}/index.html`];
	for (const candidate of candidates) {
		const file = await fetchAsset(request, env, app, candidate);
		if (file.status !== 404) return file;
	}
	const page = await fetchAsset(new Request(request.url, { method: request.method }), env, app, "/404.html");
	if (page.ok) return new Response(page.body, { status: 404, headers: page.headers });
	return plain(404, "Not found");
}

function fetchAsset(request: Request, env: Env, app: App, path: string): Promise<Response> {
	return env.ASSETS.fetch(new Request(new URL(`/${app}${path}`, request.url), request));
}

function injectConfig(response: Response, env: Env, hosts: NubeHosts): Response {
	if (!response.headers.get("content-type")?.includes("text/html")) return response;
	return new HTMLRewriter()
		.on("head", {
			element(head) {
				head.prepend(
					`<link rel="preconnect" href="${hosts.gateway}" crossorigin="use-credentials"><script>${configSource(env, hosts)}</script>`,
					{ html: true },
				);
			},
		})
		.transform(response);
}

function configSource(env: Env, hosts: NubeHosts): string {
	const config = {
		gatewayUrl: hosts.gateway,
		homeUrl: hosts.site,
		docsUrl: hosts.docs,
		envTag: String(env.ENV_TAG),
		cookieNamespace: String(env.COOKIE_NAMESPACE).replace(/[^A-Za-z0-9_-]/g, ""),
	};
	// Escape '<' before embedding JSON in a script element.
	return `window.__NUBAUTH_CONFIG__=${JSON.stringify(config).replace(/</g, "\\u003c")};`;
}

// Keep the runtime config endpoint for clients that still request it directly.
function configScript(env: Env, hosts: NubeHosts): Response {
	return new Response(`${configSource(env, hosts)}\n`, {
		headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" },
	});
}

function withHeaders(response: Response, app: App, path: string, gatewayUrl: string): Response {
	const out = new Response(response.body, response);
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) out.headers.set(name, value);
	if (isSpa(app)) out.headers.set("Content-Security-Policy", spaCsp(gatewayUrl));
	if (response.status === 200 && IMMUTABLE_PREFIXES[app].some((prefix) => path.startsWith(prefix))) {
		out.headers.set("Cache-Control", "public, max-age=31536000, immutable");
	}
	return out;
}

function spaCsp(gatewayUrl: string): string {
	return [
		"default-src 'self'",
		"script-src 'self' 'unsafe-inline' 'unsafe-eval' https://static.cloudflareinsights.com",
		"style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
		"img-src 'self' data: blob: https:",
		`connect-src 'self' ${gatewayUrl} https://cloudflareinsights.com`,
		"font-src 'self' https://fonts.gstatic.com",
		"object-src 'none'",
		"base-uri 'self'",
		"form-action 'self'",
		"frame-ancestors 'none'",
	].join("; ");
}

function isSafePath(pathname: string): boolean {
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return false;
	}
	if (decoded.includes("\\") || decoded.includes("\0")) return false;
	return !decoded.split("/").some((segment) => segment === "." || segment === "..");
}

function hasFileExtension(path: string): boolean {
	const last = path.slice(path.lastIndexOf("/") + 1);
	return /\.[A-Za-z0-9]+$/.test(last);
}

function plain(status: number, body: string, headers: Record<string, string> = {}): Response {
	return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers } });
}
