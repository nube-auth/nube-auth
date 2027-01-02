---
title: Configuration
description: SDK options and app settings
---

## SDK Options

```typescript
import { NubeAuthClient } from '@nube-auth/client';

const client = new NubeAuthClient({
  // Required: the address of the API
  gatewayUrl: 'https://api.nubeauth.com',

  // Your app's ID. Needed for sign-in, licenses, plans and checkout
  appId: 'APP0...',

  // The signed-in user's token, from client.app.exchangeCode()
  sessionToken: undefined,

  // Called when a request gets a 401 response
  onSessionExpired: () => console.log('Sign in again'),
});
```

Two more options are for your backend only:

| Option | What it is | Needed for |
|--------|------------|------------|
| `appSecret` | The app's client secret | `client.appCatalog` |
| `s2sToken` | The app's service token | `client.users.provision()` |

Both are on the app's **API Keys** page. Never use them in a browser.

## App Settings

These are in **App Settings → Authentication**:

| Setting | What it does |
|---------|--------------|
| **Session length** | From 1 to 365 days. A session that is used lasts longer |
| **Redirect URIs** | Where users may be sent after sign-in. Scheme, host and path must match exactly |
| **Allowed Hosts** | Optional. Host names without a port, such as `yourapp.com`. When set, requests from other sites are refused |
| **CORS Origins** | Sites whose pages may call the API, such as `https://yourapp.com` |

## Self-Hosting

See [Environment Variables](/self-hosting/environment) for the settings of your own installation.
