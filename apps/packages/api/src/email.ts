import { env } from "./config/env.ts";

export interface TemplateEmail {
	to: string;
	templateSlug: string;
	/** The app this email is sent for, if any. */
	sentFor?: string;
	subject?: string;
	variables: Record<string, unknown>;
}

/** People choose their app's name, so leave out what could break or disguise a sender. */
const senderName = (app: string) =>
	[
		...app
			.replace(/[\p{C}<>"@]/gu, "")
			.replace(/\s+/g, " ")
			.trim(),
	]
		.slice(0, 50)
		.join("")
		.trim();

/**
 * The Email API refuses "Name <address>": it takes the name in a field of its own. An email sent for an
 * app names the app first, as in "Acme via Nube Auth".
 */
function sender(configured: string, app = "") {
	const named = /^([^<]+)<([^>]+)>$/.exec(configured);
	const own = named?.[1]?.trim();
	const appName = senderName(app);
	const fromName = appName && own && appName !== own ? `${appName} via ${own}` : own || appName;
	return { from: named?.[2]?.trim() ?? configured, ...(fromName ? { fromName } : {}) };
}

/**
 * Sends through the existing Nube Auth Email API (POST {base}/v1/send, Bearer key).
 * An empty EMAIL_API_BASE_URL means dry run. Variables are never logged: they hold codes and links.
 */
export async function sendTemplateEmail({ sentFor, ...message }: TemplateEmail): Promise<"sent" | "dry-run"> {
	const baseUrl = env.EMAIL_API_BASE_URL;
	if (!baseUrl) {
		console.log(JSON.stringify({ msg: "email dry run", to: message.to, templateSlug: message.templateSlug }));
		return "dry-run";
	}
	const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/send`, {
		method: "POST",
		headers: { authorization: `Bearer ${env.EMAIL_API_KEY}`, "content-type": "application/json" },
		body: JSON.stringify({ ...sender(env.EMAIL_FROM, sentFor), ...message }),
	});
	if (!response.ok) throw new Error(`Email API responded ${response.status}`);
	return "sent";
}
