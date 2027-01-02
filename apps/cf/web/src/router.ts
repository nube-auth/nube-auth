// Serves the four frontends from one Worker. The hostname picks the folder in
// the static assets (site/<app>/); the rules mirror the old nginx config.

import { type NubeHosts, nubeHosts } from "../../../../scripts/nube-hosts.mjs";

export type App = "home" | "admin" | "user" | "docs";

type Route = { kind: "app"; app: App } | { kind: "redirect"; host: string } | { kind: "unknown" };
type ServedAsset = { response: Response; path: string };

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

const BUILD_ASSET_PREFIXES: Record<App, string> = {
	home: "/_astro/",
	admin: "/assets/",
	user: "/assets/",
	docs: "/assets/",
};
// Astro and VitePress use a dot before the hash, while Vite uses a dash.
const BUILD_HASH = /[.-][A-Za-z0-9_-]{8}\.(?:lean\.)?[a-z0-9]+$/i;
const ICON_CATALOG_PATH = /^\/assets\/entity-icons-[0-9a-f]{12}\//;

const SECURITY_HEADERS: Record<string, string> = {
	"X-Content-Type-Options": "nosniff",
	"X-Frame-Options": "DENY",
	"Referrer-Policy": "strict-origin-when-cross-origin",
	"Permissions-Policy": "camera=(), microphone=(), geolocation=()",
	"Strict-Transport-Security": "max-age=31536000",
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
		return new Response(null, {
			status: 301,
			headers: {
				location: url.toString(),
				"strict-transport-security": SECURITY_HEADERS["Strict-Transport-Security"] ?? "",
			},
		});
	}
	if (request.method !== "GET" && request.method !== "HEAD") {
		return plain(405, "Method not allowed", { Allow: "GET, HEAD" });
	}
	if (!isSafePath(url.pathname)) return plain(404, "Not found");

	const { app } = route;
	const path = url.pathname;
	const dashboard = isSpa(app);
	const asset =
		dashboard && path === CONFIG_SCRIPT_PATH
			? { response: configScript(env, hosts), path }
			: await serve(request, env, app, path);
	const nonce = crypto.randomUUID();
	const page =
		dashboard && request.method === "GET" ? injectConfig(asset.response, env, hosts, nonce) : asset.response;
	return withHeaders(page, app, asset.path, dashboard ? dashboardCsp(hosts.gateway, nonce) : SITE_CSP);
}

function isSpa(app: App): boolean {
	return app === "admin" || app === "user";
}

async function serve(request: Request, env: Env, app: App, path: string): Promise<ServedAsset> {
	if (isSpa(app)) {
		if (path === "/") return fetchAsset(request, env, app, "/index.html");
		const file = await fetchAsset(request, env, app, path);
		if (file.response.status !== 404) return file;
		// Unknown paths are client-side routes, but a missing script or image stays a 404.
		if (hasFileExtension(path) && !path.endsWith(".html")) return { response: plain(404, "Not found"), path };
		return fetchAsset(request, env, app, "/index.html");
	}

	// Static sites: try the path, then path.html, then path/index.html (like nginx try_files).
	const candidates = path.endsWith("/") ? [`${path}index.html`] : [path, `${path}.html`, `${path}/index.html`];
	for (const candidate of candidates) {
		const file = await fetchAsset(request, env, app, candidate);
		if (file.response.status !== 404) return file;
	}
	const page = await fetchAsset(new Request(request.url, { method: request.method }), env, app, "/404.html");
	return {
		response: page.response.ok
			? new Response(page.response.body, { status: 404, headers: page.response.headers })
			: plain(404, "Not found"),
		path: page.path,
	};
}

async function fetchAsset(request: Request, env: Env, app: App, path: string): Promise<ServedAsset> {
	// The assets binding redirects a name like @index.js to %40index.js, so ask for that form at once.
	const name = path
		.split("/")
		.map((part) => encodeURIComponent(decodeURIComponent(part)))
		.join("/");
	const assetRequest = new Request(new URL(`/${app}${name}`, request.url), request);
	if (isSpa(app) && path.endsWith(".html")) {
		// The upstream asset validators describe HTML before runtime config is injected.
		for (const header of ["if-none-match", "if-modified-since", "range", "if-range"]) {
			assetRequest.headers.delete(header);
		}
	}
	return { response: await env.ASSETS.fetch(assetRequest), path };
}

function injectConfig(response: Response, env: Env, hosts: NubeHosts, nonce: string): Response {
	if (!response.headers.get("content-type")?.includes("text/html")) return response;
	return new HTMLRewriter()
		.on("script", {
			element(script) {
				script.setAttribute("nonce", nonce);
			},
		})
		.on("head", {
			element(head) {
				head.prepend(
					`<link rel="preconnect" href="${hosts.gateway}" crossorigin="use-credentials"><script nonce="${nonce}">${configSource(env, hosts)}</script>`,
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

function withHeaders(response: Response, app: App, path: string, csp: string): Response {
	const out = new Response(response.body, response);
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) out.headers.set(name, value);
	out.headers.set("Content-Security-Policy", csp);
	if (isSpa(app) && path.endsWith(".html")) {
		for (const header of ["etag", "last-modified", "content-length"]) out.headers.delete(header);
	}
	if (response.status >= 400) out.headers.set("Cache-Control", "no-store");
	else if ([200, 206, 304].includes(response.status)) out.headers.set("Cache-Control", assetCachePolicy(app, path));

	return out;
}

function assetCachePolicy(app: App, path: string): string {
	const filename = path.slice(path.lastIndexOf("/") + 1);
	if (
		filename.endsWith(".html") ||
		filename.endsWith(".webmanifest") ||
		path === CONFIG_SCRIPT_PATH ||
		path === "/hashmap.json" ||
		["manifest.json", "sw.js", "service-worker.js"].includes(filename)
	) {
		return "no-cache";
	}
	if (
		(path.startsWith(BUILD_ASSET_PREFIXES[app]) && BUILD_HASH.test(filename)) ||
		(app === "admin" && ICON_CATALOG_PATH.test(path))
	) {
		return "public, max-age=31536000, immutable";
	}
	return "public, max-age=3600";
}

const COMMON_CSP = [
	"default-src 'self'",
	"style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
	"img-src 'self' data: blob: https:",
	// data: is for the small fonts Astro inlines into its stylesheets.
	"font-src 'self' data: https://fonts.gstatic.com",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
	"frame-ancestors 'none'",
];

/**
 * Home and docs. 'unsafe-inline' does not let any script run there: each page also carries a policy
 * naming its own scripts (scripts/script-hashes.mjs), and a script must pass both.
 */
const SITE_CSP = [
	...COMMON_CSP,
	"script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
	"connect-src 'self' https://cloudflareinsights.com",
].join("; ");

function dashboardCsp(gatewayUrl: string, nonce: string): string {
	return [
		...COMMON_CSP,
		`script-src 'self' 'nonce-${nonce}' https://static.cloudflareinsights.com`,
		`connect-src 'self' ${gatewayUrl} https://cloudflareinsights.com`,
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
	return new Response(body, {
		status,
		headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...headers },
	});
}
