import type { User } from "@nube-auth/shared";
import { serializeError } from "@nube-auth/shared";
import { corePingpong } from "../../platform/core-bridge.ts";
import { createLogger } from "../../platform/logger.ts";

const log = createLogger("core-client");

/**
 * The gateway's client for core. Core runs in the same Worker, so these are in-process calls
 * (platform/core-bridge.ts) where they used to be S2S HTTP requests.
 */
export class CoreClient {
	private async request<T>(method: string, path: string, body?: Record<string, unknown>): Promise<T> {
		const headers: Record<string, string> = { "Content-Type": "application/json" };

		try {
			const response = await corePingpong(path, {
				method,
				headers,
				...(body ? { body } : {}),
			});

			if (!response.ok()) {
				throw new Error(`Core API error: ${response.status} ${response.statusText}`);
			}

			// v1.4.0+: response.data is auto-parsed JSON
			return response.data as T;
		} catch (error) {
			log.error({ method, path, err: serializeError(error as Error) }, "CoreClient request failed");
			throw error;
		}
	}

	/**
	 * Get user by session ID
	 */
	async getUserBySession(sessionId: string): Promise<User | null> {
		try {
			const result = await this.request<User | null>("POST", "/v1/auth/exchange", {
				sessionId,
			});
			return result;
		} catch {
			return null;
		}
	}

	/**
	 * Exchange Core session for Gateway app session
	 */
	async exchangeSession(sessionId: string): Promise<{ userId: string; email: string; name: string } | null> {
		try {
			return await this.request("POST", "/v1/auth/exchange", { sessionId });
		} catch {
			return null;
		}
	}

	async revokeSession(sessionId: string): Promise<void> {
		await this.request("POST", "/v1/auth/exchange", { sessionId, revoke: true });
	}

	async edge<T>(method: string, path: string, body?: Record<string, unknown>): Promise<{ status: number; data: T }> {
		const response = await corePingpong(path, {
			method,
			headers: { "Content-Type": "application/json" },
			...(body ? { body } : {}),
		});
		return { status: response.status, data: response.data as T };
	}
}

export const coreClient = new CoreClient();
