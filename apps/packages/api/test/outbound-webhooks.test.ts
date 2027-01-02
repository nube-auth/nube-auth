import { createHmac } from "node:crypto";
import { id } from "@nube-auth/shared";
import { assertSafeOutboundUrl } from "@nube-auth/shared/outbound-url";
import { eq, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { outboundDeps } from "#runtime/outbound.ts";
import { app_webhooks, outbound_webhook_logs } from "#runtime/schema.ts";
import { queued, runDueJobs, startJob } from "#test/harness.ts";
import { sealSecret } from "../src/db/secret-box.ts";
import { seedApp } from "./gateway-helpers.ts";
import { db } from "./helpers.ts";

afterEach(() => vi.restoreAllMocks());

interface Posted {
	url: string;
	headers: Headers;
	body: string;
}

/** Endpoints answer with the status `answer` gives for their URL; every POST is recorded. */
function fakeNetwork(answer: (url: string) => number) {
	const posted: Posted[] = [];
	vi.spyOn(outboundDeps, "lookup").mockImplementation((async () => [
		{ address: "93.184.216.34", family: 4 },
	]) as unknown as typeof outboundDeps.lookup);
	vi.spyOn(outboundDeps, "fetch").mockImplementation(async (url, init) => {
		posted.push({ url, headers: new Headers(init.headers), body: String(init.body) });
		return new Response("ok", { status: answer(url) });
	});
	return posted;
}

async function addWebhook(appId: number, url: string, events: string[], secret: string, isActive = true) {
	const [row] = await db()
		.insert(app_webhooks)
		.values({
			public_id: id.appWebhook(),
			app_id: appId,
			url,
			secret_enc: sealSecret(secret),
			events,
			is_active: isActive,
		})
		.returning();
	return row!;
}

/** Runs the fan-out job, then waits for the deliveries it started in the background. */
async function fanOut(appId: number, event: string, payloadId: string) {
	await startJob({
		type: "webhook.outbound",
		payload: { appId, event, payload: { id: payloadId, event, data: { userId: "USR0test00001" } } },
	});
	const deliveries = async () =>
		(await queued("webhook.deliver")).filter(
			(job) => (job.payload as { payload: { id: string } }).payload.id === payloadId,
		);
	await vi.waitFor(
		async () => {
			const jobs = await deliveries();
			expect(jobs.every((job) => job.attempts > 0 && job.status !== "running")).toBe(true);
		},
		{ timeout: 3000, interval: 20 },
	);
	return deliveries;
}

describe("outbound webhooks", () => {
	it("delivers to each subscribed endpoint, signed, and retries only the one that failed", async () => {
		const app = await seedApp();
		const a = await addWebhook(app.id, "https://a.example.test/hook", ["user.registered"], "secret-a");
		const b = await addWebhook(app.id, "https://b.example.test/hook", ["*"], "secret-b");
		await addWebhook(app.id, "https://c.example.test/hook", ["license.upgraded"], "secret-c");
		await addWebhook(app.id, "https://d.example.test/hook", ["*"], "secret-d", false);

		let bStatus = 500;
		const posted = fakeNetwork((url) => (url.startsWith("https://b.") ? bStatus : 200));

		const deliveries = await fanOut(app.id, "user.registered", "OWL0payload01");
		expect((await deliveries()).length).toBe(2);
		expect(posted.map((p) => new URL(p.url).hostname).sort()).toEqual(["a.example.test", "b.example.test"]);

		const toA = posted.find((p) => p.url.startsWith("https://a."))!;
		const expected = createHmac("sha256", "secret-a").update(toA.body).digest("hex");
		expect(toA.headers.get("x-nube-signature")).toBe(`sha256=${expected}`);
		expect(toA.headers.get("x-nube-event")).toBe("user.registered");

		// The retry goes to b only.
		bStatus = 200;
		await runDueJobs(60 * 60_000);
		expect(posted.filter((p) => p.url.startsWith("https://a."))).toHaveLength(1);
		expect(posted.filter((p) => p.url.startsWith("https://b."))).toHaveLength(2);

		const logs = await db()
			.select()
			.from(outbound_webhook_logs)
			.where(inArray(outbound_webhook_logs.webhook_id, [a.id, b.id]));
		const summary = logs.map((l) => `${l.webhook_id === a.id ? "a" : "b"}:${l.status}:${l.attempt}`).sort();
		expect(summary).toEqual(["a:success:1", "b:failed:1", "b:success:2"]);
		expect((await deliveries()).map((job) => job.status)).toEqual(["done", "done"]);
	});

	it("does not queue a second delivery when the fan-out runs again", async () => {
		const app = await seedApp();
		await addWebhook(app.id, "https://a.example.test/hook", ["*"], "secret-a");
		const posted = fakeNetwork(() => 200);
		await fanOut(app.id, "session.created", "OWL0payload02");
		const deliveries = await fanOut(app.id, "session.created", "OWL0payload02");
		expect(await deliveries()).toHaveLength(1);
		expect(posted).toHaveLength(1);
	});

	it("refuses endpoints that resolve to private addresses", async () => {
		const app = await seedApp();
		const hook = await addWebhook(app.id, "https://internal.example.test/hook", ["*"], "secret-a");
		vi.spyOn(outboundDeps, "lookup").mockImplementation((async () => [
			{ address: "10.0.0.5", family: 4 },
		]) as unknown as typeof outboundDeps.lookup);
		const fetchSpy = vi.spyOn(outboundDeps, "fetch");

		await fanOut(app.id, "user.registered", "OWL0payload03");
		expect(fetchSpy).not.toHaveBeenCalled();
		const [log] = await db()
			.select()
			.from(outbound_webhook_logs)
			.where(eq(outbound_webhook_logs.webhook_id, hook.id));
		expect(log?.status).toBe("failed");
		expect(log?.error_message).toMatch(/blocked address/);
	});

	it.each(["127.0.0.1", "[::1]", "[::ffff:10.0.0.5]", "[::7f00:1]", "198.18.0.1", "192.0.0.8", "224.0.0.1"])(
		"refuses the private address %s",
		async (host) => {
			await expect(assertSafeOutboundUrl(`https://${host}/hook`)).rejects.toThrow();
		},
	);

	it.each(["192.0.78.9", "198.20.0.1", "[2606:4700::1111]"])("allows the public address %s", async (host) => {
		await expect(assertSafeOutboundUrl(`https://${host}/hook`)).resolves.toBeInstanceOf(URL);
	});

	it("stops reading an endpoint's answer once it has enough for the log", async () => {
		const app = await seedApp();
		const hook = await addWebhook(app.id, "https://endless.example.test/hook", ["*"], "secret-a");
		fakeNetwork(() => 200);
		let chunks = 0;
		vi.spyOn(outboundDeps, "fetch").mockImplementation(
			async () =>
				new Response(
					new ReadableStream({
						pull(controller) {
							chunks++;
							controller.enqueue(new TextEncoder().encode("x".repeat(600)));
						},
					}),
				),
		);
		await fanOut(app.id, "user.registered", "OWL0payload04");
		const [log] = await db()
			.select()
			.from(outbound_webhook_logs)
			.where(eq(outbound_webhook_logs.webhook_id, hook.id));
		expect(log?.status).toBe("success");
		expect(log?.response_body).toHaveLength(1024);
		expect(chunks).toBeLessThan(10);
	});
});
