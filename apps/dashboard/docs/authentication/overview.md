---
title: Authentication Overview
description: How sign-in works in Nube Auth
---

## Sign-in Methods

| Method | Description |
|--------|-------------|
| **Google and GitHub** | The user approves the sign-in at the provider |
| **Email** | The user gets a six-digit code and a magic link |

There are no passwords. Someone who uses the same verified email address with several methods has one account.

## How It Works

1. Your app sends the browser to Nube Auth.
2. Nube Auth sends it on to Google or GitHub.
3. The user approves, and the browser returns to your app with a one-time code.
4. Your app exchanges the code for a session token.

```typescript
import { NubeAuthClient } from '@nube-auth/client';

const client = new NubeAuthClient({
  gatewayUrl: 'https://api.nubeauth.com',
  appId: 'APP0...',
});

// Step 1. Keep codeVerifier until the browser comes back
const { url, codeVerifier } = await client.app.buildOAuthUrl({
  returnTo: 'https://yourapp.com/auth/callback',
});

// Step 4. `code` comes from the callback address
const { sessionToken, userId } = await client.app.exchangeCode(code, { codeVerifier });
```

The [Integration Guide](/integration/quickstart) shows the whole flow.

## The User

`GET /v1/me` and `client.me.get()` return:

```json
{
  "id": "USR0...",
  "email": "user@example.com",
  "name": "Ada",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "entitlements": {}
}
```

`entitlements` is used by the admin dashboard. What a user has paid for is in their [license](/licensing/overview).

## Next Steps

- [OAuth Providers](/authentication/oauth-providers)
- [Magic Links](/authentication/magic-links)
- [Sessions](/sessions/overview)
