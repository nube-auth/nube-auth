---
title: Plans & Tiers
description: Set up plans and prices, and sell them
---

You manage plans and prices in the [Admin Dashboard](/dashboards/admin-dashboard). There is no public API for changing them.

## Create a Plan

1. Open **Licenses & plans** and click **Add a plan**
2. Enter a name and a slug, such as `pro`
3. Add entitlements. These are the plan's features
4. To give the plan to new users, tick **Default plan**

Each entitlement has a key and a value:

| Value | Example | Use it for |
|-------|---------|------------|
| `true` or `false` | `export: true` | Turning a feature on or off |
| A whole number | `projects: 10` | A limit that your app checks |
| `-1` | `projects: -1` | No limit |
| Text | `support: gold` | Anything else |

Nube Auth stores these values and returns them with the license. Your app applies them.

## Add Prices

Open the menu of the plan and click **Add a price**:

- **Billing type** - recurring (monthly or yearly) or one-time
- **Amount** - in USD, EUR, GBP, CAD, AUD or INR
- **Free trial** - a number of days, for recurring prices
- **Metadata** - your own values, which are sent along in webhooks

The amount cannot be changed later. Archive the price and add a new one.

Before anyone can pay, the project needs a [payment provider](/dashboards/admin-dashboard#payment-providers). Prices are copied to your active providers. **Sync** does it again.

## Show Your Plans

On your backend:

```typescript
import { NubeAuthClient } from '@nube-auth/client';

const client = new NubeAuthClient({
  gatewayUrl: 'https://api.nubeauth.com',
  appId: 'APP0...',
  appSecret: process.env.NUBE_APP_SECRET,
});

const { plans } = await client.appCatalog.getPlans();

for (const plan of plans) {
  const { prices } = await client.appCatalog.getPrices(plan.planId);
  for (const price of prices) {
    console.log(plan.name, price.priceId, price.amountCents, price.currency, price.interval);
  }
}
```

`amountCents` is in the currency's smallest unit: 999 is $9.99.

## Sell a Plan

Create a checkout for the signed-in user, and send them to it:

```typescript
const client = new NubeAuthClient({
  gatewayUrl: 'https://api.nubeauth.com',
  appId: 'APP0...',
  sessionToken,
});

const user = await client.me.get();
const checkout = await client.payment.createCheckout({
  priceId: 'PRC0...',
  userId: user.id,
  customerEmail: user.email,
  successUrl: 'https://yourapp.com/billing/success',
  cancelUrl: 'https://yourapp.com/billing',
  promoCode: 'LAUNCH50', // optional
});
// Redirect the user to checkout.checkoutUrl
```

The checkout is always for the user the session token belongs to.

The license starts when the payment provider confirms the payment. Listen for the `license.created` and `license.renewed` [webhooks](/licensing/overview#webhooks), or read the license again.

To go from sign-in straight to checkout, pass `priceId` to `client.app.buildOAuthUrl()`.

## Cancel and Resume

```typescript
await client.subscription.cancel('Too expensive'); // The reason is optional
await client.subscription.resume();
```

A subscription ends when the paid period is over, and can be resumed until then. A trial ends at once.

If users can have several subscriptions in your app, cancel each one by its ID from your backend: `POST /v1/app/:appId/users/:userId/subscriptions/:subscriptionId/cancel`.

## Change a User's Plan

Open the person in **Users** and choose **Change plan** in the menu of the license. This changes only the license in Nube Auth, not what the user pays at Stripe or Dodo.

## One or Several Licenses

By default a user has one license per app, and a new purchase replaces it. With **Several licenses per person** in **App settings → Licensing**, each purchase gets its own license. This can't be turned off once users hold several.
