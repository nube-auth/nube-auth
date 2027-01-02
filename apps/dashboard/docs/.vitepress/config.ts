import { existsSync } from "node:fs";
import { defineConfig } from "vitepress";
import { nubeHosts, rewriteHosts } from "../../../../scripts/nube-hosts.mjs";

const dev = process.env.NODE_ENV !== "production";
const hosts = nubeHosts(
	process.env.PUBLIC_NUBE_DOMAIN || process.env.NUBE_DOMAIN,
	process.env.PUBLIC_NUBE_ENV || process.env.NUBE_ENV || "production",
);
const envTag =
	(process.env.VITE_ENV_TAG || (dev ? "Local" : hosts.envTag)).replace(/[^a-zA-Z0-9 ._-]/g, "") || hosts.envTag;
const adminUrl = process.env.VITE_ADMIN_URL || (dev ? "http://localhost:5174" : hosts.admin);
const userUrl = process.env.VITE_USER_URL || (dev ? "http://localhost:5173" : hosts.user);
const homeUrl = process.env.VITE_HOME_URL || (dev ? "http://localhost:4321" : hosts.site);

export default defineConfig({
	title: "Nube Auth",
	description: "Authentication, session management, and licensing for modern applications",

	// Site config
	lang: "en-US",
	// Read from the git history, which a Docker build does not have.
	lastUpdated: existsSync(new URL("../../../../.git", import.meta.url)),
	cleanUrls: true,

	// Site metadata
	head: [
		["link", { rel: "icon", href: "/favicon.png" }],
		["meta", { name: "theme-color", content: "#f7f9fd", media: "(prefers-color-scheme: light)" }],
		["meta", { name: "theme-color", content: "#0d1220", media: "(prefers-color-scheme: dark)" }],
		["meta", { property: "og:type", content: "website" }],
		["meta", { property: "og:locale", content: "en" }],
		["meta", { property: "og:site_name", content: "Nube Auth Documentation" }],
		// Visitors to the live site have no use for its environment name.
		...(envTag === "Production"
			? []
			: [["style", {}, `:root { --env-tag-label: '${envTag}'; }`] as [string, Record<string, string>, string]]),
	],

	// Theme config
	themeConfig: {
		logo: "/logo.png",
		siteTitle: "Nube Auth",

		// Navigation
		nav: [
			{ text: "Docs", link: "/getting-started/introduction" },
			{ text: "API", link: "/api/rest" },
			{
				text: "Links",
				items: [
					{ text: "Admin Dashboard", link: adminUrl },
					{ text: "User Portal", link: userUrl },
					{ text: "Website", link: homeUrl },
				],
			},
		],

		// Sidebar structure
		sidebar: [
			{
				text: "Getting Started",
				items: [
					{ text: "Introduction", link: "/getting-started/introduction" },
					{ text: "Quick Start", link: "/getting-started/quickstart" },
					{ text: "Installation", link: "/getting-started/installation" },
					{ text: "Configuration", link: "/getting-started/configuration" },
				],
			},
			{
				text: "Dashboards",
				items: [
					{ text: "Overview", link: "/dashboards/overview" },
					{ text: "Admin Dashboard", link: "/dashboards/admin-dashboard" },
					{ text: "User Dashboard", link: "/dashboards/user-dashboard" },
				],
			},
			{
				text: "Integration",
				items: [
					{ text: "Integration Guide", link: "/integration/quickstart" },
					{ text: "Browser Extension", link: "/integration/browser-extension" },
				],
			},
			{
				text: "Authentication",
				items: [
					{ text: "Overview", link: "/authentication/overview" },
					{ text: "OAuth Providers", link: "/authentication/oauth-providers" },
					{ text: "Magic Links", link: "/authentication/magic-links" },
					{ text: "Security", link: "/security/overview" },
				],
			},
			{
				text: "Sessions",
				items: [
					{ text: "Overview", link: "/sessions/overview" },
					{ text: "Session Lifetime", link: "/sessions/token-refresh" },
				],
			},
			{
				text: "Licensing",
				items: [
					{ text: "Overview", link: "/licensing/overview" },
					{ text: "Plans & Tiers", link: "/licensing/plans" },
				],
			},
			{
				text: "API Reference",
				items: [
					{ text: "REST API", link: "/api/rest" },
					{ text: "Authentication", link: "/api/authentication" },
					{ text: "Sessions", link: "/api/sessions" },
				],
			},
			{
				text: "Self-Hosting",
				items: [
					{ text: "Docker", link: "/self-hosting/docker" },
					{ text: "Environment Variables", link: "/self-hosting/environment" },
				],
			},
		],

		// Social links
		socialLinks: [{ icon: "github", link: "https://github.com/nube-auth/nube-auth" }],

		// Edit link
		editLink: {
			pattern: "https://github.com/nube-auth/nube-auth/edit/trunk/apps/dashboard/docs/:path",
			text: "Edit this page on GitHub",
		},

		// Footer
		footer: {
			message: "Released under the MIT License.",
			copyright: "Copyright © 2026 Nube Auth",
		},

		notFound: {
			title: "Page not found",
			quote: "This page does not exist, or it has moved.",
			linkText: "Go to the first page",
			linkLabel: "Go to the first page",
		},

		// Search (local)
		search: {
			provider: "local",
			options: {
				detailedView: true,
			},
		},

		// Outline (table of contents)
		outline: {
			level: [2, 3],
			label: "On this page",
		},
	},

	// Vite config
	vite: {
		server: {
			port: 4322,
		},
		plugins: [
			{
				name: "nube-hosts",
				enforce: "pre",
				transform(code, id) {
					if (!id.endsWith(".md")) return null;
					if (dev) return null;
					return rewriteHosts(code, hosts);
				},
			},
		],
	},

	// Markdown config
	markdown: {
		theme: "github-dark-default",
	},
});
