/**
 * Where a sign-in code may be sent.
 *
 * Every flow that ends by redirecting the browser to an app with a single-use exchange code
 * (OAuth `return_to`, the email magic link's `redirectUrl`) must send it only to a URI the app has
 * registered. Otherwise anyone who knows the public app id can start a sign-in for someone else
 * and have the code delivered to themselves.
 */

/**
 * Scheme, host and path of a URI: the part an app registers. Query and fragment stay the app's own.
 * Not `url.origin`: that is "null" for every myapp:// and chrome-extension:// address.
 */
export function normalizeAppUri(uri: string): string {
	try {
		const url = new URL(uri);
		return `${url.protocol}//${url.host}${url.pathname}`;
	} catch {
		return uri;
	}
}

export type RedirectCheck =
	| { ok: true }
	| { ok: false; reason: "not_registered" }
	/** The app has registered nothing, which only development tolerates. */
	| { ok: false; reason: "none_registered" };

/**
 * Whether `uri` may receive a sign-in code for an app with these registered redirect URIs.
 * A relative or malformed URI never matches a registered one.
 */
export function checkRedirectUri(
	registered: readonly string[] | null | undefined,
	uri: string,
	options: { production: boolean },
): RedirectCheck {
	const allowed = (registered ?? []).map(normalizeAppUri);
	if (allowed.length === 0) {
		return options.production ? { ok: false, reason: "none_registered" } : { ok: true };
	}
	return allowed.includes(normalizeAppUri(uri)) ? { ok: true } : { ok: false, reason: "not_registered" };
}

export const NO_REDIRECT_URIS_MESSAGE =
	"No redirect URIs registered for this app. Configure them in the NubeAuth admin.";
