import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflare()],
	// Only read .env/.dev.vars files from this Worker's folder, never the monorepo root's .env.local.
	envDir: import.meta.dirname,
	// The address the dashboards and the sign-in callbacks expect. The API answers CORS preflights
	// itself: Vite's own answer leaves out Access-Control-Allow-Credentials.
	server: { port: 8787, strictPort: true, cors: false },
	// Formatting and linting stay with the repo's Biome setup; tsc type-checks; Vite+ runs the tests.
});
