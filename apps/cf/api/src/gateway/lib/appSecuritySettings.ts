import { serializeError } from "@nube-auth/shared";
import { createLogger } from "../../platform/logger.ts";
import { coreClient } from "./core-client";

const log = createLogger("gateway:app-security-settings");

export interface AppSecuritySettings {
	corsOrigins: string[];
	allowedHosts: string[];
}

/**
 * The app's CORS origins and allowed hosts. The Redis read-through cache (1 hour) is gone:
 * core is in-process and this is one D1 read, so changes to an app apply at once.
 */
export async function getAppSecuritySettings(appId: string): Promise<AppSecuritySettings | null> {
	try {
		const result = await coreClient.edge<AppSecuritySettings>(
			"GET",
			`/v1/edge/apps/${encodeURIComponent(appId)}/security-settings`,
		);
		if (result.status === 404) return null;
		if (result.status !== 200) throw new Error(`Core security settings failed: ${result.status}`);
		return result.data;
	} catch (error) {
		log.error({ err: serializeError(error as Error), appId }, "Failed to fetch app security settings");
		throw error;
	}
}
