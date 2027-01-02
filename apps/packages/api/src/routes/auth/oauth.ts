import { randomBytes } from "node:crypto";
import { createSessionCookie } from "@nube-auth/auth";
import { createId, type SessionEntitlements, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import {
	ADMIN_INACTIVITY_TIMEOUT,
	ADMIN_SESSION_TTL,
	CHECKOUT_EXCHANGE_CODE_TTL,
	EXCHANGE_CODE_TTL,
	TOKEN_BYTES,
} from "../../config/constants.ts";
import { env } from "../../config/env.ts";
import { appQueries, getDb } from "../../db/index.ts";
import { sessionStore } from "../../platform/app-sessions.ts";
import { createLogger } from "../../platform/logger.ts";
import { putOneTimeCode, takeOneTimeCode } from "../../platform/one-time-codes.ts";
import {
	ADMIN_SESSION_COOKIE,
	CSRF_TOKEN_COOKIE,
	OAUTH_NONCE_COOKIE,
	USER_SESSION_COOKIE,
} from "../../utils/cookieNames.ts";
import { checkRedirectUri, NO_REDIRECT_URIS_MESSAGE } from "../../utils/redirect-uri.ts";
import { startCheckout } from "../payment/checkout.ts";
import { openAppSession, sessionOrigin, withParams } from "./app-session.ts";
import {
	buildAdminEntitlements,
	isProvider,
	type Provider,
	providerAdapter,
	providerCallbackUrl,
	signInWithProvider,
} from "./provider-sign-in.ts";
import { inferAudience } from "./shared.ts";

const log = createLogger("oauth");

export const oauthRoutes = new Hono();

type Audience = "user" | "admin" | "app";

/**
 * A sign-in under way. It is stored here under a random, single-use state; only the state travels
 * through the provider, so nothing in it can be changed on the way.
 */
interface SignInState {
	provider: Provider;
	audience: Audience;
	/** An app's registered address, or a path on the dashboard. */
	returnTo: string;
	/** Also kept in a cookie: whoever finishes the sign-in must be the browser that started it. */
	nonce: string;
	appId?: string;
	deviceId?: string;
	codeChallenge?: string;
	priceId?: string;
	promoCode?: string;
	/** Project team invitation. */
	invite?: string;
}

const secureCookies = env.NODE_ENV === "production" || env.GATEWAY_PUBLIC_URL.startsWith("https://");
/** Localhost gets a host-only cookie, which works across ports. */
const cookieDomain = env.COOKIE_DOMAIN && env.COOKIE_DOMAIN !== "localhost" ? { domain: env.COOKIE_DOMAIN } : {};

function setNonceCookie(c: Context, value: string, maxAge: number) {
	setCookie(c, OAUTH_NONCE_COOKIE, value, {
		httpOnly: true,
		secure: secureCookies,
		sameSite: "Lax",
		path: "/",
		maxAge,
		...cookieDomain,
	});
}

const dashboardUrl = (audience: Audience) => (audience === "admin" ? env.ADMIN_DASHBOARD_URL : env.USER_DASHBOARD_URL);

/** Why an app may not receive a code at this address, or null if it may. */
function rejectReturnTo(app: Awaited<ReturnType<typeof appQueries.findByPublicId>>, appId: string, returnTo: string) {
	if (!app) return { status: 400 as const, error: "Unknown app_id" };
	const check = checkRedirectUri(app.redirect_uris, returnTo, { production: env.NODE_ENV === "production" });
	if (check.ok) return null;
	log.warn({ returnTo, appId, reason: check.reason }, "return_to rejected");
	return check.reason === "none_registered"
		? { status: 403 as const, error: NO_REDIRECT_URIS_MESSAGE }
		: { status: 400 as const, error: "return_to URI is not registered for this app_id" };
}

/**
 * GET /v1/auth/start
 * Sends the browser to the provider. `audience` says what the sign-in is for: a dashboard, or an app.
 */
oauthRoutes.get("/start", async (c: Context) => {
	const provider = c.req.query("provider") || "google";
	const returnTo = c.req.query("return_to") || "/";
	const appId = c.req.query("app_id");
	const audience: Audience = c.req.query("audience") === "app" ? "app" : inferAudience(c);

	if (!isProvider(provider)) return c.json({ error: "Invalid provider" }, 400);
	if (audience === "app" && !appId) {
		return c.json({ error: "app_id is required when audience is 'app'" }, 400);
	}
	// Only S256 is accepted: plain or an unknown method would weaken the check silently.
	const codeChallenge = c.req.query("code_challenge");
	const challengeMethod = c.req.query("code_challenge_method");
	if (codeChallenge && challengeMethod && challengeMethod !== "S256") {
		return c.json({ error: "unsupported_code_challenge_method", message: "Only S256 is supported" }, 400);
	}

	try {
		if (audience === "app" && appId) {
			const app = await appQueries.findByPublicId(getDb(), appId);
			const rejected = rejectReturnTo(app, appId, returnTo);
			if (rejected) return c.json({ error: rejected.error }, rejected.status);
			if (!app?.enabled_providers.includes(provider)) {
				return c.redirect(withParams(returnTo, { error: "provider_not_enabled" }));
			}
		}

		const optional = {
			appId,
			codeChallenge,
			deviceId: c.req.query("device_id"), // macOS native app: IOPlatformUUID
			// With a price, the browser goes on to checkout before it returns to the app.
			priceId: c.req.query("price_id"),
			promoCode: c.req.query("promo_code"),
			invite: c.req.query("invite"),
		};
		const nonce = randomBytes(16).toString("hex");
		const signIn: SignInState = {
			provider,
			audience,
			returnTo,
			nonce,
			...Object.fromEntries(Object.entries(optional).filter(([, value]) => value)),
		};
		const state = createId("authCode") + randomBytes(16).toString("hex");
		await putOneTimeCode("oauth_state", state, { ...signIn }, env.OAUTH_STATE_TTL_SECONDS);
		setNonceCookie(c, nonce, env.OAUTH_STATE_TTL_SECONDS);

		return c.redirect(providerAdapter(provider).getAuthorizationUrl(state, providerCallbackUrl(provider)));
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Auth start error");
		return c.json({ error: "Failed to start auth" }, 500);
	}
});

/**
 * GET /v1/auth/callback/:provider
 * The provider sends the browser back here. Nothing in the address is trusted except the state, and
 * that only when this browser started the sign-in it stands for.
 */
oauthRoutes.get("/callback/:provider", async (c: Context) => {
	const provider = c.req.param("provider");
	const state = c.req.query("state");
	const nonce = getCookie(c, OAUTH_NONCE_COOKIE);
	setNonceCookie(c, "", 0);

	const signIn = state ? await takeOneTimeCode<SignInState>("oauth_state", state) : null;
	if (!signIn || signIn.provider !== provider) {
		// Missing, forged, expired or used: nobody to send the browser back to.
		return c.json({ error: "Auth callback failed" }, 400);
	}
	const { audience } = signIn;
	const fail = (reason: string) =>
		c.redirect(
			audience === "app"
				? withParams(signIn.returnTo, { error: reason })
				: withParams(`${dashboardUrl(audience)}/login`, { error: reason }),
		);

	if (!nonce || nonce !== signIn.nonce) {
		log.warn({ audience, hasNonceCookie: !!nonce }, "Sign-in finished by another browser than started it");
		return fail("invalid_state");
	}
	const providerError = c.req.query("error");
	if (providerError) {
		log.warn({ provider, error: providerError }, "The provider refused the sign-in");
		return fail(providerError);
	}
	const code = c.req.query("code");
	if (!code) return fail("missing_code");

	try {
		const signedIn = await signInWithProvider(c, {
			provider: signIn.provider,
			code,
			appId: signIn.appId,
			invite: signIn.invite,
		});
		return audience === "app" && signIn.appId
			? await finishInApp(c, signIn, signIn.appId, signedIn)
			: await finishOnDashboard(c, signIn, signedIn);
	} catch (error) {
		log.error({ err: serializeError(error as Error), provider }, "Sign-in failed");
		return fail("auth_failed");
	}
});

type SignedInUser = Awaited<ReturnType<typeof signInWithProvider>>;

/** No cookies: the app gets a single-use code, and swaps it for a session token it keeps itself. */
async function finishInApp(c: Context, signIn: SignInState, appId: string, signedIn: SignedInUser) {
	const { user, session, ttlSeconds } = signedIn;
	const { exchangeCode } = await openAppSession(c, {
		userId: user.public_id,
		coreSessionId: session.public_id,
		appId,
		ttlSeconds,
		deviceId: signIn.deviceId,
		codeChallenge: signIn.codeChallenge,
		codeTtlSeconds: signIn.priceId ? CHECKOUT_EXCHANGE_CODE_TTL : EXCHANGE_CODE_TTL,
	});

	if (signIn.priceId) {
		// The code travels in the success address, so the app receives it after payment.
		try {
			const checkout = await startCheckout({
				payer: { id: user.id, public_id: user.public_id, email: user.primary_email ?? "" },
				request: {
					appId,
					priceId: signIn.priceId,
					successUrl: withParams(signIn.returnTo, { code: exchangeCode, upgraded: "true" }),
					cancelUrl: withParams(signIn.returnTo, { error: "payment_cancelled" }),
					metadata: { source: "oauth_checkout" },
					...(signIn.promoCode ? { promoCode: signIn.promoCode } : {}),
				},
			});
			if (checkout.ok && checkout.body.checkoutUrl) return c.redirect(checkout.body.checkoutUrl);
			log.warn({ appId, priceId: signIn.priceId, checkout }, "No checkout, returning to the app signed in");
		} catch (error) {
			log.error(
				{ err: serializeError(error as Error), appId },
				"Checkout failed, returning to the app signed in",
			);
		}
	}
	return c.redirect(withParams(signIn.returnTo, { code: exchangeCode }));
}

/** The dashboards use a signed cookie, and a CSRF token their JavaScript can read. */
async function finishOnDashboard(c: Context, signIn: SignInState, signedIn: SignedInUser) {
	const isAdmin = signIn.audience === "admin";
	const { user, session } = signedIn;
	const ttlSeconds = isAdmin ? ADMIN_SESSION_TTL : signedIn.ttlSeconds;
	const token = randomBytes(TOKEN_BYTES).toString("hex");
	const csrfToken = randomBytes(TOKEN_BYTES).toString("hex");
	const entitlements: SessionEntitlements = isAdmin
		? await buildAdminEntitlements(user.id)
		: { identity: { role: "user" } };

	await sessionStore.setAppSession(
		token,
		user.public_id,
		isAdmin ? "admin-dashboard" : "user-dashboard",
		isAdmin ? Math.min(ttlSeconds, ADMIN_INACTIVITY_TIMEOUT) : ttlSeconds,
		{
			coreSessionId: session.public_id,
			csrfToken,
			sessionType: isAdmin ? "admin" : "user",
			...sessionOrigin(c),
		},
		entitlements,
	);

	const options = { secure: secureCookies, sameSite: "Lax", path: "/", maxAge: ttlSeconds, ...cookieDomain } as const;
	const sessionCookie = isAdmin ? ADMIN_SESSION_COOKIE : USER_SESSION_COOKIE;
	setCookie(c, sessionCookie, createSessionCookie(token).value, { ...options, httpOnly: true });
	setCookie(c, CSRF_TOKEN_COOKIE, csrfToken, { ...options, httpOnly: false });

	// Only ever a path on the dashboard itself.
	const path = signIn.returnTo.startsWith("/") ? signIn.returnTo : "";
	return c.redirect(`${dashboardUrl(signIn.audience)}${path}`);
}
