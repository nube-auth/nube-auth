# Home Page

The site at [nubeauth.com](https://www.nubeauth.com/), built with Astro as static files.

```bash
pnpm dev:home                                    # from the repository root, on http://localhost:4321
pnpm --filter @nube-auth/dashboard-home build    # into dist/
```

It is served by the web Worker (`apps/cf/web`) on Cloudflare and by nginx in Docker.

## Settings

They are read when the site is built. `PUBLIC_NUBE_DOMAIN` sets the domain all links use, `nubeauth.com` by default.
To change one link only:

- `PUBLIC_SITE_URL`: this site
- `PUBLIC_ADMIN_URL`: admin dashboard
- `PUBLIC_USER_URL`: user dashboard
- `PUBLIC_DOCS_URL`: documentation
- `PUBLIC_GATEWAY_URL`: the API
- `PUBLIC_ENV_TAG`: the badge text, such as `Staging`
