import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { checkPage } from "./check-page.ts";
import type { Seed } from "./seed.ts";

const sites = { admin: process.env["ADMIN_DASHBOARD_URL"], user: process.env["USER_DASHBOARD_URL"] };
const seed = () => JSON.parse(process.env["PAGE_TEST_SEED"]!) as Seed;

for (const app of ["admin", "user"] as const) {
	// Read from the code, so a new page is tested without adding it here.
	const source = readFileSync(`${import.meta.dirname}/../${app}/src/App.tsx`, "utf8");
	const routes = [...source.matchAll(/<Route\s+path="([^"]+)"/g)].map((match) => match[1]!);
	if (routes.length < 5) throw new Error(`Found only ${routes.length} routes in the ${app} dashboard`);

	for (const route of routes) {
		test(`${app} ${route}`, async ({ page, context }) => {
			const { cookies, projectId, appId } = seed();
			await context.addCookies(
				Object.entries(cookies[app]).map(([name, value]) => ({ name, value, domain: "localhost", path: "/" })),
			);
			// "*" is the route for addresses that do not exist.
			const path =
				route === "*" ? "/no-such-page" : route.replace(":projectId", projectId).replace(":appId", appId);
			await checkPage(page, `${sites[app]}${path}`);
			await expect(page.locator("h1")).not.toHaveText(/^Sign in/);
		});
	}

	test(`${app} sign-in page`, async ({ page }) => {
		await checkPage(page, `${sites[app]}/`, /^401 /);
		await expect(page.locator("h1")).toHaveText(/^Sign in/);
	});
}
