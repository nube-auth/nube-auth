import { defineConfig } from "tsdown";

export default defineConfig({
	entry: ["src/server.ts", "src/worker.ts", "src/migrate.ts"],
	format: "esm",
	platform: "node",
	target: "node24",
	dts: false,
	// Everything goes into the bundle, so the image needs no node_modules.
	deps: { alwaysBundle: [/.*/] },
	fixedExtension: false,
});
