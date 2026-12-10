import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	envDir: import.meta.dirname,
	plugins: [cloudflareTest({ config: true })],
});
