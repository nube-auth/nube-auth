import { createHash } from "node:crypto";
import * as hugeicons from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import type { Plugin } from "vite";

function toIconId(name: string) {
	return name
		.replace(/FreeIcons$/, "")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
		.replace(/([a-z\d])([A-Z])/g, "$1-$2")
		.replace(/([a-zA-Z])(\d+)/g, "$1-$2")
		.toLowerCase();
}

function toSvg(icon: IconSvgElement) {
	const elements = icon.map(([tag, attributes]) => {
		const attrs = Object.entries(attributes)
			.filter(([name]) => name !== "key")
			.map(([name, value]) => {
				const attribute = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
				const escaped = String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
				return `${attribute}="${escaped}"`;
			})
			.join(" ");
		return `<${tag} ${attrs}/>`;
	});
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">${elements.join("")}</svg>`;
}

export function entityIconAssets(): Plugin {
	const files = new Map<string, string>();
	const ids: string[] = [];
	// Hugeicons exports multiple API names for each entry. FreeIcons is the catalog's named set.
	for (const [name, icon] of Object.entries(hugeicons)) {
		if (!name.endsWith("FreeIcons") || !Array.isArray(icon)) continue;
		const id = toIconId(name);
		const filename = `${id}.svg`;
		const svg = toSvg(icon as IconSvgElement);
		const existing = files.get(filename);
		if (existing === svg) continue; // Some icons are exported under two spellings
		if (existing) throw new Error(`Duplicate Hugeicons ID: ${id}`);
		files.set(filename, svg);
		ids.push(id);
	}

	if (!ids.length) throw new Error("The Hugeicons catalog is empty");
	files.set("index.json", JSON.stringify(ids.sort()));
	const hash = createHash("sha256");
	for (const [filename, source] of files) hash.update(filename).update(source);
	const directory = `assets/entity-icons-${hash.digest("hex").slice(0, 12)}`;

	return {
		name: "entity-icon-assets",
		config: () => ({ define: { __ENTITY_ICON_PATH__: JSON.stringify(`/${directory}`) } }),
		configureServer(server) {
			server.middlewares.use(`/${directory}`, (req, res, next) => {
				if (req.method !== "GET" && req.method !== "HEAD") return next();

				const filename = req.url?.split("?")[0]?.slice(1) ?? "";
				const source = files.get(filename);
				if (source === undefined) {
					res.statusCode = 404;
					res.end();
					return;
				}

				res.setHeader("Content-Type", filename === "index.json" ? "application/json" : "image/svg+xml");
				res.end(req.method === "HEAD" ? undefined : source);
			});
		},
		generateBundle() {
			for (const [filename, source] of files) {
				this.emitFile({ type: "asset", fileName: `${directory}/${filename}`, source });
			}
		},
	};
}
