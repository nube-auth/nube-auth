# Two images: `--target api` (the API, the worker and the migration) and `--target web` (the sites).
# docker-compose.yml puts them together with Postgres and Redis.

FROM node:24-alpine AS base
RUN npm install -g pnpm@12.16.1
WORKDIR /app
COPY . .

FROM base AS build-api
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
	pnpm install --frozen-lockfile --filter nube-auth --filter "@nube-auth/api-node..."
RUN pnpm exec turbo build --filter=@nube-auth/api-node

FROM base AS build-web
# The home page and the docs link to this domain's sites. The dashboards read theirs at startup.
ARG NUBE_DOMAIN=nubeauth.com
ENV PUBLIC_NUBE_DOMAIN=$NUBE_DOMAIN
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
	pnpm install --frozen-lockfile --filter nube-auth --filter "@nube-auth/dashboard-*..."
RUN pnpm exec turbo build --env-mode=loose --filter="@nube-auth/dashboard-*" \
	&& node apps/cf/web/scripts/assemble-site.mjs

FROM nginx:1-alpine AS web
COPY docker/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build-web /app/apps/cf/web/site /usr/share/nginx/html
EXPOSE 4321 4322 5173 5174

FROM node:24-alpine AS api
WORKDIR /app
COPY --from=build-api /app/apps/services/api/migrations ./migrations
COPY --from=build-api /app/apps/services/api/dist ./dist
USER node
EXPOSE 8787
# The same image also runs `node dist/worker.js` and `node dist/migrate.js`.
CMD ["node", "dist/server.js"]
