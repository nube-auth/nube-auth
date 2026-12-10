// What @nube-auth/db exported, for code ported from core and the gateway. Left out: the Postgres
// migration runner (D1 migrations live in ../../migrations) and the unused JSONB and
// transaction helpers, which D1 cannot run.

import { env } from "cloudflare:workers";
import { createDb, type Db } from "./client.ts";

export type Database = Db;
export type DbClient = Db;

let cached: Db | undefined;

/**
 * The D1 database. The binding is the same object for every request in an isolate, so one
 * client serves them all, just as core's module-level Postgres pool did.
 */
export function getDb(): Db {
	cached ??= createDb(env.DB);
	return cached;
}

export { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
export {
	activationQueries,
	appQueries,
	appUserQueries,
	appWebhookQueries,
	auditLogQueries,
	authCodeQueries,
	emailVerificationQueries,
	identityQueries,
	invitationQueries,
	licenseHistoryQueries,
	licenseQueries,
	outboundWebhookLogQueries,
	paymentProviderConfigQueries,
	paymentTransactionQueries,
	planQueries,
	priceProviderRefQueries,
	priceQueries,
	projectInvitationQueries,
	projectMemberQueries,
	projectQueries,
	promotionCodeQueries,
	promotionPlanQueries,
	promotionProviderRefQueries,
	promotionQueries,
	promotionRedemptionQueries,
	purchaseQueries,
	routingRuleQueries,
	sessionQueries,
	subscriptionQueries,
	testSessionQueries,
	userQueries,
	webhookLogQueries,
} from "./queries.ts";
export * from "./schema.ts";
export {
	digestSecret,
	openSecret,
	presentedSecretMatches,
	protectSecret,
	readSealedSecret,
	revealStoredSecret,
	sealSecret,
	secretsEqual,
} from "./secret-box.ts";
