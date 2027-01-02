const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
	return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
	if (!/^(?:[0-9a-f]{2})+$/.test(hex)) return null;
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}

/** Uniform 6-digit code (rejection sampling avoids modulo bias). */
export function generateOtp(): string {
	const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
	const buf = new Uint32Array(1);
	for (;;) {
		crypto.getRandomValues(buf);
		const n = buf[0] as number;
		if (n < limit) return String(n % 1_000_000).padStart(6, "0");
	}
}

function otpKey(pepper: string): Promise<CryptoKey> {
	return crypto.subtle.importKey("raw", encoder.encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, [
		"sign",
		"verify",
	]);
}

/**
 * Keyed hash of an OTP, bound to the email it was sent to.
 *
 * A 6-digit code has only 10^6 values, so slow hashing (the old 100k-round PBKDF2) adds no real
 * protection: all codes can be tried offline in hours. The secret pepper, which is not stored in
 * the database, stops offline guessing from a leaked copy; attempt limits and expiry stop online
 * guessing. It is also about 700 times cheaper in CPU.
 */
export async function hashOtp(pepper: string, email: string, otp: string): Promise<string> {
	const signature = await crypto.subtle.sign("HMAC", await otpKey(pepper), encoder.encode(`${email}\n${otp}`));
	return toHex(signature);
}

/** Constant-time check (HMAC verify) of a presented OTP against the stored hash. */
export async function otpMatches(pepper: string, email: string, otp: string, storedHex: string): Promise<boolean> {
	const expected = fromHex(storedHex);
	if (!expected) return false;
	return crypto.subtle.verify("HMAC", await otpKey(pepper), expected, encoder.encode(`${email}\n${otp}`));
}

/** 256-bit random token, base64url. */
export function generateToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
}

export async function sha256Hex(value: string): Promise<string> {
	return toHex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
