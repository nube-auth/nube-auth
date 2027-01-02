/**
 * Signup email helpers
 *
 * On a user's very first signup, two emails are sent:
 *  1. the Nube Auth account welcome, with the user dashboard link.
 *  2. the app's own welcome (only when signing up through an app).
 *
 * These are enqueued fire-and-forget; delivery + retries are handled by the
 * email worker.
 */

import { serializeError } from "@nube-auth/shared";
import { waitUntil } from "#runtime/context.ts";
import { accountWelcome, appWelcome } from "../emails.ts";
import { enqueueEmail } from "../platform/background.ts";
import { createLogger } from "../platform/logger.ts";

const log = createLogger("signup-email");

interface SignupEmailParams {
	email: string;
	userName: string;
	/** Display name of the app the user signed up through (optional). */
	appName?: string | undefined;
}

/**
 * Enqueue the two first-signup emails.
 * Non-fatal: errors are logged, never thrown, so signup always succeeds.
 */
export function enqueueSignupEmails(params: SignupEmailParams): void {
	const { email, userName, appName } = params;

	// OAuth providers can occasionally return an empty email — never enqueue to "".
	if (!email?.includes("@")) {
		log.warn({ userName, appName }, "Skipping signup emails: no valid email address");
		return;
	}

	// 1. Nube Auth account welcome (always) — links to the user dashboard.
	// waitUntil keeps the Worker alive for the insert after the response is sent.
	waitUntil(
		enqueueEmail({
			to: email,
			...accountWelcome(userName),
		}).catch((err: unknown) => {
			log.error({ err: serializeError(err as Error), email }, "Failed to enqueue the account welcome email");
		}),
	);

	// 2. App-specific signup welcome (only when the signup came through an app).
	if (appName) {
		waitUntil(
			enqueueEmail({
				to: email,
				...appWelcome(userName, appName),
			}).catch((err: unknown) => {
				log.error(
					{ err: serializeError(err as Error), email, appName },
					"Failed to enqueue the app welcome email",
				);
			}),
		);
	}
}
