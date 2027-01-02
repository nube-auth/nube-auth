---
title: Docker Deployment
description: Run Nube Auth with Docker Compose
---

You need Docker with Compose. The images are built on your machine from the repository.

## Quick Start

```bash
git clone https://github.com/nube-auth/nube-auth.git
cd nube-auth
cp .env.example .env
```

Fill in the empty secrets in `.env`, then start everything:

```bash
docker compose up -d --build
```

| Service | What it does | Address |
|---------|--------------|---------|
| `api` | The API | `http://localhost:8787` |
| `web` | Admin dashboard | `http://localhost:5174` |
| | User dashboard | `http://localhost:5173` |
| | Home page and docs | `http://localhost:4321` and `http://localhost:4322` |
| `worker` | Background jobs, such as emails and webhooks | |
| `migrate` | Updates the database tables, then stops | |
| `postgres` | The database | `localhost:5432` |
| `redis` | Job queue and rate limits | `localhost:6379` |

The dashboards sign in with Google, so [add your Google keys](/authentication/oauth-providers#google) first.

## On a Server

The ports are open only on the machine itself.

1. Put an HTTPS proxy in front, such as Caddy or nginx.
2. In `.env`, set `NODE_ENV=production` and the public addresses.
3. Set `CLIENT_IP_HEADER` to the header in which your proxy always writes the caller's address, and let nobody reach the API around the proxy.
4. Set `NUBE_DOMAIN`, so that the home page and docs link to your own sites.
5. Run `docker compose up -d --build`.

Run the same command again for each new version. It also updates the database.

## Backups

Back up the `postgres` volume. Keep `PAYMENT_CONFIGS_KEY` somewhere safe as well: without it, the payment keys and app secrets in the database cannot be read.

## Health Checks

| Address | Answer |
|---------|--------|
| `/live` | 200 while the API runs |
| `/ready` | 200 when the database answers, otherwise 503 |
| `/health` | The same details as `/ready`, always with status 200 |

Docker Compose already checks `/ready`.

## More Jobs at Once

```bash
docker compose up -d --scale worker=3
```

## Without Docker

Nube Auth also runs on Cloudflare Workers. See the [README](https://github.com/nube-auth/nube-auth#on-cloudflare).

## Next Steps

- [Environment Variables](/self-hosting/environment)
