---
title: Quick Start
description: Sign a user in with Nube Auth
outline: deep
---

This signs a user in from a page in the browser. For a website with a server, a native app or an extension, see the [Integration Guide](/integration/quickstart).

## 1. Create an App

1. Sign in at [manage.nubeauth.com](https://manage.nubeauth.com) and create a project.
2. Add an app. Under **Redirect URIs**, enter the address of your callback page, such as `http://localhost:3000/auth/callback`.
3. In **App Settings → Authentication**, add your site to **CORS Origins**, such as `http://localhost:3000`.
4. Copy the **App ID**. It starts with `APP0` and is safe to use in the browser.

## 2. Install the SDK

```bash
npm install @nube-auth/client
```

## 3. Start Sign-in

```typescript
import { NubeAuthClient } from '@nube-auth/client';

const client = new NubeAuthClient({
  gatewayUrl: 'https://api.nubeauth.com',
  appId: 'APP0...',
});

async function signIn() {
  const { url, codeVerifier } = await client.app.buildOAuthUrl({
    returnTo: 'http://localhost:3000/auth/callback',
  });
  sessionStorage.setItem('code_verifier', codeVerifier);
  window.location.href = url;
}
```

This uses Google. For GitHub, go to `${url}&provider=github`.

## 4. Handle the Callback

The browser comes back with `?code=...`, or with `?error=...` if sign-in failed. The code works once and lasts 60 seconds.

```typescript
async function handleCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const codeVerifier = sessionStorage.getItem('code_verifier');
  if (!code || !codeVerifier) throw new Error(params.get('error') ?? 'Sign-in failed');

  const { sessionToken } = await client.app.exchangeCode(code, { codeVerifier });
  sessionStorage.removeItem('code_verifier');
  sessionStorage.setItem('session_token', sessionToken);
}
```

## 5. Get the User

```typescript
async function getUser() {
  const response = await fetch('https://api.nubeauth.com/v1/me?app=APP0...', {
    headers: { Authorization: `Bearer ${sessionStorage.getItem('session_token')}` },
  });
  if (response.status === 401) return null; // Not signed in
  return response.json(); // { id, email, name, createdAt, entitlements }
}
```

`?app=` tells the API which app is calling, so it can check your site against the app's CORS origins. Every request from a browser needs it.

## Next Steps

- [Integration Guide](/integration/quickstart) - Servers, React, native apps and licenses
- [Magic Links](/authentication/magic-links) - Sign in by email
- [REST API](/api/rest) - All endpoints
