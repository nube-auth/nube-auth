import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { APP_ID_HEADER } from "../config/constants.ts";
import { appQueries, getDb } from "../db/index.ts";

type App = Awaited<ReturnType<typeof appQueries.findByPublicId>> | undefined;

/** Which app the caller says it is: ?app=<id>, or the X-Nube-App-Id header. */
export const appResolverMiddleware = createMiddleware((c: Context, next) => {
	const appId = c.req.query("app") || c.req.header(APP_ID_HEADER);
	if (appId) c.set("appId", appId);
	return next();
});

/** That app's row, or undefined. Read at most once per request, however many checks need it. */
export function requestApp(c: Context): Promise<App> {
	const appId = c.get("appId") as string | undefined;
	if (!appId) return Promise.resolve(undefined);
	let app = c.get("requestApp") as Promise<App> | undefined;
	if (!app) {
		app = appQueries.findByPublicId(getDb(), appId);
		c.set("requestApp", app);
	}
	return app;
}
