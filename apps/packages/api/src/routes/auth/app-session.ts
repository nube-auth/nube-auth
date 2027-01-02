import { randomBytes } from "node:crypto";
import type { Context } from "hono";
import { EXCHANGE_CODE_TTL, TOKEN_BYTES } from "../../config/constants.ts";
import { sessionStore } from "../../platform/app-sessions.ts";
import { getClientIp } from "../../platform/client-info.ts";
import { putOneTimeCode } from "../../platform/one-time-codes.ts";

/** What an exchange code stands for. POST /v1/auth/token swaps it for the session token. */
export interface ExchangeCode {
	sessionToken: string;
	appId: string;
	/** S256 challenge (PKCE): only whoever started the sign-in can use the code. */
	codeChallenge?: string;
}

/** What every session records about the request that opened it. */
export const sessionOrigin = (c: Context) => ({
	createdAt: Date.now(),
	ipAddress: getClientIp(c) ?? "unknown",
	userAgent: c.req.header("user-agent") || "unknown",
});

/**
 * Opens a session in an app for someone who has just signed in, and a single-use code for its token.
 * The code can travel in a redirect; the token itself never should.
 */
export async function openAppSession(
	c: Context,
	params: {
		userId: string;
		coreSessionId: string;
		appId: string;
		ttlSeconds: number;
		deviceId?: string | undefined;
		codeChallenge?: string | undefined;
		codeTtlSeconds?: number;
	},
): Promise<{ sessionToken: string; exchangeCode: string }> {
	const sessionToken = randomBytes(TOKEN_BYTES).toString("hex");
	await sessionStore.setAppSession(sessionToken, params.userId, params.appId, params.ttlSeconds, {
		coreSessionId: params.coreSessionId,
		sessionType: "app",
		...sessionOrigin(c),
		...(params.deviceId ? { deviceId: params.deviceId } : {}),
	});

	const exchangeCode = randomBytes(TOKEN_BYTES).toString("hex");
	const payload: ExchangeCode = {
		sessionToken,
		appId: params.appId,
		...(params.codeChallenge ? { codeChallenge: params.codeChallenge } : {}),
	};
	await putOneTimeCode("exchange", exchangeCode, { ...payload }, params.codeTtlSeconds ?? EXCHANGE_CODE_TTL);
	return { sessionToken, exchangeCode };
}

/** Adds query parameters to an address, whether or not it already has some. */
export function withParams(address: string, params: Record<string, string>): string {
	const query = new URLSearchParams(params).toString();
	const [beforeHash, hash] = address.split("#", 2) as [string, string | undefined];
	return `${beforeHash}${beforeHash.includes("?") ? "&" : "?"}${query}${hash === undefined ? "" : `#${hash}`}`;
}
