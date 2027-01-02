import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { createLogger } from "../../platform/logger.ts";

const log = createLogger("error-middleware");

interface ErrorResponse {
	error: string;
	message?: string;
	statusCode: number;
	requestId?: string;
}

class AppError extends Error {
	constructor(
		public statusCode: number,
		message: string,
		public code?: string,
	) {
		super(message);
	}
}

/**
 * Global error handling middleware
 * Catches all errors and returns structured error responses
 */
export const errorMiddleware = createMiddleware(async (c: Context, next): Promise<Response | undefined> => {
	try {
		await next();
		return;
	} catch (error) {
		const requestId = c.get("requestId") as string | undefined;
		let statusCode: ContentfulStatusCode = 500;
		let errorMessage = "Internal Server Error";
		let errorCode = "INTERNAL_ERROR";

		if (error instanceof AppError) {
			statusCode = error.statusCode as ContentfulStatusCode;
			errorMessage = error.message;
			errorCode = error.code || "APP_ERROR";
		}

		const response: ErrorResponse = {
			error: errorCode,
			message: errorMessage,
			statusCode,
			...(requestId && { requestId }),
		};

		log.error(
			{
				requestId,
				statusCode,
				error: error instanceof Error ? error.message : String(error),
				stack: error instanceof Error ? error.stack : undefined,
			},
			"Request error",
		);

		return c.json(response, statusCode);
	}
});

export { AppError };
