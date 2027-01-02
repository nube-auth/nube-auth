---
title: Sessions API
description: Session endpoints reference
---

All of these take the user's session token:

```
Authorization: Bearer SESSION_TOKEN
```

From a browser, also add `?app=APP0...` to the address. See [Calls From a Browser](/api/rest#calls-from-a-browser).

## List Sessions

```http
GET /v1/me/sessions
```

The current session comes first, then the most recently used.

```json
{
  "sessions": [
    {
      "id": "SES0...",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "lastSeenAt": "2026-01-01T12:00:00.000Z",
      "expiresAt": "2026-01-29T00:00:00.000Z",
      "isCurrent": true,
      "ipAddress": "203.0.113.7",
      "userAgent": "Mozilla/5.0 ...",
      "country": "DE"
    }
  ]
}
```

`ipAddress`, `userAgent` and `country` can be `null`. `country` is known only when requests come through Cloudflare.

## End a Session

```http
DELETE /v1/me/sessions/:sessionId
```

```json
{
  "message": "Session revoked",
  "currentSessionRevoked": false
}
```

## End All Sessions

```http
DELETE /v1/me/sessions
```

This includes the current session.

```json
{
  "message": "All sessions revoked",
  "revoked": 3
}
```

## Errors

| Status | `error` | Meaning |
|--------|---------|---------|
| 400 | `Invalid session id` | The ID does not look like a session ID |
| 401 | `Unauthorized` or `Invalid session` | The token is missing, unknown or has ended |
| 404 | `Session not found` | The user has no session with this ID |
