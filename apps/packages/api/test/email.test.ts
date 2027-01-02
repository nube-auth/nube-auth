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
