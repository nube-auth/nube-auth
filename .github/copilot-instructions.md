# Instructions for AI Assistants

Nube Auth gives apps sign-in, licensing and payments. One API runs in two places: on Cloudflare Workers with D1, and on
Node with Postgres and Redis. Every change must work on both. [CONTRIBUTING.md](../CONTRIBUTING.md) has the setup, the
commands and how to test.

## Where Things Are

- `apps/packages/api/src`: the API, written with Hono and Drizzle. `routes` holds the endpoints, `billing` the payment
  providers, `db/queries.ts` the queries, `middleware` the session, CSRF and rate limit checks
- `apps/packages/api/src/runtime/cloudflare` and `runtime/node`: the only code that knows where it runs. Both export the
  same names, imported as `#runtime/...`. Elsewhere use only what works on both, such as `fetch` and `node:crypto`
- `apps/packages/api/test`: tests that run on both. `apps/cf/api` and `apps/services/api` start the API and hold the
  migrations
- `apps/packages/client` and `react`: published on npm, so other people's apps depend on them
- `apps/packages/components`: shared UI. `apps/dashboard`: admin, user, home and docs

## Rules for the API

- Return `public_id`, never the numeric `id`. Route parameters take public IDs too
- Check all input with Zod
- `middleware/admin-access.ts` checks that the caller belongs to the project or app in an admin route's path, and is an
  owner or admin to change it. A route without one of them in its path must check this itself. Filter every query by the
  project or app
- Read settings through `config/env.ts`, not `process.env`. Add new ones to `.env.example` and
  `apps/cf/api/.dev.vars.example`
- Get the database with `getDb()`, and put shared queries in `db/queries.ts`
- Write related rows together with `atomic()` from `db/index.ts`: D1 has no interactive transactions. Make jobs and
  incoming webhooks safe to run twice
- Send emails and webhooks through the job queue (`enqueueEmail`, `fireWebhookEvent`), not inside the request
- Log with `createLogger` from `platform/logger.ts`, and errors with `serializeError`. Never log secrets, codes, tokens
  or whole request bodies
- Answer errors with `{ error: "text" }` and no internal details
- Encrypt stored secrets with `db/secret-box.ts`

## Rules for the Dashboards

- Build pages from `@nube-auth/components`. Don't copy its components, and use its `Select`, not a native `<select>`
- Style with Tailwind and the theme's names. Colors live in `tokens.css`, in `apps/packages/components/src/styles`
- Call the API with the hooks in `src/hooks`, or `pingpong` from `src/lib/pingpong.ts`. Requests that change something
  need `csrfHeaders()`

## Changing Things

- Change a table in both `schema.ts` files and make both migrations
- Internal code needs no compatibility layer: change it and every caller. The `/v1` API, the webhooks and the npm
  packages are used by live apps, so say clearly when a change breaks them
- Add a test that fails without the change. Update `apps/dashboard/docs` when users will notice it
- This repository is public. Keep secrets, customer data and details of unfixed vulnerabilities out of code, commits
  and pull requests

## Quick Reference

### IDs

`USR0...` user, `PRJ0...` project, `APP0...` app, `LIC0...` license, `PLN0...` plan, `PRC0...` price. The others are in
`apps/packages/shared/src/id.ts`.

### Ports (Development)

- API: `8787`
- Admin dashboard: `5174`
- User dashboard: `5173`
- Home page: `4321`
- Docs: `4322`

### Database Schema

- All main tables have `id` (internal, autoincrement) and `public_id` (external, unique string)
- Foreign keys use internal IDs
- API responses use public IDs
