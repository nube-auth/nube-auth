import Stripe from "stripe";

// Workers have no Node HTTP stack or sync HMAC, so Stripe needs its fetch client and the async verifier.
const cryptoProvider = Stripe.createSubtleCryptoProvider();
let client: { key: string; stripe: Stripe } | null = null;

function stripeFor(env: Env): Stripe {
	if (client?.key !== env.STRIPE_SECRET_KEY) {
		client = {
			key: env.STRIPE_SECRET_KEY,
			stripe: new Stripe(env.STRIPE_SECRET_KEY, { httpClient: Stripe.createFetchHttpClient() }),
		};
	}
	return client.stripe;
}

export async function verifyStripeEvent(env: Env, rawBody: string, signature: string): Promise<Stripe.Event | null> {
	try {
		return await stripeFor(env).webhooks.constructEventAsync(
			rawBody,
			signature,
			env.STRIPE_WEBHOOK_SECRET,
			undefined,
			cryptoProvider,
		);
	} catch {
		return null;
	}
}
