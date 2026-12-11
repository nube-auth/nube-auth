import { pingpong } from "../packages/auth/dist/pingpong.js";

// Browser-only transport for the shared SDK when bundled into the dashboards.
export default {
	send({ url, ...options }: { url: string } & Parameters<typeof pingpong>[1]) {
		const headers = new Headers(options.headers);
		// The SDK sets a JSON content type even on reads. Removing it avoids a CORS preflight for session checks.
		if (options.method === "GET" || options.method === "HEAD") headers.delete("content-type");
		return pingpong(url, { ...options, headers: Object.fromEntries(headers) });
	},
};
