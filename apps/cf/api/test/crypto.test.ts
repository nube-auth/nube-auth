import { generateOtp, generateToken, hashOtp, otpMatches, sha256Hex } from "@nube-auth/api/crypto.ts";
import { describe, expect, it } from "vite-plus/test";

describe("crypto helpers", () => {
	it("makes 6-digit codes", () => {
		for (let i = 0; i < 200; i++) expect(generateOtp()).toMatch(/^\d{6}$/);
	});

	it("checks a code against its hash, bound to the email and the pepper", async () => {
		const hash = await hashOtp("pepper", "a@example.com", "123456");
		expect(hash).toMatch(/^[0-9a-f]{64}$/);
		expect(await otpMatches("pepper", "a@example.com", "123456", hash)).toBe(true);
		expect(await otpMatches("pepper", "a@example.com", "123457", hash)).toBe(false);
		expect(await otpMatches("pepper", "b@example.com", "123456", hash)).toBe(false);
		expect(await otpMatches("other-pepper", "a@example.com", "123456", hash)).toBe(false);
		expect(await otpMatches("pepper", "a@example.com", "123456", "not-hex")).toBe(false);
	});

	it("makes 256-bit url-safe tokens and hex SHA-256 digests", async () => {
		const token = generateToken();
		expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(generateToken()).not.toBe(token);
		expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
	});
});
