import { env } from "./env.ts";

const DAY = 24 * 60 * 60;

/** How long an app or dashboard session lives without being used. */
export const SESSION_TTL = env.SESSION_TTL_SECONDS ?? 365 * DAY;
/** The sign-in behind a session started with an email code or link. */
export const EMAIL_SESSION_TTL = env.SESSION_TTL_SECONDS ?? 7 * DAY;

/** Admin sessions end this long after sign-in, used or not. */
export const ADMIN_SESSION_TTL = env.IS_DEVELOPMENT ? 7 * DAY : (env.ADMIN_SESSION_TTL_SECONDS ?? 2 * 60 * 60);
/** And this long after the last request. */
export const ADMIN_INACTIVITY_TIMEOUT = env.IS_DEVELOPMENT
	? 7 * DAY
	: (env.ADMIN_INACTIVITY_TIMEOUT_SECONDS ?? 15 * 60);

/** Random bytes in a session token, an exchange code or a CSRF token. */
export const TOKEN_BYTES = 32;

/** The code an app swaps for its session token is single-use and short-lived. */
export const EXCHANGE_CODE_TTL = 60;
/** When checkout comes first, the code must survive while the user pays at the provider. */
export const CHECKOUT_EXCHANGE_CODE_TTL = 30 * 60;

export const APP_ID_HEADER = "X-Nube-App-Id";
