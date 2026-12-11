import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { handle, routeHost } from "../src/router.ts";

// A stand-in for the assets binding with htmlHandling "none": exact paths only.
const FILES: Record<string, string> = {
	"/home/index.html": "<html><head><title>home</title></head><body>home page</body></html>",
	"/home/pricing/index.html": "<html><head></head><body>pricing page</body></html>",
	"/home/404.html": "<html><head></head><body>home not found</body></html>",
	"/home/_astro/app.abc123.js": "console.log('home')",
	"/admin/index.html": "<!doctype html><html><head><title>admin</title></head><body>admin app</body></html>",
	"/admin/assets/index-abc123.js": "console.log('admin')",
	"/user/index.html": "<!doctype html><html><head><title>user</title></head><body>user app</body></html>",
	"/user/secret-looking.txt": "user file",
	"/docs/index.html": "<html><head></head><body>docs home</body></html>",
	"/docs/getting-started/introduction.html": "<html><head></head><body>introduction</body></html>",
	"/docs/404.html": "<html><head></head><body>docs not found</body></html>",
};

function contentType(path: string): string {
	if (path.endsWith(".html")) return "text/html; charset=utf-8";
	if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
	return "text/plain; charset=utf-8";
}

function makeEnv() {
	const requested: string[] = [];
	const ASSETS = {
		async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
			const request = new Request(input, init);
			const path = decodeURIComponent(new URL(request.url).pathname);
			requested.push(path);
			const body = FILES[path];
			if (body === undefined) return new Response("missing", { status: 404 });
			return new Response(request.method === "HEAD" ? null : body, {
				headers: { "content-type": contentType(path) },
			});
		},
	} as unknown as Fetcher;
	return { env: { ...env, ASSETS } as Env, requested };
}

async function get(url: string, init?: RequestInit) {
	const { env: testEnv, requested } = makeEnv();
	const response = await handle(new Request(url, init), testEnv);
	return { response, body: await response.text(), requested };
}

describe("routeHost", () => {
	it.each([
		["www.nubeauth.com", { kind: "app", app: "home" }],
		["home.nubeauth.com", { kind: "app", app: "home" }],
		["manage.nubeauth.com", { kind: "app", app: "admin" }],
		["MANAGE.NubeAuth.com", { kind: "app", app: "admin" }],
		["me.nubeauth.com", { kind: "app", app: "user" }],
		["docs.nubeauth.com", { kind: "app", app: "docs" }],
		["nubeauth.com", { kind: "redirect", host: "www.nubeauth.com" }],
		["admin.nubeauth.com", { kind: "redirect", host: "manage.nubeauth.com" }],
		["user.nubeauth.com", { kind: "redirect", host: "me.nubeauth.com" }],
		["documents.nubeauth.com", { kind: "redirect", host: "docs.nubeauth.com" }],
		["manage.localhost", { kind: "app", app: "admin" }],
		["localhost", { kind: "redirect", host: "www.localhost" }],
		["api.nubeauth.com", { kind: "unknown" }],
		["evilnubeauth.com", { kind: "unknown" }],
		["manage.nubeauth.com.evil.example", { kind: "unknown" }],
		["constructor.nubeauth.com", { kind: "unknown" }],
	])("%s", (host, expected) => {
		expect(routeHost(host, "nubeauth.com")).toEqual(expected);
	});

	it("maps only the canonical staging frontend hostnames", () => {
		for (const [name, app] of [
			["s-home", "home"],
			["s-manage", "admin"],
			["s-me", "user"],
			["s-docs", "docs"],
		]) {
			expect(routeHost(`${name}.nubeauth.com`, "nubeauth.com", true)).toEqual({ kind: "app", app });
		}
		expect(routeHost("manage-cf.nubeauth.com", "nubeauth.com", true)).toEqual({ kind: "unknown" });
		expect(routeHost("manage.nubeauth.com", "nubeauth.com", true)).toEqual({ kind: "unknown" });
		expect(routeHost("s-api.nubeauth.com", "nubeauth.com", true)).toEqual({ kind: "unknown" });
	});
});

