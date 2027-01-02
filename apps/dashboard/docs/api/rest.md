---
title: REST API
description: Nube Auth REST API reference
---

## Base URL

```
Production: https://api.nubeauth.com/v1
Self-hosted: https://your-domain/v1
```

## Authentication

Most requests take a Bearer token. For a signed-in user it is their session token:

```bash
curl https://api.nubeauth.com/v1/me \
  -H "Authorization: Bearer SESSION_TOKEN"
```

From your own backend it is the app's client secret:

```bash
curl https://api.nubeauth.com/v1/app/APP0.../plans \
  -H "Authorization: Bearer APP_CLIENT_SECRET"
```

### Calls From a Browser

Add the app's ID to the address, and list your site under **CORS origins** in the app's settings. Without it, the browser blocks the answer:

```
https://api.nubeauth.com/v1/me?app=APP0...
```

## Responses

Responses are JSON. Errors have an `error` field, and sometimes a `message`:

```json
{
  "error": "Too many requests",
  "message": "Rate limit exceeded. Try again in 60 seconds.",
  "retryAfter": 60
}
```

## Status Codes

| Code | Meaning |
|------|---------|
| 200 | Success |
| 201 | Created |
| 400 | Bad Request |
| 401 | Unauthorized |
| 403 | Forbidden |
| 404 | Not Found |
| 429 | Rate Limited |
| 500 | Server Error |

## Rate Limiting

Limits are counted per address and endpoint:

- **Sign-in and email endpoints**: 10 requests per 5 minutes
- **Other endpoints**: 100 requests per minute

A backend that also sends its client secret as `X-Nube-App-Secret`, with the app's ID in `X-Nube-App-Id`, is counted per app instead and gets 1,000 requests in the same windows.

Responses carry the limit, and a refused request says when to try again:

```
X-Nube-RateLimit-Limit: 100
Retry-After: 60
```

## API Endpoints

### Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/auth/start` | Start sign-in with a provider |
| POST | `/auth/token` | Exchange a code for a session token |
| POST | `/email/start` | Email a sign-in code and magic link |
| POST | `/email/verify` | Sign in with the emailed code |
| POST | `/auth/logout` | End a dashboard session |

### Current user

These take the user's session token as a Bearer token.

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/me` | Get the user |
| PATCH | `/me` | Update the user |
| GET | `/me/sessions` | List sessions |
| DELETE | `/me/sessions/:sessionId` | End one session |
| DELETE | `/me/sessions` | End every session |
| GET | `/me/subscription` | Get the subscription |
| POST | `/me/subscription/cancel` | Cancel it at the end of the period |
| POST | `/me/subscription/resume` | Undo a cancellation |
| GET | `/license/:appId` | Get the user's license in an app |
| POST | `/payment/checkout` | Start a checkout |
| POST | `/payment/validate-promo` | Check a promo code. Needs no session token |

### Licenses

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/license/check` | Check a license by `licenseId`, `appId` and `deviceId`, as a signed-in user |

### Your backend

These take the app's client secret as a Bearer token. Never use it in a browser.

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/app/:appId/plans` | List plans |
| GET | `/app/:appId/plans/:planId/prices` | List a plan's prices |
| GET | `/app/:appId/users` | List users with a license |
| GET | `/app/:appId/users/:userId` | Get a user of the app |
| GET | `/app/:appId/users/:userId/license` | Get a user's license |
| GET | `/app/:appId/users/:userId/licenses` | List a user's licenses |
| POST | `/app/:appId/users/:userId/licenses` | Grant a license for a number of days, if the app allows several per user |
| GET | `/app/:appId/users/:userId/subscriptions` | List a user's subscriptions |
| POST | `/app/:appId/users/:userId/subscriptions/:subscriptionId/cancel` | Cancel a subscription at the end of the period |
| POST | `/app/:appId/users/:userId/subscriptions/:subscriptionId/resume` | Undo a cancellation |

These take the app's service token in the `X-Nube-Service-Token` header instead:

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/s2s/users/provision` | Find or create a user of the app by email |
| POST | `/payment/checkout-guest` | Start a checkout for someone who is not signed in |

See [Authentication](/api/authentication) for request and response details.
