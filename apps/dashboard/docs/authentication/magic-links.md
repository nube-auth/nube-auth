---
description: Sign in with an emailed code or link
---

# Magic Links

One email holds both a six-digit code and a magic link. The user can use either.

The SDK has no method for this, so call the API. From a browser, add `?app=` and list your site under the app's **CORS origins**.

## Send the Email

```typescript
const response = await fetch('https://api.nubeauth.com/v1/email/start?app=APP0...', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: 'user@example.com',
    appId: 'APP0...',
    redirectUrl: 'https://yourapp.com/auth/callback',
  }),
});

if (!response.ok) {
  const { error } = await response.json();
  console.error(error);
}
```

`redirectUrl` is where the magic link leads. It must be one of the app's redirect URIs.

## Sign in With the Code

```typescript
const response = await fetch('https://api.nubeauth.com/v1/email/verify?app=APP0...', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'user@example.com', otp: '123456', appId: 'APP0...' }),
});

const { sessionToken, userId } = await response.json();
```

## Sign in With the Link

The link signs the user in and opens your `redirectUrl` with `?code=...`. Exchange the code as you do for Google and GitHub, without a code verifier:

```typescript
const code = new URLSearchParams(window.location.search).get('code');
if (code) {
  const { sessionToken } = await client.app.exchangeCode(code);
}
```

A link that is expired or already used opens the Nube Auth site instead of yours.

## Limits

- The code and the link last 10 minutes, and each works once
- Using the link also ends the code
- An address can ask for 5 emails per hour
- Three wrong codes lock the address for 30 minutes

## Self-Hosting

Emails are sent through an HTTP email API. Set these to use it:

```bash
EMAIL_API_BASE_URL=https://your-email-api
EMAIL_API_KEY=your-key
EMAIL_FROM=hello@example.com
# Seconds the code and the link last
EMAIL_CODE_TTL_SECONDS=600
```

Nube Auth sends `POST {EMAIL_API_BASE_URL}/v1/send` with the key as a Bearer token, and `from`, `to`, `templateSlug` and `variables` in the body. If `EMAIL_FROM` has a name, as in `Acme <hello@example.com>`, the name is sent as `fromName`. Emails sent for an app name it first, as in `Your App via Acme`. Without `EMAIL_API_BASE_URL`, no email is sent.

The email API holds the templates, and needs all of these:

| `templateSlug` | Sent |
|----------------|------|
| `email-verify` | With a sign-in code and link |
| `welcome` | To a new user: one for their account, and one for the app they signed up to |
| `team-invite` | When someone is invited to a project |
| `oauth-linked` | When an account can be opened with Google or GitHub for the first time |
| `notification` | When two-factor codes are turned on or off |
| `subscription-started` | When a subscription or a trial starts |
| `order-confirm` | After a one-time purchase |
| `payment-failed` | The first time a renewal fails |
| `subscription-cancelled`, `subscription-resumed` | When a subscription is canceled, or goes on after all |
| `refund-approved` | After a full refund |

The text is in `variables`: `title`, `message`, and for a button `actionUrl` and `actionLabel`. The others, such as `name`, `appName` and `code`, are for the template to use as it likes.
