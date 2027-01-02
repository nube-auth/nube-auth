import { defineConfig } from "vite-plus";

// These need a Postgres and a Redis they may empty: see "Tests" in README.md.
export default defineConfig({
	test: {
		// This server's own tests, and the ones both runtimes must pass.
		dir: `${import.meta.dirname}/../..`,
		include: ["services/api/test/**/*.test.ts", "packages/api/test/**/*.test.ts"],
		setupFiles: ["./test/setup.ts"],
		// Every file empties the database first, so one at a time.
		fileParallelism: false,
		env: {
			DATABASE_URL: process.env["TEST_DATABASE_URL"] ?? "postgres://nube:nube@127.0.0.1:15432/nube_test",
			REDIS_URL: process.env["TEST_REDIS_URL"] ?? "redis://127.0.0.1:16379/1",
			// The shared tests name their caller in this header.
			CLIENT_IP_HEADER: "cf-connecting-ip",
			// Not "development", which turns rate limits off.
			NODE_ENV: "test",
			GATEWAY_PUBLIC_URL: "http://localhost:8787",
			EMAIL_API_BASE_URL: "https://email.test",
			EMAIL_API_KEY: "test-email-key",
			OTP_PEPPER: "test-pepper",
			SESSION_SECRET: "test-session-secret",
			GOOGLE_CLIENT_ID: "test-google-client",
			GOOGLE_CLIENT_SECRET: "test-google-secret",
			GITHUB_CLIENT_ID: "test-github-client",
			GITHUB_CLIENT_SECRET: "test-github-secret",
			PAYMENT_CONFIGS_KEY: "ab".repeat(32),
		},
	},
});
