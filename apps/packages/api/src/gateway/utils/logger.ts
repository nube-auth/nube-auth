import { createLogger } from "../../platform/logger.ts";

export { serializeError } from "@nube-auth/shared";

export const loggers = { auth: createLogger("auth") } as const;
