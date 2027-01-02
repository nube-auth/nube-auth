/** Requests per minute, per caller and path. The numbers in cloudflare.config.ts must match these. */
export const MINUTE_LIMITS = { api: 100, public: 1000 } as const;
