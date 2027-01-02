# Contributing

Thank you for helping. For a bug or an idea, open an [issue](https://github.com/nube-auth/nube-auth/issues). For a
larger change, open one before you start, so we can agree on the approach. Report vulnerabilities as described in
[SECURITY.md](SECURITY.md), not in an issue. Please be kind and respectful to everyone here.

## Set Up

You need Node.js 24 and pnpm 12.

```bash
git clone https://github.com/nube-auth/nube-auth.git
cd nube-auth
pnpm install
pnpm build:packages
```

Run `pnpm build:packages` again when you change `auth`, `client`, `components`, `react` or `shared` in `apps/packages`.

`nube-scripts` and `nube-templates` are private submodules for our own deploys and emails. You don't need them, and the
`Justfile` works only with them.

## Run It

The API runs on Cloudflare Workers and on Node. Most changes need only one of them running.

**On Cloudflare's local runtime**, with no database to install:

```bash
cp apps/cf/api/.dev.vars.example apps/cf/api/.dev.vars      # then fill in the empty values
pnpm --filter @nube-auth/cf-api db:migrate:local
pnpm dev:cf
```

**On Node**, with Postgres and Redis:

```bash
cp .env.example .env      # then fill in the empty secrets, and put the same password in DATABASE_URL
docker compose up -d postgres redis
pnpm --filter @nube-auth/api-node db:migrate
pnpm dev:api              # the API
pnpm dev:worker           # background jobs, in a second terminal
```

Either way the API is on http://localhost:8787. Then start the site you need:

| Command | Site | Address |
|---|---|---|
| `pnpm dev:admin` | Admin dashboard | http://localhost:5174 |
| `pnpm dev:user` | User dashboard | http://localhost:5173 |
| `pnpm dev:home` | Home page | http://localhost:4321 |
| `pnpm dev:docs` | Documentation | http://localhost:4322 |

The API starts with any text as the Google keys, but the dashboards sign in with Google, so signing in needs real ones.

## Where Things Are

- `apps/packages/api`: the API. Routes, billing and database queries are here, and shared by both versions
- `apps/packages/api/src/runtime`: the only code that knows where it runs. `cloudflare` and `node` export the same names
- `apps/cf` and `apps/services/api`: what starts the API on each platform, and its migrations
- `apps/packages/client` and `react`: the SDK and hooks published on npm
- `apps/dashboard`: the two dashboards, the home page and the docs

A few rules the code follows:

- Every table has a numeric `id` and a text `public_id`. Only the `public_id` leaves the API
- Check all input with a Zod schema
- Read settings through `config/env.ts`, and add new ones to `.env.example` and `apps/cf/api/.dev.vars.example`
- Log with `createLogger`. Never log secrets, codes or whole request bodies
- Build dashboard pages from `@nube-auth/components`

## Change the Database

Both databases have the same tables. Change `schema.ts` in both `runtime/node` and `runtime/cloudflare`, then make both
migrations. A test fails when the two differ.

```bash
pnpm --filter @nube-auth/api-node db:generate
pnpm --filter @nube-auth/cf-api db:generate
```

## Test

The tests in `apps/packages/api/test` run on both versions. For Node they need a Postgres and a Redis, which they
empty every time:

```bash
docker run --rm -d --name nube-test-postgres -p 15432:5432 \
  -e POSTGRES_USER=nube -e POSTGRES_PASSWORD=nube -e POSTGRES_DB=nube_test postgres:17-alpine
docker run --rm -d --name nube-test-redis -p 16379:6379 redis:7-alpine
```

```bash
pnpm --filter @nube-auth/cf-api test       # Cloudflare, needs neither
pnpm --filter @nube-auth/api-node test     # Postgres and Redis
pnpm test                                  # everything
```

`TEST_DATABASE_URL` and `TEST_REDIS_URL` point them at other ones. The database name must end in `_test`.

A test for shared behaviour goes in `apps/packages/api/test`. Put it in `apps/cf/api/test` or `apps/services/api/test`
only if it is about that platform.

### Page tests

These open every page of the four sites in a real browser, at desktop and phone size. They check that a page loads
without errors, has one title, fits the screen and is accessible. The pages come from the code, so a new one is tested
by itself. They need the docker compose setup running, with the `.env` it uses:

```bash
pnpm --filter @nube-auth/page-tests exec playwright install chromium   # once
docker compose up -d --build
pnpm test:pages
```

Each run adds a sample project to that database, so do not run them against an installation you use.

## Open a Pull Request

1. Branch from `trunk`
2. Add a test that fails without your change
3. Update the docs in `apps/dashboard/docs` if something changes for users
4. Run what CI runs:

   ```bash
   pnpm check            # lint and format; check:fix repairs most of it
   pnpm typecheck
   pnpm test
   ```

5. Open the pull request against `trunk`. Start the title with its kind, such as `fix:`, `feat:` or `docs:`

CI also builds the Docker images and starts them. By contributing you agree that your work is under the
[MIT license](LICENSE).
