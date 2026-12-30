import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { createLogger } from "../../platform/logger.ts";
import { env } from "../config/env";

const log = createLogger("error-middleware");

export interface AppError extends Error {
	status?: number;
	code?: string;
	details?: Record<string, any>;
}

/**
 * Global error handler middleware
 * Catches and formats all application errors
 */
export async function errorHandler(err: AppError, c: Context) {
	const status = (err.status || 500) as ContentfulStatusCode;
	const code = err.code || "INTERNAL_ERROR";

	log.error(
		{
			code,
			message: err.message,
			stack: err.stack,
			details: err.details,
		},
		`[${code}] ${err.message}`,
	);

	return c.json(
		{
			error: {
				// An unexpected error's text can hold SQL or internal addresses. It is in the log above.
				message: status >= 500 && env.NODE_ENV !== "development" ? "Internal server error" : err.message,
				code,
				...(env.NODE_ENV === "development" && { details: err.details }),
			},
		},
		status,
	);
}
