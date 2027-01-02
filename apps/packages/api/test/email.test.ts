import { afterEach, expect, it } from "vite-plus/test";
import { env } from "../src/config/env.ts";
import { sendTemplateEmail } from "../src/email.ts";
import { mockEmailApi, uniqueEmail } from "./helpers.ts";

const configured = env.EMAIL_FROM;
let restore = () => {};
afterEach(() => {
	env.EMAIL_FROM = configured;
	restore();
});

it.each([
	["Nube Auth <noreply@nubeauth.com>", { from: "noreply@nubeauth.com", fromName: "Nube Auth" }],
	["noreply@nubeauth.com", { from: "noreply@nubeauth.com" }],
])("sends from %s as an address the Email API accepts", async (sender, expected) => {
	const api = mockEmailApi();
	restore = api.restore;
	env.EMAIL_FROM = sender;
	const to = uniqueEmail("sender");
	await sendTemplateEmail({ to, templateSlug: "email-verify", variables: { code: "123456" } });
	expect(api.sent[0]!.body).toEqual({ ...expected, to, templateSlug: "email-verify", variables: { code: "123456" } });
});

it.each([
	["Nube Auth <noreply@nubeauth.com>", "LeMock", "LeMock via Nube Auth"],
	["noreply@nubeauth.com", "LeMock", "LeMock"],
	["Nube Auth <noreply@nubeauth.com>", "Nube Auth", "Nube Auth"],
	["Nube Auth <noreply@nubeauth.com>", 'Le\u202eMock\r\n <ceo@bank.com> "', "LeMock ceobank.com via Nube Auth"],
	["Nube Auth <noreply@nubeauth.com>", "<>", "Nube Auth"],
	["Nube Auth <noreply@nubeauth.com>", "é".repeat(80), `${"é".repeat(50)} via Nube Auth`],
])("from %s for the app %j is %s", async (configuredSender, sentFor, fromName) => {
	const api = mockEmailApi();
	restore = api.restore;
	env.EMAIL_FROM = configuredSender;
	await sendTemplateEmail({ to: uniqueEmail("app"), templateSlug: "welcome", sentFor, variables: {} });
	expect(api.sent[0]!.body).toMatchObject({ from: "noreply@nubeauth.com", fromName });
	expect(api.sent[0]!.body).not.toHaveProperty("sentFor");
});
