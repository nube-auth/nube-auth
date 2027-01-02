---
title: Browser Extension Integration
description: Sign users in from a Chrome or Edge extension
---

This guide is for extensions with Manifest V3 in Chrome and Edge. Sign-in opens in its own window through `chrome.identity`.

## Set Up the App

1. Load your extension once, and copy its ID from `chrome://extensions`.
2. Add `https://YOUR_EXTENSION_ID.chromiumapp.org/callback` to the app's **Redirect URIs** in the [Admin Dashboard](https://manage.nubeauth.com).

The ID of an unpacked extension can differ from the one in the store. Add both addresses.

## Manifest

```json
{
  "manifest_version": 3,
  "name": "Your Extension",
  "version": "1.0.0",
  "permissions": ["storage", "identity"],
  "host_permissions": ["https://api.nubeauth.com/*"],
  "background": {
    "service_worker": "background.js",
    "type": "module"
  },
  "action": {
    "default_popup": "popup.html"
  }
}
```

`host_permissions` lets the extension call the API, so it needs no entry under **CORS Origins**.

## Background Service Worker

Extensions cannot load packages from npm by themselves. Bundle this file with a tool such as Vite or esbuild.

```javascript
// background.js
import { NubeAuthClient } from '@nube-auth/client';

const config = { gatewayUrl: 'https://api.nubeauth.com', appId: 'APP0...' };

async function signIn(provider) {
  const client = new NubeAuthClient(config);
  const { url, codeVerifier } = await client.app.buildOAuthUrl({
    returnTo: chrome.identity.getRedirectURL('callback'),
  });

  const result = await chrome.identity.launchWebAuthFlow({
    url: `${url}&provider=${provider}`,
    interactive: true,
  });
  const params = new URL(result).searchParams;
  const code = params.get('code');
  if (!code) throw new Error(params.get('error') ?? 'Sign-in failed');

  const { sessionToken } = await client.app.exchangeCode(code, { codeVerifier });
  await chrome.storage.local.set({ sessionToken });
  return getUser();
}

async function signedInClient() {
  const { sessionToken } = await chrome.storage.local.get('sessionToken');
  return sessionToken ? new NubeAuthClient({ ...config, sessionToken }) : null;
}

async function getUser() {
  const client = await signedInClient();
  if (!client) return null;
  try {
    return await client.me.get();
  } catch (error) {
    if (error.status !== 401) throw error;
    await chrome.storage.local.remove('sessionToken'); // The session has ended
    return null;
  }
}

async function signOut() {
  const client = await signedInClient();
  if (client) {
    const { sessions } = await client.sessions.list();
    const current = sessions.find((session) => session.isCurrent);
    if (current) await client.sessions.delete(current.id);
  }
  await chrome.storage.local.remove('sessionToken');
  return null;
}

const actions = {
  getUser,
  signOut,
  signIn: (message) => signIn(message.provider),
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const action = actions[message.action];
  if (!action) return false;
  action(message).then(
    (user) => sendResponse({ user }),
    (error) => sendResponse({ error: error.message }),
  );
  return true; // The answer comes later
});
```

## Popup

```html
<!-- popup.html -->
<!DOCTYPE html>
<html>
  <body>
    <p id="status">Loading...</p>
    <button id="google" hidden>Sign in with Google</button>
    <button id="github" hidden>Sign in with GitHub</button>
    <button id="sign-out" hidden>Sign out</button>
    <script src="popup.js"></script>
  </body>
</html>
```

```javascript
// popup.js
const byId = (id) => document.getElementById(id);

async function run(message) {
  const { user, error } = await chrome.runtime.sendMessage(message);
  byId('status').textContent = error ?? (user ? `Signed in as ${user.email}` : 'Not signed in');
  byId('google').hidden = Boolean(user);
  byId('github').hidden = Boolean(user);
  byId('sign-out').hidden = !user;
}

byId('google').addEventListener('click', () => run({ action: 'signIn', provider: 'google' }));
byId('github').addEventListener('click', () => run({ action: 'signIn', provider: 'github' }));
byId('sign-out').addEventListener('click', () => run({ action: 'signOut' }));

run({ action: 'getUser' });
```

The popup closes when the sign-in window opens. The background worker finishes the sign-in, and the popup shows the user the next time it opens.

## Check the License

In `background.js`:

```javascript
async function hasActiveLicense() {
  const client = await signedInClient();
  return client ? client.license.isActive() : false;
}
```

## Keep It Safe

- Only the App ID belongs in an extension. Never include the client secret or the service token.
- Keep the session token in `chrome.storage`, and do not pass it to content scripts or web pages.

## Common Problems

### `return_to URI is not registered for this app_id`

Run `chrome.identity.getRedirectURL('callback')` in the extension's console, and add exactly that address to **Redirect URIs**.

### `Origin not allowed`

The app has **Allowed Hosts** set. Add your extension's ID to the list.

## Next Steps

- [Integration Guide](/integration/quickstart)
- [REST API](/api/rest)
