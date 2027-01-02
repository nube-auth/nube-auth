---
title: Integration Guide
description: Add Nube Auth to a website, a native app or an extension
---

Sign-in works the same everywhere: send the browser to Nube Auth, get a one-time code back, and exchange it for a session token. What differs is where the exchange happens.

| Your app | Where to exchange the code |
|----------|----------------------------|
| A website with a server | [On the server](#on-a-server) |
| A website without a server | [In the browser](#in-the-browser) |
| A native app or command line tool | [In the app](#native-apps) |
| A browser extension | [In the extension](/integration/browser-extension) |

## Before You Start

1. Create a project and an app in the [Admin Dashboard](https://manage.nubeauth.com)
2. Add your callback address to the app's **Redirect URIs**
3. Copy the **App ID** from the **API keys** page. For a server, copy the **Client Secret** too

```bash
npm install @nube-auth/client
```

The App ID is public. Keep the client secret out of browser code and version control.

## On a Server

The server does the exchange and keeps its own session, so the browser never sees the token. This example uses Express with `cookie-parser` and `express-session`:

```typescript
import { NubeAuthClient } from '@nube-auth/client';

const config = {
  gatewayUrl: 'https://api.nubeauth.com',
  appId: process.env.NUBE_APP_ID!,
};
const nube = new NubeAuthClient({ ...config, appSecret: process.env.NUBE_APP_SECRET });

app.get('/login', async (req, res) => {
  const { url, codeVerifier } = await nube.app.buildOAuthUrl({
    returnTo: 'https://yourapp.com/auth/callback',
  });
  res.cookie('code_verifier', codeVerifier, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: 10 * 60 * 1000,
  });
  res.redirect(url);
});

app.get('/auth/callback', async (req, res) => {
  const { code } = req.query;
  const codeVerifier = req.cookies.code_verifier;
  if (typeof code !== 'string' || !codeVerifier) return res.status(400).send('Sign-in failed');

  const { sessionToken, userId } = await nube.app.exchangeCode(code, { codeVerifier });
  res.clearCookie('code_verifier');
  req.session.regenerate(() => {
    req.session.userId = userId;
    req.session.nubeToken = sessionToken;
    res.redirect('/');
  });
});
```

With `appSecret` set, sign-ins are counted per app. Without it, all your users share one [rate limit](/api/rest#rate-limiting), because they come from your server's address.

### Get the User and the License

```typescript
app.get('/premium', async (req, res) => {
  if (!req.session.nubeToken) return res.redirect('/login');

  const user = new NubeAuthClient({ ...config, sessionToken: req.session.nubeToken });
  if (!(await user.license.isActive())) return res.status(403).send('No active license');

  const { name } = await user.me.get();
  res.send(`Hello ${name}`);
});
```

### Sign Out

```typescript
app.post('/logout', async (req, res) => {
  if (req.session.nubeToken) {
    const user = new NubeAuthClient({ ...config, sessionToken: req.session.nubeToken });
    const { sessions } = await user.sessions.list();
    const current = sessions.find((session) => session.isCurrent);
    if (current) await user.sessions.delete(current.id);
  }
  req.session.destroy(() => res.redirect('/'));
});
```

## In the Browser

First add your site to **CORS origins** in **App settings → Sign-in**.

The [Quick Start](/getting-started/quickstart) shows sign-in and the callback. After that, every request needs `?app=` in its address. Of the SDK's calls only `exchangeCode()` adds it, so use `fetch` for the rest:

```typescript
async function nubeApi(path: string, init: RequestInit = {}) {
  const response = await fetch(`https://api.nubeauth.com${path}?app=APP0...`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionStorage.getItem('session_token')}`,
    },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

const user = await nubeApi('/v1/me');
const license = await nubeApi('/v1/license/APP0...');
const { sessions } = await nubeApi('/v1/me/sessions');
```

The [REST API](/api/rest) lists the other addresses.

## React

`@nube-auth/react` has hooks for the same data: `useMe`, `useLicense`, `useSubscription`, `useSessions` and `useCheckout`.

They use the SDK, so in a browser they work only when your site and the API share a parent domain, such as `app.example.com` and `api.example.com` in your own installation. On another domain, use `fetch` as above.

```tsx
import { NubeAuthProvider, useLicense, useMe } from '@nube-auth/react';

const config = {
  gatewayUrl: 'https://api.example.com',
  appId: 'APP0...',
  sessionToken: sessionStorage.getItem('session_token') ?? undefined,
};

export function App() {
  return (
    <NubeAuthProvider config={config}>
      <Account />
    </NubeAuthProvider>
  );
}

function Account() {
  const { user, isLoading } = useMe();
  const { license, isActive } = useLicense();

  if (isLoading) return <p>Loading...</p>;
  if (!user) return <a href="/login">Sign in</a>;

  return (
    <p>
      {user.email} - {isActive ? license?.plan?.name : 'No plan'}
    </p>
  );
}
```

Create `config` outside the component, or a new client is made on every render. `useAuth` reads the cookie of the Nube Auth dashboards, so it is not for your app.

## Native Apps

Open the address in the system browser, and use an address that opens your app, such as `myapp://auth`, as the redirect URI:

```typescript
const client = new NubeAuthClient({
  gatewayUrl: 'https://api.nubeauth.com',
  appId: 'APP0...',
});

const { url, codeVerifier } = await client.app.buildOAuthUrl({ returnTo: 'myapp://auth' });
// Open `url` in the browser. When the app receives myapp://auth?code=..., run:
const { sessionToken } = await client.app.exchangeCode(code, { codeVerifier });
```

Keep the token in the system's keychain. Apps in other languages can call the [REST API](/api/authentication) directly.

## Webhooks

To hear about new users, licenses and payments, add an endpoint on the app's **Webhooks** page. See [how to check the signature](/licensing/overview#webhooks).

## Common Problems

### `return_to URI is not registered for this app_id`

Add the exact callback address to the app's **Redirect URIs**. Scheme, host and path must match. The query does not matter.

### The browser blocks a request (CORS)

Add `?app=APP0...` to the address, and your site to **CORS origins**, with the scheme and port: `http://localhost:3000`.

### `invalid_or_expired_code`

The code works once and lasts 60 seconds. React's strict mode runs effects twice in development, which can use the same code twice.

### `invalid_code_verifier` or `code_verifier_required`

The verifier must be the one `buildOAuthUrl()` returned for this sign-in. Keep it until the callback.

## Next Steps

- [Plans & Tiers](/licensing/plans) - Sell access to your app
- [Sessions](/sessions/overview) - List and end sessions
- [REST API](/api/rest)
