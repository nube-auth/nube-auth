import { defineConfig } from "@playwright/test";

const root = `${import.meta.dirname}/../../..`;
// The addresses and secrets of the running docker compose setup.
process.loadEnvFile(`${root}/.env`);

const desktop = { viewport: { width: 1280, height: 800 }, colorScheme: "dark" } as const;
const phone = { viewport: { width: 390, height: 844 }, colorScheme: "light" } as const;

export default defineConfig({
	globalSetup: "./seed.ts",
	fullyParallel: true,
	forbidOnly: !!process.env["CI"],
	reporter: "list",
	use: { contextOptions: { reducedMotion: "reduce" } },
	projects: [
		{ name: "desktop", use: desktop },
		{ name: "phone", use: phone },
		// Production serves the home page and docs from the Worker, which finds files in its own way.
		{ name: "cloudflare", testMatch: "sites.spec.ts", use: desktop },
	],
	webServer: {
		command:
			"pnpm exec turbo build --filter='@nube-auth/cf-web^...' && pnpm --filter @nube-auth/cf-web build && pnpm --filter @nube-auth/cf-web exec vp preview --port 8795",
		cwd: root,
		url: "http://docs.localhost:8795",
		timeout: 300_000,
		reuseExistingServer: !process.env["CI"],
	},
});
