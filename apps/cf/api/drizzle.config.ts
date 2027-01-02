import { defineConfig } from "drizzle-kit";

export default defineConfig({
	dialect: "sqlite",
	schema: "../../packages/api/src/runtime/cloudflare/schema.ts",
	out: "./migrations",
});
