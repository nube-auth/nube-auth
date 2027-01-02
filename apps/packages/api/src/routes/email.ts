import crypto from "node:crypto";
import { createId, OTP_LENGTH, OTP_LOCKOUT_MINUTES, OTP_MAX_ATTEMPTS, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { EMAIL_SESSION_TTL, SESSION_TTL } from "../config/constants.ts";
import { env } from "../config/env.ts";
import { generateOtp, hashOtp, otpMatches } from "../crypto.ts";
import {
	appQueries,
	appUserQueries,
	emailVerificationQueries,
	getDb,
	identityQueries,
	sessionQueries,
	userQueries,
} from "../db/index.ts";
import { enqueueEmail } from "../platform/background.ts";
import { getClientCountry, getClientIp } from "../platform/client-info.ts";
import { createLogger } from "../platform/logger.ts";
import { putOneTimeCode, takeOneTimeCode } from "../platform/one-time-codes.ts";
import { rateLimit } from "../platform/rate-limit.ts";
import { ensureLicenseForApp } from "../utils/license.ts";
import { checkRedirectUri, NO_REDIRECT_URIS_MESSAGE } from "../utils/redirect-uri.ts";
import { enqueueSignupEmails } from "../utils/signup-email.ts";
import { openAppSession, withParams } from "./auth/app-session.ts";

const log = createLogger("email-routes");

export const emailRoutes = new Hono();

/** Phone keyboards start with a capital and end with a space. It is the same address. */
const normalizeEmail = (email: unknown) => (typeof email === "string" ? email.trim().toLowerCase() : undefined);

/**
 * Shared logic to complete email authentication:
 * creates user if missing, ensures license, sets up app_user, and creates Core session.
 */
async function completeEmailAuth(
	db: ReturnType<typeof getDb>,
	email: string,
	name: string | undefined,
	appId: string,
	c: Context,
) {
	const now = new Date();
	const existingUser = await userQueries.findByEmail(db, email);
	let userId = existingUser?.id;
	let userPublicId = existingUser?.public_id;
	let isNewUser = false;

	if (!userId) {
		isNewUser = true;
		const newUser = await userQueries.create(db, {
			public_id: createId("user"),
			primary_email: email,
			// The code sent to this address was entered correctly.
			primary_email_verified: true,
			name: name || email.split("@")[0] || email,
			avatar_url: null,
			created_at: now,
			updated_at: now,
		});
		userId = newUser.id;
		userPublicId = newUser.public_id;

		// Create identity for email-based auth
		await identityQueries.create(db, {
			public_id: createId("identity"),
			user_id: userId,
			provider: "email",
			provider_user_id: email,
			email,
			created_at: now,
		});
	}

	if (existingUser && !existingUser.primary_email_verified) {
		await userQueries.update(db, existingUser.id, { primary_email_verified: true });
	}

	// Get or create identity
	let identity = await identityQueries.findByProviderUserId(db, "email", email);
	if (!identity) {
		identity = await identityQueries.create(db, {
			public_id: createId("identity"),
			user_id: userId,
			provider: "email",
			provider_user_id: email,
			email,
			created_at: now,
		});
	}

	// Capture IP address, user-agent, and location for session tracking
	const ipAddress = getClientIp(c);
	const userAgent = c.req.header("user-agent") || null;
	const country = getClientCountry(c);

	// Auto-provision free/default plan license if the app has one configured
	await ensureLicenseForApp(db, userId, appId);

	// Resolve app
	const resolvedApp = await appQueries.findByPublicId(db, appId);
	if (!resolvedApp) {
		throw new Error(`App not found: ${appId}`);
	}
	const appInternalId = resolvedApp.id;
	const resolvedAppName = resolvedApp.name;

	// Upsert persistent app_users record
	try {
		await appUserQueries.upsert(db, appInternalId, userId);
	} catch (appUserError) {
		log.error({ err: serializeError(appUserError as Error), appId }, "Failed to upsert app_user");
	}

	// Create core session
	const sessionData = {
		public_id: createId("session"),
		user_id: userId,
		created_at: now,
		last_seen_at: now,
		expires_at: new Date(now.getTime() + EMAIL_SESSION_TTL * 1000),
		ip_address: ipAddress,
		user_agent: userAgent,
		country: country,
		app_id: appInternalId,
	};

	const session = await sessionQueries.create(db, sessionData);

	// First-signup emails: Nube Auth account welcome + app-specific signup
	if (isNewUser) {
		enqueueSignupEmails({
			email,
			userName: name || email.split("@")[0] || email,
			appName: resolvedAppName,
		});
	}

	return {
		sessionId: session.public_id,
		userId: userPublicId as string,
		email,
	};
}

/**
 * POST /v1/email/start
 * Send a code and a magic link by email
 */
emailRoutes.post("/start", async (c: Context) => {
	const { name, appId, redirectUrl, ...body } = (await c.req.json()) as {
		email?: string;
		name?: string;
		appId?: string;
		redirectUrl?: string;
	};
	const email = normalizeEmail(body.email);

	if (!email?.includes("@")) {
		return c.json({ error: "Invalid email" }, 400);
	}

	if (!appId) {
		return c.json({ error: "appId is required" }, 400);
	}

	// Rate limit: 5 OTP requests per email per hour (skip in development)
	if (!env.IS_DEVELOPMENT) {
		const allowed = await rateLimit.checkLimit(email, "otp_request", 5, 3600);
		if (!allowed) {
			return c.json({ error: "Too many OTP requests. Try again in 1 hour." }, 429);
		}
	}

	try {
		const db = getDb();
		const now = new Date();

		// Validate that the app exists
		const app = await appQueries.findByPublicId(db, appId);
		if (!app) {
			return c.json({ error: "App not found" }, 404);
		}
		const appName = app.name;

		// The magic link redirects to redirectUrl with an exchange code, so it must be one the app
		// registered, exactly as for OAuth return_to. Otherwise anyone could request a link for
		// someone else's address and have the code sent to themselves.
		if (redirectUrl !== undefined) {
			const check =
				typeof redirectUrl === "string"
					? checkRedirectUri(app.redirect_uris, redirectUrl, { production: env.NODE_ENV === "production" })
					: ({ ok: false, reason: "not_registered" } as const);
			if (!check.ok) {
				log.warn({ appId, redirectUrl, reason: check.reason }, "Email sign-in redirectUrl rejected");
				return check.reason === "none_registered"
					? c.json({ error: NO_REDIRECT_URIS_MESSAGE }, 403)
					: c.json({ error: "redirectUrl is not registered for this app" }, 400);
			}
		}

		// Check if email has verification record and is locked out
		const emailVerification = await emailVerificationQueries.findByEmail(db, email);

		if (emailVerification?.locked_until && emailVerification.locked_until > now) {
			const remainingMinutes = Math.ceil((emailVerification.locked_until.getTime() - now.getTime()) / 60000);
			return c.json({ error: `Account locked. Try again in ${remainingMinutes} minutes.` }, 429);
		}

		// Generate OTP. It is stored as a keyed hash bound to the email (see crypto.ts).
		const otp = generateOtp();
		const otpHash = await hashOtp(env.OTP_PEPPER, email, otp);
		const expiresAt = new Date(now.getTime() + env.EMAIL_CODE_TTL_SECONDS * 1000);

		// Save the code, replacing any earlier one. Nothing is saved while the email is locked.
		const saved = await emailVerificationQueries.saveCode(
			db,
			{ public_id: createId("emailVerification"), email, otp_hash: otpHash, expires_at: expiresAt },
			now,
		);
		if (!saved) {
			return c.json({ error: "Account locked. Try again later." }, 429);
		}

		// Generate single-use magic link token
		const magicToken = crypto.randomBytes(32).toString("hex");
		await putOneTimeCode("magic_link", magicToken, { email, name, appId, redirectUrl }, env.EMAIL_CODE_TTL_SECONDS);

		// Always this API's own address: one taken from the request could point the link elsewhere.
		const magicUrl = `${env.GATEWAY_PUBLIC_URL}/v1/email/magic?token=${magicToken}`;

		// Send email with both verification code and magic link button
		await enqueueEmail({
			to: email,
			templateSlug: "email-verify",
			variables: {
				name: name || email.split("@")[0] || "there",
				appName,
				verifyUrl: magicUrl,
				code: otp,
				expiresIn: `${Math.ceil(env.EMAIL_CODE_TTL_SECONDS / 60)} minutes`,
			},
		});

		return c.json({
			message: "Verification email sent",
			expiresIn: env.EMAIL_CODE_TTL_SECONDS,
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Email start error");
		return c.json({ error: "Failed to send verification email" }, 500);
	}
});

/**
 * POST /v1/email/verify
 * Verify OTP and create session
 */
emailRoutes.post("/verify", async (c: Context) => {
	const { otp, appId, name, ...body } = (await c.req.json()) as {
		email?: string;
		otp?: string;
		appId?: string;
		name?: string;
	};
	const email = normalizeEmail(body.email);

	if (!email?.includes("@")) {
		return c.json({ error: "Invalid email" }, 400);
	}

	if (!appId) {
		return c.json({ error: "appId is required" }, 400);
	}

	if (!otp || otp.length !== OTP_LENGTH) {
		return c.json({ error: `OTP must be ${OTP_LENGTH} digits` }, 400);
	}

	// Rate limit: 5 OTP verification attempts per email per 5 minutes (skip in development)
	if (!env.IS_DEVELOPMENT) {
		const allowed = await rateLimit.checkLimit(email, "otp_verify", 5, 300);
		if (!allowed) {
			return c.json({ error: "Too many OTP attempts. Try again later." }, 429);
		}
	}

	try {
		const db = getDb();
		const now = new Date();

		// Count the attempt before checking the code, so concurrent guesses cannot exceed the limit.
		const attempt = await emailVerificationQueries.beginAttempt(
			db,
			email,
			{ maxAttempts: OTP_MAX_ATTEMPTS, lockoutMs: OTP_LOCKOUT_MINUTES * 60 * 1000 },
			now,
		);

		if (!attempt) {
			// No code to try. Read the row only to give the same answer as before.
			const emailVerification = await emailVerificationQueries.findByEmail(db, email);
			if (!emailVerification) {
				return c.json({ error: "No OTP request found" }, 404);
			}
			if (emailVerification.expires_at <= now) {
				return c.json({ error: "OTP expired" }, 401);
			}
			return c.json({ error: "Account locked. Try again later." }, 429);
		}

		const otpValid =
			(await otpMatches(env.OTP_PEPPER, email, otp, attempt.otp_hash)) &&
			// Deleting the row uses the code up; false if another request used it first.
			(await emailVerificationQueries.consume(db, attempt.id, attempt.otp_hash));

		if (!otpValid) {
			if (attempt.attempts >= OTP_MAX_ATTEMPTS) {
				return c.json({ error: "Too many failed attempts. Account locked for 30 minutes." }, 429);
			}
			return c.json({ error: "Invalid OTP", attemptsRemaining: OTP_MAX_ATTEMPTS - attempt.attempts }, 401);
		}

		// Complete auth: find/create user and session
		const signedIn = await completeEmailAuth(db, email, name, appId, c);
		const opened = await openAppSession(c, {
			userId: signedIn.userId,
			coreSessionId: signedIn.sessionId,
			appId,
			ttlSeconds: SESSION_TTL,
		});

		return c.json({ ...opened, userId: signedIn.userId, email });
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Email verify error");
		return c.json({ error: "Failed to verify OTP" }, 500);
	}
});

/**
 * GET /v1/email/magic?token=
 * The link from the email: signs in and sends the browser back to the app with an exchange code.
 */
emailRoutes.get("/magic", async (c: Context) => {
	// The link carries only the token. Where the code goes was stored with it and checked against the
	// app's registered URIs; a redirectUrl in the query is never used, or anyone could add one to a
	// genuine link and receive the code.
	const token = c.req.query("token");
	if (!token) return c.json({ error: "Missing token" }, 400);
	const invalid = () => c.redirect(withParams(env.FRONTEND_URL, { error: "invalid_magic_link" }));

	try {
		// Single-use: taking the token deletes it
		const data = await takeOneTimeCode<{
			email: string;
			name?: string;
			appId?: string;
			redirectUrl?: string;
		}>("magic_link", token);
		if (!data?.email || !data.appId) return invalid();

		const db = getDb();

		// Check the redirect again before creating a session: the app may have removed that URI since.
		if (data.redirectUrl) {
			const app = await appQueries.findByPublicId(db, data.appId);
			const check = app
				? checkRedirectUri(app.redirect_uris, data.redirectUrl, { production: env.NODE_ENV === "production" })
				: ({ ok: false, reason: "not_registered" } as const);
			if (!check.ok) {
				log.warn(
					{ appId: data.appId, redirectUrl: data.redirectUrl, reason: check.reason },
					"Magic link redirectUrl rejected",
				);
				return invalid();
			}
		}

		// The code sent in the same email is of no more use.
		const emailVerification = await emailVerificationQueries.findByEmail(db, data.email);
		if (emailVerification) await emailVerificationQueries.delete(db, emailVerification.id);

		const signedIn = await completeEmailAuth(db, data.email, data.name, data.appId, c);
		const { exchangeCode } = await openAppSession(c, {
			userId: signedIn.userId,
			coreSessionId: signedIn.sessionId,
			appId: data.appId,
			ttlSeconds: SESSION_TTL,
		});
		return c.redirect(withParams(data.redirectUrl || env.FRONTEND_URL, { code: exchangeCode }));
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Magic link error");
		return invalid();
	}
});
