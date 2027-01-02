# Nube Auth

[![Lint, Typecheck & Test](https://github.com/nube-auth/nube-auth/actions/workflows/build-verify.yml/badge.svg?branch=trunk)](https://github.com/nube-auth/nube-auth/actions/workflows/build-verify.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Sign-in, licensing and payments for your apps. Use the hosted version at [nubeauth.com](https://www.nubeauth.com/),
or run it yourself with Docker or on Cloudflare Workers.

## Features

- **Sign-in**: Google, GitHub, and email codes with links. One-time codes and PKCE for websites, native apps,
  command line tools and browser extensions
- **Sessions**: kept in the database, so ending one works at once. Each app sets its own length, from 1 to 365 days
- **Licenses**: plans with your own features, monthly, yearly or one-time prices, and trials
- **Payments**: checkout, subscriptions, refunds and promo codes through Stripe or Dodo Payments
- **Webhooks**: signed events to your app when users, licenses or subscriptions change
- **Dashboards**: one to manage projects, apps, users and your team, and one where users see their own account
- **For developers**: a [TypeScript SDK](apps/packages/client), [React hooks](apps/packages/react) and a
  [REST API](https://docs.nubeauth.com/api/rest)

To add Nube Auth to an app, start with the [documentation](https://docs.nubeauth.com). The rest of this page is about
running and changing Nube Auth itself.

## Architecture

One API that runs in two places. Pick either; the behaviour and the tests are the same.

| | On Cloudflare | In Docker |
|---|---|---|
| API | a Worker (`apps/cf/api`) | a Node server (`apps/services/api`) |
| Background jobs | the same Worker, with a cron trigger for retries | a separate `worker` process (BullMQ) |
| Database | D1 | Postgres |
| Job queue and rate limits | D1 and the rate limit binding | Redis |
| Dashboards, home page, docs | a Worker (`apps/cf/web`) | nginx (`docker/nginx.conf.template`) |

The API itself is in `apps/packages/api`. Only `src/runtime/cloudflare` and `src/runtime/node` know where
they run: both export the same names, and the build picks one. Sessions are in the database on both.

## Quick Start

### With Docker

You need Docker with Compose, or Kiri, which takes the same commands.

```bash
git clone https://github.com/nube-auth/nube-auth.git
cd nube-auth
cp .env.example .env      # then fill in the empty secrets
docker compose up -d --build
```

This starts Postgres, Redis, the API, a worker and the four sites, and creates the database tables:

- **Admin Dashboard**: http://localhost:5174
- **User Dashboard**: http://localhost:5173
- **API**: http://localhost:8787
- **Home page** and **docs**: http://localhost:4321 and http://localhost:4322

The dashboards sign in with Google, so put your own Google keys in `.env` first. Your apps can also sign people in
by email, which needs an email API: without one no email is sent, and the log leaves the code out on purpose.

#### Running it on a server

1. Put an HTTPS proxy (Caddy, nginx, Cloudflare Tunnel) in front. The ports only listen on the machine itself.
2. In `.env`, set `NODE_ENV=production`, the public addresses, and `CLIENT_IP_HEADER` to the header your proxy
   always overwrites with the caller's address. Never let callers reach the API around the proxy.
3. Set `NUBE_DOMAIN`, then run `docker compose up -d --build`. Run the same command for each new version.
4. Back up the `postgres` volume, and keep `PAYMENT_CONFIGS_KEY` somewhere safe as well: without it the stored
   payment and sign-in secrets cannot be read.

More jobs than one worker can handle: `docker compose up -d --scale worker=3`.

### On Cloudflare

You need Node.js 24 and pnpm 12. To run it on your machine:

```bash
pnpm install
pnpm build:packages       # once, and again when a shared package changes
cp apps/cf/api/.dev.vars.example apps/cf/api/.dev.vars      # then fill in the empty values
pnpm --filter @nube-auth/cf-api db:migrate:local
pnpm dev:cf               # the API, on http://localhost:8787
pnpm dev:admin            # the admin dashboard, on http://localhost:5174
```

`apps/cf/api/cloudflare.config.ts` and `apps/cf/web/cloudflare.config.ts` describe what is deployed.

## Monorepo Structure

```
nube-auth/
├── apps/
│   ├── cf/
│   │   ├── api/          # The API as a Worker: config, D1 migrations
│   │   └── web/          # The four sites as one Worker
│   ├── services/
│   │   └── api/          # The API on Node: server, worker, Postgres migrations
│   ├── packages/
│   │   ├── api/          # The API itself, and the tests both versions must pass
│   │   ├── auth/         # Google and GitHub sign-in, session tokens
│   │   ├── client/       # TypeScript SDK
│   │   ├── react/        # React hooks
│   │   ├── components/   # Shared UI components
│   │   └── shared/       # Shared utilities
│   └── dashboard/
│       ├── admin/        # Admin dashboard (React + Vite)
│       ├── user/         # User dashboard (React + Vite)
│       ├── home/         # Home page (Astro)
│       └── docs/         # Documentation (VitePress)
├── docker/               # nginx config for the sites
├── Dockerfile
└── docker-compose.yml
```

## Documentation

- [docs.nubeauth.com](https://docs.nubeauth.com): using Nube Auth in your app, the REST API and self-hosting.
  The source is in [`apps/dashboard/docs`](apps/dashboard/docs)
- [Dodo Payments setup](docs/DODO_PAYMENTS_SETUP.md): API key permissions and webhooks
- [Contributing](CONTRIBUTING.md): development setup, tests and database changes

## Security

[How Nube Auth protects sign-in, sessions and stored secrets](https://docs.nubeauth.com/security/overview).
To report a vulnerability, follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to start.

## Ideas for Later

Nothing here has a date: two-factor sign-in, SAML single sign-on, mobile SDKs, finer roles, branding per project.

## Support

- [GitHub Issues](https://github.com/nube-auth/nube-auth/issues) for bugs and requests
- support@nubeauth.com for everything else

## License

[MIT](LICENSE)
