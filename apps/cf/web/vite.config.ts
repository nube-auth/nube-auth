import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflare()],
	// Built by scripts/assemble-site.mjs from the four dashboard builds; becomes the Worker's static assets.
	publicDir: "site",
	// Only read .env/.dev.vars files from this Worker's folder, never the monorepo root's .env.local.
	envDir: import.meta.dirname,
});
