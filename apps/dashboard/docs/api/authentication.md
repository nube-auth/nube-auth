---
title: Authentication API
description: Authentication endpoints reference
---

Apps sign users in with the browser flow below and end up with a `sessionToken`, an opaque string they send as a Bearer token. The `@nube-auth/client` package does the first two steps for you.

From a browser, add `?app=APP0...` to the `POST` addresses. See [Calls From a Browser](/api/rest#calls-from-a-browser).

## Start Sign-in

Send the browser here. It is redirected to the provider and then back to `return_to`.

```http
GET /v1/auth/start?provider=google&audience=app&app_id=APP0...&return_to=https://yourapp.com/auth/callback
```

| Parameter | Description |
|-----------|-------------|
| `provider` | `google` or `github` |
| `audience` | `app` for your own app |
| `app_id` | Your app's ID |
| `return_to` | Where to send the user afterwards. It must be one of the app's registered redirect URIs |
| `code_challenge` | PKCE challenge (S256). Recommended for native and single-page apps |
| `price_id` | Optional. Goes to checkout for this price after sign-in |
| `promo_code` | Optional. Applied to that checkout |

The browser comes back to `return_to` with `?code=...`, or `?error=...` if sign-in failed. The browser that starts the flow has to finish it, within ten minutes.

---

## Exchange the Code

The code works once and lasts 60 seconds, or 30 minutes after a sign-in with a `price_id`.

```http
POST /v1/auth/token
```

### Request

```json
{
  "code": "code-from-the-redirect",
  "app_id": "APP0...",
  "code_verifier": "only-if-you-sent-a-code_challenge"
}
```

### Response

```json
{
  "sessionToken": "opaque-session-token",
  "userId": "USR0...",
  "appId": "APP0..."
}
```

---

## Start Email Sign-in

Emails the user a six-digit code and a magic link.

```http
POST /v1/email/start
```

### Request

```json
{
  "email": "user@example.com",
  "appId": "APP0...",
  "redirectUrl": "https://yourapp.com/auth/callback"
}
```

The magic link opens `redirectUrl` with a `code` to exchange as above.

---

## Verify the Email Code

```http
POST /v1/email/verify
```

### Request

```json
{
  "email": "user@example.com",
  "otp": "123456",
  "appId": "APP0..."
}
```

The response includes `sessionToken`, `exchangeCode` and `userId`. Three wrong codes lock the address for a while.

---

## Logout

Ends the session of the dashboard cookie sent with the request.

```http
POST /v1/auth/logout
```

To end every session of a user, call `DELETE /v1/me/sessions` with their Bearer token.

## Errors

Errors are JSON with an `error` field:

| Status | `error` | Meaning |
|--------|---------|---------|
| 400 | `invalid_or_expired_code` | The code is unknown, expired or already used |
| 400 | `code_verifier_required` | Sign-in started with a PKCE challenge, so the verifier is needed |
| 400 | `invalid_code_verifier` | The verifier does not match the challenge |
| 429 | `Too many requests` | See the `Retry-After` header |
