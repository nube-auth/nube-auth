---
title: Licensing Overview
description: Plans, licenses and features in Nube Auth
---

A license says which plan a user has in your app, and until when.

## Concepts

| Concept | Description |
|---------|-------------|
| **Plan** | What a user gets, such as Free or Pro |
| **Price** | What a plan costs: monthly, yearly or one-time |
| **License** | A user's access to a plan in one app |
| **Features** | Values you set on a plan, such as `export: true` or `projects: 10` |

Nube Auth stores the features and returns them with the license. Your app decides what each one means, and counts any usage itself.

## Read the User's License

On a server, in a native app or in an extension:

```typescript
import { NubeAuthClient } from '@nube-auth/client';

const client = new NubeAuthClient({
  gatewayUrl: 'https://api.nubeauth.com',
  appId: 'APP0...',
  sessionToken, // from client.app.exchangeCode()
});

const license = await client.license.getDetails();

if (license.status === 'active' && license.plan?.features.export === true) {
  // Show the export button
}
```

`getDetails()` throws a `NubeAuthError` with status 404 when the user has no license. If you only need a yes or no, use `await client.license.isActive()`.

## License Structure

```typescript
interface License {
  licenseId: string;
  appId: string;
  status: 'active' | 'expired' | 'canceled' | 'suspended' | 'refunded';
  source: string | null;
  maxActivations: number | null;
  validFrom: number;         // Unix seconds
  validUntil: number | null; // Unix seconds, null when it does not expire
  plan: {
    planId: string;
    slug: string;
    name: string;
    features: Record<string, unknown>;
  } | null;
}
```

`maxActivations` is stored for your app to read. Nube Auth does not limit devices.

## Licenses for New Users

A user gets a license the first time they sign in to your app when both of these are true:

- **Licensing and payments** is on in **App settings → Licensing**
- One of the app's plans is marked as the default plan

## Gating Features in React

Load the license once, on your backend or with [a request from the browser](/integration/quickstart#in-the-browser), and pass it down:

```tsx
import type { License } from '@nube-auth/client';
import type { ReactNode } from 'react';

function FeatureGate({ license, feature, children }: {
  license: License | null;
  feature: string;
  children: ReactNode;
}) {
  const allowed = license?.status === 'active' && license.plan?.features[feature] === true;
  return allowed ? <>{children}</> : <p>Upgrade to use this.</p>;
}
```

Check the license on your backend too before you return paid data.

## Webhooks

Add an endpoint on the app's **Webhooks** page to hear about license changes. Check the signature against the raw body:

```typescript
import express from 'express';
import { verifyWebhookSignature } from '@nube-auth/client';

const app = express();

app.post('/webhooks/nube-auth', express.raw({ type: 'application/json' }), async (req, res) => {
  const valid = await verifyWebhookSignature({
    rawBody: req.body,
    signature: req.headers['x-nube-signature'] as string,
    secret: process.env.WEBHOOK_SECRET!,
  });
  if (!valid) return res.sendStatus(401);

  const { event, data } = JSON.parse(req.body.toString());
  if (event === 'license.expired') {
    console.log('Expired:', data.licenseId);
  }
  res.sendStatus(200);
});
```

License events are `license.created`, `license.renewed`, `license.upgraded`, `license.downgraded`, `license.canceled`, `license.reactivated`, `license.expired` and `license.refunded`.

## Next Steps

- [Plans & Tiers](/licensing/plans)
- [REST API](/api/rest)
