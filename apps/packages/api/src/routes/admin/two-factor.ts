import { createId, serializeError } from "@nube-auth/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { auditLogQueries, getDb } from "../../db/index.ts";
import { twoFactorChanged } from "../../emails.ts";
import { getAuth } from "../../middleware/auth.ts";
import { enqueueEmail } from "../../platform/background.ts";
import { getClientIp } from "../../platform/client-info.ts";
import { createLogger } from "../../platform/logger.ts";
import {
	checkTwoFactor,
	confirmTwoFactor,
	passTwoFactor,
	requireTwoFactor,
	startTwoFactor,
	stopTwoFactor,
} from "../../platform/two-factor.ts";

const log = createLogger("admin-two-factor");

/** The caller's own authenticator codes. Mounted at /v1/admin/me/two-factor. */
export const twoFactorRouter = new Hono();

const CodeSchema = z.object({ code: z.string().trim().min(1).max(40) });
const readCode = async (c: Context) => CodeSchema.safeParse(await c.req.json().catch(() => null)).data?.code ?? "";

function refused(c: Context, why: "wrong" | "too_many") {
	return why === "too_many"
		? c.json({ error: "Too many tries. Wait 5 minutes, then try again." }, 429)
		: c.json({ error: "That code is not right. Each code works once, so wait for a new one." }, 400);
}

/** Written down and mailed, because whoever turns the codes on or off decides who can pass them. */
async function announce(c: Context, on: boolean) {
	const { user } = getAuth(c);
	try {
		await auditLogQueries.create(getDb(), {
			public_id: createId("auditLog"),
			user_id: user.id,
			action: on ? "two_factor.enabled" : "two_factor.disabled",
			entity_type: "user",
			entity_id: user.public_id,
			changes: {},
			ip_address: getClientIp(c),
		});
		if (user.primary_email) {
			await enqueueEmail({ to: user.primary_email, ...twoFactorChanged(user.name || "there", on) });
		}
	} catch (error) {
		log.error({ err: serializeError(error as Error) }, "Failed to announce a two-factor change");
	}
}

twoFactorRouter.post("/setup", async (c) => {
	const started = await startTwoFactor(getAuth(c).user);
	return started ? c.json(started) : c.json({ error: "Two-factor codes are already on" }, 409);
});

twoFactorRouter.post("/confirm", async (c) => {
	const result = await confirmTwoFactor(getAuth(c).user.id, await readCode(c));
	if (typeof result === "string") return refused(c, result);
	await passTwoFactor(c);
	await announce(c, true);
	return c.json({ recoveryCodes: result });
});

twoFactorRouter.post("/verify", async (c) => {
	const result = await checkTwoFactor(getAuth(c).user.id, await readCode(c));
	if (result !== "ok") return refused(c, result);
	await passTwoFactor(c);
	return c.json({ ok: true });
});

twoFactorRouter.delete("/", requireTwoFactor, async (c) => {
	await stopTwoFactor(getAuth(c).user.id);
	await announce(c, false);
	return c.json({ ok: true });
});
