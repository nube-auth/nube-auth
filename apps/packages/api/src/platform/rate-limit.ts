import { hitCounter } from "#runtime/rate-limit.ts";
import { createLogger } from "./logger.ts";

const log = createLogger("rate-limit");

/**
 * True while the identifier has made at most `limit` calls to the bucket in the window. Fails open,
 * because the email code checks behind it have their own attempt limits.
 */
export const rateLimit = {
	async checkLimit(identifier: string, bucket: string, limit: number, windowSeconds: number): Promise<boolean> {
		try {
			const { count } = await hitCounter(`${bucket}:${identifier.trim().toLowerCase()}`, windowSeconds);
			return count <= limit;
		} catch (error) {
			log.error({ err: error, bucket }, "Rate limit check failed, allowing request");
			return true;
		}
	},
};
