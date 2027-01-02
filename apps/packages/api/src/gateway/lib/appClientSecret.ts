import { coreClient } from "./core-client";

/**
 * The app's client-secret hash. The Redis read-through cache (5 minutes) is gone: core is
 * in-process and this is one D1 read, so a regenerated or deactivated secret applies at once.
 */
export async function getClientSecretHash(appId: string): Promise<{ hash: string | null; isActive: boolean }> {
	const result = await coreClient.edge<{ hash: string | null; isActive: boolean }>(
		"GET",
		`/v1/edge/apps/${encodeURIComponent(appId)}/client-secret-hash`,
	);
	if (result.status !== 200) return { hash: null, isActive: false };
	return result.data;
}
