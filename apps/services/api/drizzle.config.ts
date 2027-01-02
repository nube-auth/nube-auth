import { defineConfig } from "drizzle-kit";

export default defineConfig({
	dialect: "postgresql",
	schema: "../../packages/api/src/runtime/node/schema.ts",
	out: "./migrations",
});
