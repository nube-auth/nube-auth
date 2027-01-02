# @nube-auth/client

TypeScript/JavaScript client for the [Nube Auth](https://nubeauth.com) API.

This page lists what the client can do. The [Integration Guide](https://docs.nubeauth.com/integration/quickstart) shows
how to build sign-in for websites, React, native apps and browser extensions.

## Installation

```bash
npm install @nube-auth/client
# or
pnpm add @nube-auth/client
```

## Quick start

```typescript
import { NubeAuthClient } from '@nube-auth/client';

const client = new NubeAuthClient({
  gatewayUrl: 'https://api.nubeauth.com',
  appId: 'APP0abc123',
  sessionToken, // from the sign-in below
});

const user = await client.me.get();
const { hasActivePlan } = await client.subscription.getDetails();
```

## Table of contents

- [Configuration](#configuration)
- [Authentication](#authentication)
- [Sign-in flow](#sign-in-flow)
- [User profile](#user-profile)
- [Sessions](#sessions)
- [License](#license)
- [Subscription](#subscription)
- [App catalog](#app-catalog-server-side)
- [Payment](#payment)
- [Create users](#create-users-server-side)
- [Webhooks](#webhooks)
- [Error handling](#error-handling)

---

## Configuration

```typescript
const client = new NubeAuthClient({
  // Required — URL of your Nube Auth gateway
  gatewayUrl: 'https://api.nubeauth.com',

  // Required for license, subscription, and payment APIs
  appId: 'APP0abc123',

  // The signed-in user's token, from exchangeCode(). Leave it out only on the same
  // parent domain as Nube Auth itself, where the browser sends its cookie.
  sessionToken: undefined,

  // Server-side apps: your app's client secret (shown once in the dashboard).
  // Enables appCatalog API calls. Never expose in browser code.
  appSecret: process.env.NUBE_APP_SECRET,

  // Your app's service token, for users.provision() on your backend.
  s2sToken: process.env.NUBE_S2S_TOKEN,

  // Called when any authenticated request gets a 401 response.
  onSessionExpired: () => { window.location.href = '/login'; },
});
```

**In a browser on your own domain**, only `exchangeCode()` works for now: the other calls don't name your app, so the
browser blocks them. Call them from your backend, or use `fetch` as
[the guide shows](https://docs.nubeauth.com/integration/quickstart#in-the-browser).

---

## Authentication

```typescript
// Check whether a session exists
const { loggedIn, user } = await client.auth.checkStatus();

// End the dashboard session kept in the browser's cookie
await client.auth.logout();
```

Both read the cookie of the Nube Auth dashboards. To sign a user out of your app, end their session with
`client.sessions.delete(id)`.

---

## Sign-in flow

The same for websites, native apps, command line tools and browser extensions. Add the `returnTo` address to the app's
**Redirect URIs** first.

```typescript
// 1. Build the OAuth URL with PKCE
const { url, codeVerifier } = await client.app.buildOAuthUrl({
  returnTo: 'myapp://auth',          // custom URL scheme or HTTPS callback
  priceId: 'PRC0abc123',             // optional: go to checkout after sign-in
  deviceId: hardwareUuid,            // optional: stable device identifier
});

// Store codeVerifier securely, then open `url` in the system browser
await secureStorage.set('pkce_verifier', codeVerifier);
openBrowser(url);

// 2. After the redirect, exchange the one-time code for a session token.
//    The code works once and lasts 60 seconds (30 minutes after a checkout).
const savedVerifier = await secureStorage.get('pkce_verifier');
const { sessionToken, userId } = await client.app.exchangeCode(code, { codeVerifier: savedVerifier });

// 3. Create a new client with the session token for all subsequent calls
const authedClient = new NubeAuthClient({
  gatewayUrl: GATEWAY_URL,
  appId: APP_ID,
  sessionToken,
});
```

---

## User profile

```typescript
// Get the current user
const user = await client.me.get();
// { id, email, name, createdAt, avatar_url, emailVerified }

// Change the name
const updated = await client.me.update({ name: 'Alice' });
```

---

## Sessions

```typescript
// List all active sessions for the current user
const { sessions } = await client.sessions.list();
// Each session: { id, createdAt, expiresAt, isCurrent, ipAddress, userAgent, country }

// Revoke a specific session
await client.sessions.delete('SES0abc123');

// Revoke all sessions (full sign out)
await client.sessions.deleteAll();
```

---

## License

Requires `appId` in the client config.

```typescript
// True or false, and never throws: a failed request counts as no license
const active = await client.license.isActive();

// Full license object
const license = await client.license.getDetails();
// { licenseId, appId, status, source, maxActivations, validFrom, validUntil, plan }
// plan: { planId, slug, name, features }, or null. Times are Unix seconds.
```

---

## Subscription

```typescript
const sub = await client.subscription.getDetails();
// { hasActivePlan, planSlug, status, billingInterval, periodEnd }

await client.subscription.cancel('too_expensive');
await client.subscription.resume();
```

---

## App catalog (server-side)

Fetch your public plan and pricing data. Requires `appId` and `appSecret`.

```typescript
const serverClient = new NubeAuthClient({
  gatewayUrl: process.env.NUBE_GATEWAY_URL!,
  appId: process.env.NUBE_APP_ID!,
  appSecret: process.env.NUBE_APP_SECRET!,
});

// List all active plans
const { plans } = await serverClient.appCatalog.getPlans();
// [{ planId, name, slug, description, features, displayOrder }]

// Prices for a plan
const { prices } = await serverClient.appCatalog.getPrices('PLN0abc123');
// [{ priceId, billingType, interval, amountCents, currency, trialEnabled, trialDays }]
```

---

## Payment

### Create a checkout session

Call this from your **server** (Next.js Server Action, Express route, etc.) — it requires an authenticated user session.

```typescript
const session = await client.payment.createCheckout({
  priceId: 'PRC0abc123',             // from appCatalog.getPrices()
  userId: 'USR0def456',              // must be the user the session token belongs to
  customerEmail: 'alice@example.com',
  successUrl: 'https://myapp.com/billing/success',
  cancelUrl: 'https://myapp.com/billing',
  promoCode: 'LAUNCH50',             // optional
  metadata: { referral: 'homepage' }, // optional, forwarded to provider + stored
});

// Redirect the user to complete payment
redirect(session.checkoutUrl);
// session: { checkoutUrl, sessionId, provider, planName, amountCents, interval }
```

### Validate a promo code

Needs no session. Use it to show the discount before checkout.

```typescript
const result = await client.payment.validatePromoCode({
  code: promoInput,
  priceId: 'PRC0abc123',
});

if (result.valid) {
  console.log(`Discount: ${result.discountCents / 100} — Total: ${result.adjustedTotal / 100}`);
  // result.promotion: { name, discountType, discountValue }
} else {
  console.log(`Invalid: ${result.reason}`);
  // reason: 'code_not_found' | 'promotion_expired' | 'plan_not_eligible' | ...
}
```

---

## Create users (server-side)

Requires `s2sToken`. Returns the existing user when the email is already known.

```typescript
const { data } = await client.users.provision({ email: 'alice@example.com', name: 'Alice' });
// data.userId
```

---

## Webhooks

### Verify a signature

Every webhook delivery is signed with HMAC-SHA256 using your endpoint's secret. Always verify before processing.

```typescript
import { verifyWebhookSignature } from '@nube-auth/client';

// Express — use express.raw(), NOT express.json()
app.post('/webhooks', express.raw({ type: 'application/json' }), async (req, res) => {
  const valid = await verifyWebhookSignature({
    rawBody: req.body,                               // Buffer — before JSON.parse
    signature: req.headers['x-nube-signature'] as string,
    secret: process.env.WEBHOOK_SECRET!,
  });
  if (!valid) return res.sendStatus(401);

  const event = JSON.parse(req.body.toString());
  // handle event ...
  res.sendStatus(200);
});

// Next.js App Router
export async function POST(req: Request) {
  const rawBody = await req.text();
  const valid = await verifyWebhookSignature({
    rawBody,
    signature: req.headers.get('x-nube-signature') ?? '',
    secret: process.env.WEBHOOK_SECRET!,
  });
  if (!valid) return new Response('Unauthorized', { status: 401 });

  const event = JSON.parse(rawBody);
  return new Response(null, { status: 200 });
}
```

`verifyWebhookSignature` uses the Web Crypto API — works in Node.js 18+, Cloudflare Workers, Vercel Edge, Deno, and browsers with no dependencies.

### Event types

`WebhookEnvelope<E>` is the type of one event. List them all, and a `switch` gives `data` the right type:

```typescript
import type { WebhookEnvelope, WebhookEventName } from '@nube-auth/client';

type AnyWebhook = { [E in WebhookEventName]: WebhookEnvelope<E> }[WebhookEventName];

function handleWebhook(envelope: AnyWebhook) {
  switch (envelope.event) {
    case 'license.upgraded':
      console.log(envelope.data.fromPlan, '→', envelope.data.toPlan);
      break;
    case 'user.registered':
      console.log('New user:', envelope.data.email);
      break;
  }
}

// Or a handler for one event
const onCanceled = (envelope: WebhookEnvelope<'license.canceled'>) => {
  console.log('Ends at:', envelope.data.endsAt);
};
```

**Events sent today:**

| Group | Events |
|-------|--------|
| User | `user.registered` `oauth.connected` `session.created` (sign-ins with Google and GitHub) |
| License | `license.created` `license.renewed` `license.upgraded` `license.downgraded` `license.canceled` `license.reactivated` `license.expired` `license.refunded` |
| Subscription | `subscription.created` `subscription.renewed` `subscription.canceled` `subscription.resumed` `subscription.payment_failed` `subscription.refunded` |
| Plan | `plan.created` `plan.updated` `plan.deleted` |

`WebhookEventName` has more names, which are not sent yet.

---

## Error handling

All API methods throw `NubeAuthError` on failure.

```typescript
import { NubeAuthClient, NubeAuthError } from '@nube-auth/client';

try {
  await client.me.get();
} catch (error) {
  if (error instanceof NubeAuthError) {
    console.error(error.code);    // e.g. 'UNAUTHORIZED'
    console.error(error.status);  // HTTP status code
    console.error(error.message); // human-readable message

    if (error.status === 401) {
      // Redirect to login — or use onSessionExpired in config
    }
  }
}
```
