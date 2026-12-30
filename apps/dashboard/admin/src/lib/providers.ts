/** Payment providers, under the names the API stores. */
const PROVIDERS: Record<string, string> = {
	stripe: "Stripe",
	dodo: "Dodo",
	lemonsqueezy: "Lemon Squeezy",
};

export const providerOptions = Object.entries(PROVIDERS).map(([value, label]) => ({ value, label }));

export function providerLabel(provider: string | null | undefined): string {
	return provider ? (PROVIDERS[provider] ?? provider) : "Unknown";
}
