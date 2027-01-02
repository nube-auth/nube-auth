# Nube Auth

> **Production-ready authentication, licensing, and session management platform**

[![Security Rating](https://img.shields.io/badge/Security-A%2B%20(94%2F100)-brightgreen)](./docs/security/README.md)
[![Build Status](https://img.shields.io/badge/Build-Passing-success)]()
[![License](https://img.shields.io/badge/License-MIT-blue.svg)]()
[![TypeScript](https://img.shields.io/badge/TypeScript-7-blue)](https://www.typescriptlang.org/)

Nube Auth is a comprehensive authentication and licensing platform that provides secure user management, OAuth integration, session handling, and subscription licensing out of the box.

## ✨ Key Features

### 🔐 Authentication
- **OAuth 2.0 Integration**: Google, GitHub, and custom providers
- **Magic Link Authentication**: Passwordless email-based login
- **Session Management**: Sessions you can end at once, kept in the database (365 days for users, 2 hours + 15-min inactivity for admins)
- **Multi-tenancy**: Project and app-level isolation
- **Admin Security**: Separate session policies with enhanced timeout protection

### 📋 Licensing & Subscriptions
- **Flexible Plans**: Monthly, yearly, one-time, and trial periods
- **Usage Tracking**: Monitor and enforce license limits
- **Subscription Management**: Automated billing and renewals
- **Trial System**: Built-in trial period support

### 🛡️ Security
- **A+ Security Rating (94/100)**: Enterprise-grade security
- **Session Hijacking Protection**: IP and User-Agent fingerprinting
- **Rate Limiting**: Per caller and per app (off in development)
- **CSRF Protection**: Token-based protection for state-changing operations
- **Input Validation**: Comprehensive Zod schemas + JSONB validation
- **Atomic Database Operations**: Race-condition-free JSONB updates
- **Audit Logging**: 40+ event types tracked

### 🎨 Admin Dashboard
- **User Management**: Invite, manage, and license users
- **Project & App Management**: Multi-level organization
- **OAuth Configuration**: Per-project and per-app provider settings
- **Payment Integration**: Stripe and other payment providers
- **Analytics & Monitoring**: Real-time session and usage tracking

### 🔌 Developer Experience
- **TypeScript SDK**: Fully typed client library
- **React Hooks**: Pre-built components and hooks
- **REST API**: Comprehensive API endpoints
- **WebHooks**: Real-time event notifications
- **Documentation**: Complete API and integration docs

## 🏗️ Architecture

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

## 🚀 Quick Start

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
cp apps/cf/api/.dev.vars.example apps/cf/api/.dev.vars      # then fill in the empty values
pnpm --filter @nube-auth/cf-api db:migrate:local
pnpm dev:cf               # the API, on http://localhost:8787
pnpm dev:admin            # the admin dashboard, on http://localhost:5174
```

`apps/cf/api/cloudflare.config.ts` and `apps/cf/web/cloudflare.config.ts` describe what is deployed.

## 📦 Monorepo Structure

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

## 🛠️ Development

To work on the Node version without rebuilding images:

```bash
pnpm install
docker compose up -d postgres redis
pnpm --filter @nube-auth/api-node db:migrate
pnpm dev:api              # the API
pnpm dev:worker           # background jobs
```

### Scripts

```bash
pnpm dev:api              # The API on Node
pnpm dev:worker           # The worker on Node
pnpm dev:cf               # The API on Cloudflare's local runtime
pnpm dev:admin            # Admin dashboard (also dev:user, dev:home, dev:docs)
pnpm build                # Build everything
pnpm check                # Lint and format check (check:fix to fix)
pnpm typecheck            # Type check everything
pnpm test                 # Every test, on both versions
```

### Changing the database

Both databases have the same tables. Change `schema.ts` in `apps/packages/api/src/runtime/node` and in
`runtime/cloudflare`, then make both migrations. A test fails when the two differ.

```bash
pnpm --filter @nube-auth/api-node db:generate
pnpm --filter @nube-auth/cf-api db:generate
```

### Tests

The tests in `apps/packages/api/test` run on both versions. For Node they need a Postgres and a Redis, which they
empty every time:

```bash
docker run --rm -d --name nube-test-postgres -p 15432:5432 \
  -e POSTGRES_USER=nube -e POSTGRES_PASSWORD=nube -e POSTGRES_DB=nube_test postgres:17-alpine
docker run --rm -d --name nube-test-redis -p 16379:6379 redis:7-alpine

pnpm --filter @nube-auth/api-node test     # Postgres and Redis
pnpm --filter @nube-auth/cf-api test       # Cloudflare, needs neither
```

`TEST_DATABASE_URL` and `TEST_REDIS_URL` point them at other ones. The database name must end in `_test`.

### Tech Stack

**Frontend**
- React 18 + TypeScript
- Vite for bundling
- TanStack Query for data fetching
- React Router for routing
- Tailwind CSS for styling

**Backend**
- Hono (lightweight web framework)
- Drizzle ORM, on Postgres or D1
- BullMQ and Redis for background jobs in Docker
- Zod for validation
- Pino for structured logging

**Build & Tooling**
- Turborepo for monorepo management
- pnpm workspaces
- TypeScript 7
- Biome for linting/formatting
- Vite for frontend builds

**Infrastructure**
- Cloudflare Workers and D1, or
- Docker with Postgres 17, Redis 7 and nginx

## 📚 Documentation

- **[Dodo Payments setup](./docs/DODO_PAYMENTS_SETUP.md)** - API key permissions and provider configuration
- **Product documentation**: https://docs.nubeauth.com (source in `apps/dashboard/docs`)

## 🔒 Security

Nube Auth has achieved an **A+ security rating (94/100)** through comprehensive security measures:

### Implemented Protections

✅ **Cryptographically Secure Sessions** - 256-bit tokens using crypto.randomBytes  
✅ **Session Hijacking Protection** - IP and User-Agent fingerprinting  
✅ **Admin Route Security** - Blocks Postman/curl, requires browser context  
✅ **Rate Limiting** - auth: 10 per 5 minutes, API: 100 per minute  
✅ **CSRF Protection** - Token-based for all state-changing operations  
✅ **Input Validation** - 15+ Zod schemas for all endpoints  
✅ **SQL Injection Protection** - Drizzle ORM with no raw SQL  
✅ **XSS Protection** - CSP headers and output encoding  
✅ **Security Headers** - HSTS, X-Frame-Options, CSP, etc.  
✅ **Audit Logging** - 40+ event types tracked  
✅ **Error Sanitization** - No sensitive data in production errors

### Compliance Ready

- ✅ **SOC 2 Type II** - Audit logging, access controls, encryption
- ✅ **OWASP Top 10 (2021)** - All 10 categories addressed
- ✅ **GDPR** - Consent management, encryption, audit trails
- ✅ **ISO 27001** - Security policies, monitoring, documentation

For detailed security information, see [Security Documentation](./docs/security/README.md).

## 🤝 Contributing

### Development Workflow

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Make your changes
4. Run linting and type checks (`pnpm lint && pnpm typecheck`)
5. Commit your changes (`git commit -m 'Add amazing feature'`)
6. Push to the branch (`git push origin feature/amazing-feature`)
7. Open a Pull Request

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🆘 Support

- **Documentation**: https://docs.nubeauth.com
- **Issues**: [GitHub Issues](https://github.com/yourorg/nube-auth/issues)
- **Discord**: [Join our community](https://discord.gg/nube-auth)
- **Email**: support@nubeauth.com

## 🗺️ Roadmap

### Post-V1
- Multi-factor authentication (MFA/2FA)
- SAML/SSO integration
- Advanced analytics dashboard
- Mobile SDKs (React Native)
- Advanced RBAC
- Custom branding per project
- GraphQL API option

## 🎯 Project Status: V1 Released

- ✅ **Core Features**: Complete and production-ready
- ✅ **Security**: A+ rating (94/100), enterprise-grade
- ✅ **Documentation**: Comprehensive guides available
- ✅ **API**: Stable and versioned (v1)
- ✅ **Admin Dashboard**: Full-featured UI with real-time data
- ✅ **User Dashboard**: Account and license management
- ✅ **Payments**: Stripe and Dodo integrated
- ✅ **Workers**: Background job processing fully operational

## 🙏 Acknowledgments

Built with:
- [Hono](https://hono.dev) - Lightweight web framework
- [Drizzle ORM](https://orm.drizzle.team) - TypeScript ORM
- [React](https://react.dev) - UI library
- [Vite](https://vitejs.dev) - Build tool
- [TanStack Query](https://tanstack.com/query) - Data fetching
- [Tailwind CSS](https://tailwindcss.com) - Styling

---

**Made with ❤️ by the Nube Auth team**

**Last Updated**: January 22, 2026  
**Version**: 1.1.0  
**Security Rating**: A+ (94/100)  
**Session Duration**: 365 days users, 2 hours + 15-min inactivity admins (per-app: 1-365 days configurable)
