---
layout: home

hero:
  name: Nube Auth
  text: Sign-in, licensing and payments
  tagline: Add user accounts, licenses and paid plans to your apps
  image:
    src: /logo.png
    alt: Nube Auth Logo
  actions:
    - theme: brand
      text: Quick Start →
      link: /getting-started/quickstart
    - theme: alt
      text: View on GitHub
      link: https://github.com/nube-auth/nube-auth

features:
  - icon: 🔐
    title: Authentication
    details: Google, GitHub, and email codes with magic links
  - icon: 📦
    title: Licensing
    details: Plans with your own features, and monthly, yearly or one-time prices
  - icon: 💳
    title: Payments
    details: Checkout, subscriptions and refunds through Stripe or Dodo Payments
  - icon: 🎨
    title: Admin Dashboard
    details: Manage projects, apps, users, licenses and your team
  - icon: 🚀
    title: Integration
    details: TypeScript SDK, React hooks, REST API and webhooks
  - icon: 🏠
    title: Self-Hosting
    details: Run it with Docker Compose or on Cloudflare Workers
---

## Quick Start

1. Sign in at [manage.nubeauth.com](https://manage.nubeauth.com), create a project and add an app.
2. In **App Settings → Authentication**, add your callback address to **Redirect URIs** and your site to **CORS Origins**.
3. Install the SDK:

```bash
npm install @nube-auth/client
```

4. Send the user to sign in:

```typescript
import { NubeAuthClient } from '@nube-auth/client';

const client = new NubeAuthClient({
  gatewayUrl: 'https://api.nubeauth.com',
  appId: 'APP0...',
});

const { url, codeVerifier } = await client.app.buildOAuthUrl({
  returnTo: 'https://yourapp.com/auth/callback',
});
sessionStorage.setItem('code_verifier', codeVerifier);
window.location.href = url;
```

5. On the callback page, exchange the code for a session token:

```typescript
const code = new URLSearchParams(window.location.search).get('code');
const codeVerifier = sessionStorage.getItem('code_verifier');

if (code && codeVerifier) {
  const { sessionToken } = await client.app.exchangeCode(code, { codeVerifier });
}
```

The [Integration Guide](/integration/quickstart) covers servers, React, native apps and licenses. See [Security](/security/overview) for how sessions and secrets are protected.

## Help

- [GitHub Issues](https://github.com/nube-auth/nube-auth/issues)
- support@nubeauth.com
