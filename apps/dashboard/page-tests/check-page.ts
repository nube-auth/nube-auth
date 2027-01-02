import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Opens a page and checks that it loads, makes no failing request, fits the screen and is accessible. */
export async function checkPage(page: Page, url: string, expected?: RegExp): Promise<void> {
	const problems: string[] = [];
	const report = (problem: string) => {
		if (!expected?.test(problem)) problems.push(problem);
	};
	page.on("pageerror", (error) => report(`error: ${error.message}`));
	page.on("console", (message) => {
		// The response below says which address it was.
		if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) report(message.text());
	});
	page.on("response", (response) => {
		if (response.status() >= 400) report(`${response.status()} ${response.url()}`);
	});
	page.on("requestfailed", (request) => {
		// A page that moves on to another address cancels what it was loading.
		if (request.failure()?.errorText !== "net::ERR_ABORTED") report(`failed: ${request.url()}`);
	});

	await page.goto(url, { waitUntil: "networkidle" });
	await expect(page.locator("h1:visible")).toHaveCount(1);
	const tooWide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(tooWide, "pixels wider than the screen").toBeLessThanOrEqual(0);

	// VitePress names its search button "Search", without the shortcut shown in it.
	const { violations } = await new AxeBuilder({ page }).exclude(".DocSearch-Button").analyze();
	expect(violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.html).join(" ")}`)).toEqual([]);
	expect(problems).toEqual([]);
}
