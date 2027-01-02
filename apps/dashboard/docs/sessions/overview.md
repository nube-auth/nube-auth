---
title: Sessions Overview
description: Session tokens, and how to list and end sessions
---

Signing in gives your app a **session token**: a random string that stands for one user in one app. Send it as a Bearer token. It holds no data, so it cannot be read like a JWT.

```typescript
const client = new NubeAuthClient({
  gatewayUrl: 'https://api.nubeauth.com',
  appId: 'APP0...',
  sessionToken,
});
```

Keep the token where only your app can read it: your server's session store, the system keychain, or the extension's storage.

## List Sessions

```typescript
const { sessions } = await client.sessions.list();

for (const session of sessions) {
  console.log(session.id, session.userAgent, session.country, session.isCurrent);
}
```

The list holds all of the user's sign-ins, also those in other apps.

## Sign Out

End the current session, then delete your copy of the token:

```typescript
const { sessions } = await client.sessions.list();
const current = sessions.find((session) => session.isCurrent);
if (current) await client.sessions.delete(current.id);
```

`client.auth.logout()` and `client.auth.checkStatus()` are for the Nube Auth dashboards, which use cookies. They do nothing for a session token.

## Sign Out Everywhere

```typescript
await client.sessions.deleteAll();
```

This ends every session of the user, including the current one.

## Next Steps

- [Session Lifetime](/sessions/token-refresh)
- [Sessions API](/api/sessions)
