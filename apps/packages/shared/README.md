# @nube-auth/shared

Types, constants and helpers shared by the API, the dashboards and the other packages. Private to this repository.

- **Public IDs**: `id.user()` makes `USR0...`, `id.app()` makes `APP0...`. `src/id.ts` has every kind and its prefix
- **Schemas and types**: the Zod schemas of what the API returns, in `src/types`
- **Constants**: license, subscription and billing values, roles, and the limits for session length and email codes
- **Errors and logs**: `createLogger`, `serializeError` and the API's error shape
- **Secrets**: `encrypt`, `decrypt` and `maskSecret`

`@nube-auth/shared/outbound-url` refuses webhook addresses that point into a private network. It runs only on a server,
so it has its own import and stays out of the dashboards' bundle.
