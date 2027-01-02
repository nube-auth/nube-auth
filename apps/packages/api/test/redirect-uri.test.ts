import { describe, expect, it } from "vitest";
import { checkRedirectUri, normalizeAppUri } from "../src/utils/redirect-uri.ts";

const registered = ["https://letscontinue.app/auth/callback", "https://app.example.com/auth/callback/"];
const production = { production: true };

describe("checkRedirectUri", () => {
	it("allows a registered URI, with any query the app adds", () => {
		expect(checkRedirectUri(registered, "https://letscontinue.app/auth/callback", production)).toEqual({
			ok: true,
		});
		expect(checkRedirectUri(registered, "https://letscontinue.app/auth/callback?state=abc", production)).toEqual({
			ok: true,
		});
		expect(
			checkRedirectUri(registered, "https://app.example.com/auth/callback/?next=/upgrade", production),
		).toEqual({
			ok: true,
		});
	});

	it("refuses anywhere else, so a sign-in code cannot be sent to an attacker", () => {
		for (const uri of [
			"https://attacker.example/auth/callback",
			"https://letscontinue.app.attacker.example/auth/callback",
			"https://letscontinue.app/elsewhere",
			"http://letscontinue.app/auth/callback",
			"https://letscontinue.app:8443/auth/callback",
			"/auth/callback",
			"//attacker.example/auth/callback",
			"javascript:alert(1)",
			"",
		]) {
			expect(checkRedirectUri(registered, uri, production)).toEqual({ ok: false, reason: "not_registered" });
		}
	});

	it("tells one app or extension from another", () => {
		const native = ["myapp://auth/callback", "chrome-extension://victimid/cb.html"];
		for (const uri of ["myapp://auth/callback?x=1", "chrome-extension://victimid/cb.html#top"]) {
			expect(checkRedirectUri(native, uri, production)).toEqual({ ok: true });
		}
		for (const uri of [
			"evil://auth/callback",
			"myapp://evil/callback",
			"chrome-extension://attackerid/cb.html",
			"chrome-extension://victimid/other.html",
			"null/callback",
		]) {
			expect(checkRedirectUri(native, uri, production)).toEqual({ ok: false, reason: "not_registered" });
		}
	});

	it("refuses everything for an app with nothing registered, except in development", () => {
		expect(checkRedirectUri([], "https://anything.example/cb", production)).toEqual({
			ok: false,
			reason: "none_registered",
		});
		expect(checkRedirectUri(null, "https://anything.example/cb", production)).toEqual({
			ok: false,
			reason: "none_registered",
		});
		expect(checkRedirectUri([], "https://anything.example/cb", { production: false })).toEqual({ ok: true });
	});

	it("still refuses an unregistered URI in development once the app has registered some", () => {
		expect(checkRedirectUri(registered, "https://attacker.example/", { production: false })).toEqual({
			ok: false,
			reason: "not_registered",
		});
	});
});

describe("normalizeAppUri", () => {
	it("keeps origin and path only", () => {
		expect(normalizeAppUri("https://letscontinue.app/auth/callback?state=x#y")).toBe(
			"https://letscontinue.app/auth/callback",
		);
		expect(normalizeAppUri("not a url")).toBe("not a url");
	});
});
