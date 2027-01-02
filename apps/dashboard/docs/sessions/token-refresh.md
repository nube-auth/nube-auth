---
title: Session Lifetime
description: How long sessions last
---

There is one token per session, and no refresh token. Your app never has to renew anything.

## How Long a Session Lasts

- Each app has a session length, from 1 to 365 days, in **App Settings → Authentication**. The dashboard suggests 30 for a new app.
- Using a session extends it.
- A sign-in by email ends after 7 days.

## When a Session Ends

Requests get status 401. Send the user to sign in again. The SDK can tell you in one place:

```typescript
const client = new NubeAuthClient({
  gatewayUrl: 'https://api.nubeauth.com',
  appId: 'APP0...',
  sessionToken,
  onSessionExpired: () => showSignIn(),
});
```

The request still throws, so you can also handle it where you make the call:

```typescript
try {
  await client.me.get();
} catch (error) {
  if (error instanceof NubeAuthError && error.status === 401) showSignIn();
}
```

A session also ends when the user ends it from another device, or is removed from the app.

## Self-Hosting

Two settings change these times for the whole installation:

```bash
# How long an unused session lasts, and a sign-in by email. Not set: 365 days, and 7 days for email
SESSION_TTL_SECONDS=2592000
# How long a sign-in with Google or GitHub lasts at first. Not set: 365 days
CORE_SESSION_TTL_SECONDS=31536000
```

See [Environment Variables](/self-hosting/environment) for all of them.
