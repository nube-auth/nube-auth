// Everything the API needs from the database. The tables, the client and the helpers whose SQL
// differs come from the runtime: D1 on Cloudflare, Postgres on Node.

export { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
export type { Db as Database, Db as DbClient } from "#runtime/db.ts";
export { atomic, getDb, idList, inIds, isUniqueViolation, pingDb } from "#runtime/db.ts";
export * from "#runtime/schema.ts";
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
	toPaid,
	userQueries,
	webhookLogQueries,
} from "./queries.ts";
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
