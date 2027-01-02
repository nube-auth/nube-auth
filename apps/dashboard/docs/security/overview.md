---
description: How Nube Auth protects sign-in, sessions and stored secrets
---

# Security Overview

## Sign-in

- A sign-in code is sent only to a redirect URI registered for the app.
- A sign-in with Google or GitHub must be finished by the browser that started it, within ten minutes.
- PKCE (S256) is supported. The SDK always uses it.
- Codes that are exchanged for a session token work once.
- Emailed codes have six digits and last 10 minutes by default. Three wrong codes lock the address for 30 minutes.

## Sessions

- Session tokens are 32 random bytes. Only their SHA-256 hash is stored.
- Ending a session takes effect on the next request.
- Each app has a session length, from 1 to 365 days. Using a session extends it.
- Admin dashboard sessions end after 2 hours, or after 60 minutes without use. The dashboard says so two minutes before.
- The dashboards use signed cookies that are `HttpOnly` and `SameSite=Lax`.

## Admin API

The admin API accepts only an admin dashboard session, not an app's session token. Every request that changes something also needs the session's CSRF token in the `X-Nube-CSRF-Token` header.

Project members have read-only access. Owners and admins can make changes.

### Two-Factor Codes

Some requests need a code from an authenticator app first. They are the ones that show or replace an API key, replace a webhook signing secret, make a refund, change a payment provider, or add a redirect URI. See [how to turn the codes on](/dashboards/admin-dashboard#two-factor-codes).

- A code holds for 10 minutes, for that session only.
- Each code works once. After five tries you wait up to five minutes.
- The key is encrypted in the database. Of the recovery codes only a SHA-256 hash is stored.

## Customer Details

Nube Auth keeps the events that Stripe and Dodo send. Their content can name customers, so only owners and admins see it, and it is deleted after 90 days. The line with the event's type, date and status stays.

## Rate Limits

| Endpoints | Limit |
|-----------|-------|
| Sign-in and email | 10 requests per 5 minutes |
| Other endpoints | 100 requests per minute |

Limits are counted per address and endpoint. A refused request gets status 429 and a `Retry-After` header. Limits are off when `NODE_ENV=development`.

## Stored Secrets

These are encrypted in the database with AES-256-GCM:

- Payment provider credentials and webhook secrets
- App client secrets and service tokens
- Signing secrets of your webhook endpoints
- Keys of authenticator apps

If you host Nube Auth yourself, the key is `PAYMENT_CONFIGS_KEY`. Make one with:

```bash
openssl rand -hex 32
```

Keep a copy somewhere safe: without it the stored secrets cannot be read. To change it, put the old key in `PAYMENT_CONFIGS_KEY_PREVIOUS`.

## Webhooks

- Events from Stripe and Dodo are accepted only with a valid signature.
- Events sent to your endpoints are signed with HMAC-SHA256 in the `X-Nube-Signature` header. Check it with `verifyWebhookSignature` from `@nube-auth/client`.

## Response Headers

The API sends `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` and `Permissions-Policy`.

## In Your App

- Keep the client secret and service token on your backend. Only the App ID is public.
- Register only redirect URIs and CORS origins that you control.

## Report a Problem

Email security@nubeauth.com. Please do not open a public issue for a vulnerability.
