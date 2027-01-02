// Copies the four frontend builds into site/<app>/ for the web Worker.
// Build them first, for example: pnpm turbo build --filter=@nube-auth/cf-web^...
import { cpSync, existsSync, globSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { withScriptHashes } from "./script-hashes.mjs";

const root = join(import.meta.dirname, "..");
const dashboards = join(root, "../../dashboard");
const out = join(root, "site");

const sources = {
	home: join(dashboards, "home/dist"),
	admin: join(dashboards, "admin/dist"),
	user: join(dashboards, "user/dist"),
	docs: join(dashboards, "docs/.vitepress/dist"),
};

// Pages/Vercel routing files: the Worker does this routing itself.
const skip = new Set(["_headers", "_redirects"]);

const missing = Object.entries(sources).filter(([, dir]) => !existsSync(join(dir, "index.html")));
if (missing.length > 0) {
	for (const [app, dir] of missing) console.error(`[assemble] ${app}: no build at ${dir}`);
	console.error("[assemble] build the dashboards first: pnpm turbo build --filter=@nube-auth/cf-web^...");
	process.exit(1);
}

rmSync(out, { recursive: true, force: true });
for (const [app, dir] of Object.entries(sources)) {
	cpSync(dir, join(out, app), { recursive: true, filter: (src) => !skip.has(basename(src)) });
	console.log(`[assemble] ${app} <- ${dir}`);
}

// The dashboards get a nonce from the Worker instead.
for (const app of ["home", "docs"]) {
	for (const page of globSync("**/*.html", { cwd: join(out, app) })) {
		const file = join(out, app, page);
		writeFileSync(file, withScriptHashes(readFileSync(file, "utf8")));
	}
}
