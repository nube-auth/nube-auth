import { globSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { checkPage } from "./check-page.ts";

/** An address on the home page or docs, on nginx or on the Worker. */
function address(site: "home" | "docs", path: string): string {
	if (test.info().project.name === "cloudflare") return `http://${site}.localhost:8795${path}`;
	return `${process.env[site === "home" ? "HOME_URL" : "DOCS_URL"]}${path}`;
}

const pages = {
	home: globSync("**/*.astro", { cwd: `${import.meta.dirname}/../home/src/pages` }),
	docs: globSync("**/*.md", { cwd: `${import.meta.dirname}/../docs`, exclude: ["node_modules"] }),
};

for (const site of ["home", "docs"] as const) {
	for (const file of pages[site]) {
		const path = `/${file.replace(/\.(astro|md)$/, "").replace(/^index$/, "")}`;
		if (path === "/404") continue;
		test(`${site} ${path}`, ({ page }) => checkPage(page, address(site, path)));
	}
	test(`${site} says when a page does not exist`, async ({ page }) => {
		await checkPage(page, address(site, "/no-such-page"), /^404 .*\/no-such-page$/);
	});
}

test("docs search finds a page", async ({ page }) => {
	await page.goto(address("docs", "/"), { waitUntil: "networkidle" });
	await page.keyboard.press("ControlOrMeta+k");
	await page.locator("#localsearch-input").fill("environment variables");
	await page.locator(".VPLocalSearchBox .result", { hasText: "Environment Variables" }).first().click();
	await expect(page).toHaveURL(/\/self-hosting\/environment/);
});