describe("web worker", () => {
	it("points staging dashboards and their CSP at the canonical staging hosts", async () => {
		const { env: testEnv } = makeEnv();
		const stagingEnv: Env = { ...testEnv, DEPLOYMENT: "staging" };
		const site = "https://s-manage.nubeauth.com";
		const page = await handle(new Request(`${site}/login`), stagingEnv);
		expect(page.headers.get("content-security-policy")).toContain("https://s-api.nubeauth.com");
		expect(await page.text()).toContain('"gatewayUrl":"https://s-api.nubeauth.com"');
		const config = await handle(new Request(`${site}/__config.js`), stagingEnv);
		const script = await config.text();
		expect(script).toContain('"gatewayUrl":"https://s-api.nubeauth.com"');
		expect(script).toContain('"homeUrl":"https://s-home.nubeauth.com"');
		expect(script).toContain('"docsUrl":"https://s-docs.nubeauth.com"');
	});

	it("redirects legacy and bare hosts, keeping path and query", async () => {
		const legacy = await get("https://admin.nubeauth.com/apps/42?tab=keys");
		expect(legacy.response.status).toBe(301);
		expect(legacy.response.headers.get("location")).toBe("https://manage.nubeauth.com/apps/42?tab=keys");

		const apex = await get("https://nubeauth.com/pricing");
		expect(apex.response.status).toBe(301);
		expect(apex.response.headers.get("location")).toBe("https://www.nubeauth.com/pricing");
	});

	it("serves the admin SPA for deep links, with the config script first in <head>", async () => {
		const { response, body } = await get("https://manage.nubeauth.com/apps/42/settings");
		expect(response.status).toBe(200);
		expect(body).toContain('<head><link rel="preconnect" href="https://api.nubeauth.com"');
		expect(body).toContain('<script>window.__NUBAUTH_CONFIG__={"gatewayUrl":"https://api.nubeauth.com"');
		expect(body).not.toContain('src="/__config.js"');
		expect(body).toContain("admin app");
		expect(response.headers.get("content-security-policy")).toContain(
			"connect-src 'self' https://api.nubeauth.com https://cloudflareinsights.com",
		);
		expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
		expect(response.headers.get("x-frame-options")).toBe("DENY");
	});

	it("serves user SPA files from the user folder only", async () => {
		const index = await get("https://me.nubeauth.com/");
		expect(index.body).toContain("user app");
		expect(index.requested).toEqual(["/user/index.html"]);
	});

	it("caches hashed SPA files for a year, and 404s missing ones instead of returning HTML", async () => {
		const hit = await get("https://manage.nubeauth.com/assets/index-abc123.js");
		expect(hit.response.status).toBe(200);
		expect(hit.response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
		expect(hit.body).toBe("console.log('admin')");

		const miss = await get("https://manage.nubeauth.com/assets/index-gone.js");
		expect(miss.response.status).toBe(404);
		expect(miss.response.headers.get("cache-control")).toBeNull();
		expect(miss.body).not.toContain("<html");
	});

	it("serves runtime config on the dashboard hosts only", async () => {
		const { response, body } = await get("https://manage.nubeauth.com/__config.js");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
		expect(response.headers.get("cache-control")).toBe("no-cache");
		const prefix = "window.__NUBAUTH_CONFIG__=";
		expect(body.startsWith(prefix)).toBe(true);
		expect(JSON.parse(body.slice(prefix.length).trim().replace(/;$/, ""))).toEqual({
			gatewayUrl: "https://api.nubeauth.com",
			homeUrl: "https://www.nubeauth.com",
			docsUrl: "https://docs.nubeauth.com",
			envTag: "Production",
			cookieNamespace: "",
		});

		const home = await get("https://www.nubeauth.com/__config.js");
		expect(home.response.status).toBe(404);
	});

	it("resolves clean URLs on the static sites like nginx try_files", async () => {
		expect((await get("https://www.nubeauth.com/")).body).toContain("home page");
		expect((await get("https://www.nubeauth.com/pricing")).body).toContain("pricing page");
		expect((await get("https://www.nubeauth.com/pricing/")).body).toContain("pricing page");
		expect((await get("https://docs.nubeauth.com/getting-started/introduction")).body).toContain("introduction");
	});

	it("returns each static site's own 404 page with a 404 status", async () => {
		const home = await get("https://home.nubeauth.com/nope");
		expect(home.response.status).toBe(404);
		expect(home.body).toContain("home not found");
		expect(home.response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(home.response.headers.get("content-security-policy")).toBeNull();

		const docs = await get("https://docs.nubeauth.com/nope");
		expect(docs.response.status).toBe(404);
		expect(docs.body).toContain("docs not found");
	});

	it("caches Astro's hashed files for a year", async () => {
		const { response } = await get("https://www.nubeauth.com/_astro/app.abc123.js");
		expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
	});

	it("does not let encoded dot segments reach another app's folder", async () => {
		for (const path of ["/..%2fuser/secret-looking.txt", "/%2e%2e%2fuser/secret-looking.txt", "/a/..%5cuser"]) {
			const { response, requested } = await get(`https://manage.nubeauth.com${path}`);
			expect(response.status).toBe(404);
			expect(requested).toEqual([]);
		}
	});

	it("only answers GET and HEAD", async () => {
		const post = await get("https://manage.nubeauth.com/", { method: "POST", body: "x" });
		expect(post.response.status).toBe(405);
		expect(post.response.headers.get("allow")).toBe("GET, HEAD");

		const head = await get("https://manage.nubeauth.com/apps", { method: "HEAD" });
		expect(head.response.status).toBe(200);
		expect(head.body).toBe("");
	});

	it("404s hosts it does not serve", async () => {
		expect((await get("https://api.nubeauth.com/health")).response.status).toBe(404);
		expect((await get("https://example.com/")).response.status).toBe(404);
	});
});
