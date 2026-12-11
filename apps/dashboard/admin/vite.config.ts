import path from "node:path";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { entityIconAssets } from "./scripts/entity-icon-assets";

export default defineConfig({
	plugins: [
		entityIconAssets(),
		react(),
		tailwind({
			content: ["./src/**/*.{js,ts,jsx,tsx}", "../../packages/components/src/**/*.{js,ts,jsx,tsx}"],
		}),
	],
	resolve: {
		alias: {
			// Utilities
			"@/lib": path.resolve(__dirname, "./src/lib"),
			// Nube Auth packages
			"@nube-auth/react": path.resolve(__dirname, "../../packages/react/dist/index.js"),
			"@nube-auth/client": path.resolve(__dirname, "../../packages/client/dist/index.js"),
			"@nube-auth/shared": path.resolve(__dirname, "../../packages/shared/src/index.ts"),
			"@pingpong-js/fetch": path.resolve(__dirname, "../browser-pingpong.ts"),
			"@nube-auth/cache": path.resolve(__dirname, "../../packages/cache/dist/index.js"),
			"@nube-auth/db": path.resolve(__dirname, "../../packages/db/dist/index.js"),
			"@nube-auth/queue": path.resolve(__dirname, "../../packages/queue/dist/index.js"),
		},
	},
	server: {
		port: 5174,
		host: true,
		allowedHosts: ["localhost"],
		proxy: {
			"/api": {
				target: "http://localhost:3004",
				changeOrigin: true,
				rewrite: (path) => path.replace(/^\/api/, "/v1"),
			},
		},
	},
	define: {
		"import.meta.env.VITE_GATEWAY_URL": JSON.stringify(process.env.VITE_GATEWAY_URL || "http://localhost:3004"),
		"import.meta.env.VITE_HOME_URL": JSON.stringify(process.env.VITE_HOME_URL || "http://localhost:4321"),
		"import.meta.env.VITE_DOCS_URL": JSON.stringify(process.env.VITE_DOCS_URL || "http://localhost:4322"),
		"import.meta.env.VITE_COOKIE_NAMESPACE": JSON.stringify(process.env.VITE_COOKIE_NAMESPACE || ""),
	},
});
