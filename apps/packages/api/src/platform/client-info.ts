// Who is calling. Where the address comes from depends on what sits in front of the API.

import type { Context } from "hono";
import { clientCountry, clientIp } from "#runtime/context.ts";

export const getClientIp = (c: Context): string | null => clientIp(c.req.raw.headers);

export const getClientCountry = (c: Context): string | null => clientCountry(c.req.raw.headers);
