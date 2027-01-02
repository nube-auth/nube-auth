---
description: Settings for your own installation
---

# Environment Variables

Docker Compose reads these from `.env`. Start from `.env.example` in the repository.

Make each secret with:

```bash
openssl rand -hex 32
```

## Required

The API does not start without these.

| Variable | Description |
|----------|-------------|
| `SESSION_SECRET` | Signs the dashboards' cookies |
| `OTP_PEPPER` | Protects emailed codes |
| `PAYMENT_CONFIGS_KEY` | Encrypts secrets in the database. 64 hex characters |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Sign-in with Google, also for the dashboards |
| `EMAIL_API_KEY` | Key of your email API. Any text if you don't send email |
| `POSTGRES_PASSWORD` | For Docker Compose. Letters and digits only |
| `DATABASE_URL`, `REDIS_URL` | Docker Compose sets these itself |

## Addresses

| Variable | Default | Description |
|----------|---------|-------------|
| `GATEWAY_PUBLIC_URL` | `http://localhost:8787` | The API |
| `ADMIN_DASHBOARD_URL` | `http://localhost:5174` | The admin dashboard |
| `USER_DASHBOARD_URL` | `http://localhost:5173` | The user dashboard |
| `FRONTEND_URL` | `http://localhost:5173` | Where a magic link leads when the app gave no address, or the link no longer works |
| `HOME_URL` | `http://localhost:4321` | The home page |
| `DOCS_URL` | `http://localhost:4322` | The docs |
| `NUBE_DOMAIN` | `nubeauth.com` | The domain the home page and docs link to. Read when the images are built |

With `NODE_ENV=production`, the two dashboard addresses must not be on localhost.

## General

| Variable | Default | Description |
|----------|---------|-------------|
| `NODE_ENV` | `production` | `development` allows localhost sites and turns rate limits off. `.env.example` sets it |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `CLIENT_IP_HEADER` | - | Behind a proxy: the header with the caller's address, such as `x-real-ip`. `x-forwarded-for` is not accepted |
| `COOKIE_DOMAIN` | - | `.example.com` shares the dashboards' cookies across subdomains. Empty keeps them on the API's host |
| `COOKIE_NAMESPACE` | - | Keeps the cookies of two installations on one domain apart |
| `DATABASE_POOL_SIZE` | `20` | Database connections per process |
| `PAYMENT_CONFIGS_KEY_PREVIOUS` | - | The old key, while you change `PAYMENT_CONFIGS_KEY` |

## GitHub

| Variable | Description |
|----------|-------------|
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Sign-in with GitHub. See [OAuth Providers](/authentication/oauth-providers#github) |

## Email

| Variable | Default | Description |
|----------|---------|-------------|
| `EMAIL_API_BASE_URL` | - | Address of your [email API](/authentication/magic-links#self-hosting). Empty sends no email |
| `EMAIL_FROM` | `noreply@localhost` | The sender |

## Times

All in seconds.

| Variable | Default | Description |
|----------|---------|-------------|
| `SESSION_TTL_SECONDS` | `31536000`, and `604800` for sign-ins by email | How long an unused session lasts |
| `CORE_SESSION_TTL_SECONDS` | `31536000` | How long a sign-in with Google or GitHub lasts at first |
| `SESSION_REFRESH_THRESHOLD_SECONDS` | `2592000` | How old the last extension must be before a sign-in is extended again |
| `ADMIN_SESSION_TTL_SECONDS` | `7200` | Admin dashboard: longest session |
| `ADMIN_INACTIVITY_TIMEOUT_SECONDS` | `3600` | Admin dashboard: longest time without use |
| `EMAIL_CODE_TTL_SECONDS` | `600` | Emailed codes and magic links |
| `OAUTH_STATE_TTL_SECONDS` | `600` | Time to finish a sign-in at Google or GitHub |

In development, admin sessions last 7 days.

## Payment Playground

Real payment keys are entered in the admin dashboard, per project. These are only for the test page:

| Variable | Description |
|----------|-------------|
| `ENABLE_PAYMENT_PLAYGROUND` | `true` turns the test page on. It is always on in development |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` | Stripe test keys |
| `DODO_API_KEY` | Dodo test key |

## Lost Two-Factor Codes

Someone who has lost their authenticator app and their recovery codes can set up new ones after you remove the old ones from the database. Make sure first that it is really them who asks.

```sql
DELETE FROM two_factor WHERE user_id = (SELECT id FROM users WHERE primary_email = 'them@example.com');
```
