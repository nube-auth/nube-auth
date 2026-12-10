export interface TemplateEmail {
	to: string;
	templateSlug: string;
	subject?: string;
	variables: Record<string, unknown>;
}

/**
 * Sends through the existing Nube Auth Email API (POST {base}/v1/send, Bearer key).
 * An empty EMAIL_API_BASE_URL means dry run. Variables are never logged: they hold codes and links.
 */
export async function sendTemplateEmail(env: Env, message: TemplateEmail): Promise<"sent" | "dry-run"> {
	// The config's default is "", so the generated type is the literal ""; secrets/vars override it at runtime.
	const baseUrl: string = env.EMAIL_API_BASE_URL;
	if (!baseUrl) {
		console.log(JSON.stringify({ msg: "email dry run", to: message.to, templateSlug: message.templateSlug }));
		return "dry-run";
	}
	const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/send`, {
		method: "POST",
		headers: { authorization: `Bearer ${env.EMAIL_API_KEY}`, "content-type": "application/json" },
		body: JSON.stringify({ from: env.EMAIL_FROM, ...message }),
	});
	if (!response.ok) throw new Error(`Email API responded ${response.status}`);
	return "sent";
}
