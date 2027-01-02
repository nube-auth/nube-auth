import { env } from "./config/env.ts";

export interface TemplateEmail {
	to: string;
	templateSlug: string;
	subject?: string;
	variables: Record<string, unknown>;
}

/** The Email API refuses "Name <address>": it takes the name in a field of its own. */
function sender(configured: string) {
	const named = /^([^<]+)<([^>]+)>$/.exec(configured);
	return named ? { from: named[2]?.trim(), fromName: named[1]?.trim() } : { from: configured };
}

/**
 * Sends through the existing Nube Auth Email API (POST {base}/v1/send, Bearer key).
 * An empty EMAIL_API_BASE_URL means dry run. Variables are never logged: they hold codes and links.
 */
export async function sendTemplateEmail(message: TemplateEmail): Promise<"sent" | "dry-run"> {
	const baseUrl = env.EMAIL_API_BASE_URL;
	if (!baseUrl) {
		console.log(JSON.stringify({ msg: "email dry run", to: message.to, templateSlug: message.templateSlug }));
		return "dry-run";
	}
	const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/send`, {
		method: "POST",
		headers: { authorization: `Bearer ${env.EMAIL_API_KEY}`, "content-type": "application/json" },
		body: JSON.stringify({ ...sender(env.EMAIL_FROM), ...message }),
	});
	if (!response.ok) throw new Error(`Email API responded ${response.status}`);
	return "sent";
}
