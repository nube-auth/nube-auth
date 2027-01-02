---
title: OAuth Providers
description: Sign in with Google and GitHub
---

## Supported Providers

| Provider | Value | Scopes |
|----------|-------|--------|
| Google | `google` | `openid`, `email`, `profile` |
| GitHub | `github` | `user:email` |

Other providers and extra scopes are not supported.

On the hosted service there is nothing to set up at Google or GitHub. Choose the providers for your app on its **OAuth config** page, and show a button for each one.

## Choose a Provider

`buildOAuthUrl()` uses Google. For GitHub, add the provider to the address:

```typescript
const { url, codeVerifier } = await client.app.buildOAuthUrl({
  returnTo: 'https://yourapp.com/auth/callback',
});

const googleUrl = url;
const githubUrl = `${url}&provider=github`;
```

Without the SDK, set `provider` on [`GET /v1/auth/start`](/api/authentication#start-sign-in).

## When Sign-in Fails

The browser returns to your callback address with `?error=...`:

| `error` | Meaning |
|---------|---------|
| `provider_not_enabled` | This provider is switched off for your app in **OAuth config** |
| `access_denied` | The user said no. Other errors from the provider are passed on in the same way |
| `invalid_state` | The sign-in was finished in another browser than the one that started it |
| `missing_code` | The provider sent no code |
| `auth_failed` | The provider's answer could not be used. Try again |

If the user takes longer than ten minutes, the API shows an error instead, and they have to start again.

## Self-Hosting: Use Your Own Keys

Your installation has one set of keys, used by all its apps.

### Google

1. Open [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
2. Create an OAuth client ID of the type **Web application**
3. Add the redirect URI `https://your-api-domain/v1/auth/callback/google`
4. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`

### GitHub

1. Open [GitHub Developer Settings](https://github.com/settings/developers)
2. Create an OAuth App
3. Set the callback URL `https://your-api-domain/v1/auth/callback/github`
4. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`

On your own machine the API's address is `http://localhost:8787`.
