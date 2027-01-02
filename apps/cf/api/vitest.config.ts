import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig(async () => {
	const migrations = await readD1Migrations(`${import.meta.dirname}/migrations`);
	return {
		envDir: import.meta.dirname,
		plugins: [
			cloudflareTest({
				config: true,
				miniflare: {
					// Fake values for tests only.
					bindings: {
						TEST_MIGRATIONS: migrations,
						// Not "development", which turns rate limits off.
						NODE_ENV: "test",
						EMAIL_API_BASE_URL: "https://email.test",
						EMAIL_API_KEY: "test-email-key",
						OTP_PEPPER: "test-pepper",
						SESSION_SECRET: "test-session-secret",
						GOOGLE_CLIENT_ID: "test-google-client",
						GOOGLE_CLIENT_SECRET: "test-google-secret",
						GITHUB_CLIENT_ID: "test-github-client",
						GITHUB_CLIENT_SECRET: "test-github-secret",
						PAYMENT_CONFIGS_KEY: "ab".repeat(32),
						STRIPE_SECRET_KEY: "sk_test_spike",
					},
				},
			}),
		],
		// This Worker's own tests, and the ones both runtimes must pass.
		test: {
			dir: `${import.meta.dirname}/../..`,
			include: ["cf/api/test/**/*.test.ts", "packages/api/test/**/*.test.ts"],
			setupFiles: ["./test/setup.ts"],
		},
	};
});
