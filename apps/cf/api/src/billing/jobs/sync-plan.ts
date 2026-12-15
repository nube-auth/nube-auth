/**
 * Plan Sync Worker (v2)
 *
 * Syncs plan prices to all configured payment providers:
 * 1. Creates product in provider (Stripe, LemonSqueezy, etc.)
 * 2. Creates provider prices for each active price
 * 3. Stores external refs on the price record
 * 4. Throws when any provider fails, so the jobs table retries the job
 */

import { createId, serializeError } from "@nube-auth/shared";
import {
	appQueries,
	type Database,
	eq,
	getDb,
	planQueries,
	priceProviderRefQueries,
	priceQueries,
	prices,
	readSealedSecret,
} from "../../db/index.ts";
import { payment_provider_configs, plans } from "../../db/schema.ts";
import { createLogger } from "../../platform/logger.ts";
import { createProviderAdapter, decryptProviderCredentials, DodoAdapter } from "../index.ts";

const log = createLogger("sync-plan-worker");

interface SyncPlanJob {
	planId: string; // Plan public_id
	retryCount?: number;
	reconcileStatus?: boolean;
	statusPriceId?: string;
}

interface SyncResult {
	success: boolean;
	planId: string;
	synced: {
		provider: string;
		productId: string;
		prices: Array<{ interval: string; priceId: string }>;
	}[];
	failed: {
		provider: string;
		error: string;
	}[];
}

async function syncDodoPriceStatus(
	db: Database,
	adapter: DodoAdapter,
	planId: number,
	priceId: number,
	productId: string,
	knownActive?: boolean,
) {
	const currentStatus = async () => {
		const [plan, price] = await Promise.all([
			planQueries.findByInternalId_(db, planId),
			priceQueries.findByInternalId_(db, priceId),
		]);
		return !!(plan?.is_active && !plan.deleted_at && price?.is_active);
	};

	let appliedStatus = knownActive;
	for (let attempt = 0; attempt < 3; attempt++) {
		const desiredStatus = await currentStatus();
		if (appliedStatus === desiredStatus) return;
		await adapter.setPriceActive(productId, desiredStatus);
		appliedStatus = desiredStatus;
	}
	if (appliedStatus !== (await currentStatus())) throw new Error("Price status changed during Dodo sync");
}

/**
 * Process sync-plan-to-providers job
 */
export async function syncPlanToProviders(job: SyncPlanJob): Promise<SyncResult> {
	const { planId, retryCount = 0 } = job;

	log.info({ planId, retryCount }, "Starting plan sync to providers");

	const db = getDb();

	// Get plan
	const plan = await db.query.plans.findFirst({ where: eq(plans.public_id, planId) });
	if (!plan) {
		log.error({ planId }, "Plan not found");
		throw new Error(`Plan not found: ${planId}`);
	}

	// Get app
	const app = await appQueries.findByInternalId_(db, plan.app_id);
	if (!app) {
		log.error({ planId, appId: plan.app_id }, "App not found");
		throw new Error(`App not found for plan: ${planId}`);
	}

	const planPrices = await priceQueries.findByPlanId(db, plan.id);
	const activePrices = plan.is_active && !plan.deleted_at ? planPrices.filter((price) => price.is_active) : [];

	if (planPrices.length === 0) {
		log.info({ planId }, "No prices found for plan");
		return { success: true, planId, synced: [], failed: [] };
	}

	// Get all active payment providers for the project
	const providers = await db.query.payment_provider_configs.findMany({
		where: eq(payment_provider_configs.project_id, app.project_id),
		columns: {
			id: true,
			public_id: true,
			provider: true,
			credentials: true,
			environment: true,
			webhook_secret_enc: true,
			is_active: true,
		},
	});

	const activeProviders = providers.filter((p) => p.is_active);

	if (activeProviders.length === 0) {
		log.warn({ planId, projectId: app.project_id }, "No active payment providers found");
		return { success: true, planId, synced: [], failed: [] };
	}

	log.info(
		{ planId, providersCount: activeProviders.length, pricesCount: activePrices.length },
		"Found active providers and prices to sync",
	);

	const syncedProviders: SyncResult["synced"] = [];
	const failedProviders: SyncResult["failed"] = [];

	// Sync to each provider
	for (const provider of activeProviders) {
		try {
			log.info({ planId, provider: provider.provider }, "Syncing to provider");

			// Idempotency: only create provider resources for prices that don't already
			// have an active mapping in price_provider_refs for this provider config.
			const existingRefsByPriceId = new Map<
				number,
				Awaited<ReturnType<typeof priceProviderRefQueries.findByPriceAndProvider>>
			>();
			for (const priceRecord of provider.provider === "dodo" ? planPrices : activePrices) {
				const existingRef = await priceProviderRefQueries.findByPriceAndProvider(
					db,
					priceRecord.id,
					provider.id,
				);
				existingRefsByPriceId.set(priceRecord.id, existingRef);
			}

			const pricesToCreate = activePrices.filter((priceRecord) => !existingRefsByPriceId.get(priceRecord.id));

			const dodoStatusTargets =
				provider.provider === "dodo"
					? planPrices.filter(
							(price) =>
								existingRefsByPriceId.get(price.id) &&
								(job.statusPriceId
									? price.public_id === job.statusPriceId
									: job.reconcileStatus || !price.is_active || !plan.is_active || plan.deleted_at),
						)
					: [];

			if (pricesToCreate.length === 0 && dodoStatusTargets.length === 0) {
				log.info(
					{ planId, provider: provider.provider, pricesCount: activePrices.length },
					"All active prices already synced for provider, skipping",
				);
				const existingProductId = activePrices
					.map((p) => existingRefsByPriceId.get(p.id)?.external_product_id)
					.find((v): v is string => typeof v === "string" && v.length > 0);

				syncedProviders.push({
					provider: provider.provider,
					productId: existingProductId ?? "__already_synced__",
					prices: [],
				});
				continue;
			}

			// Decrypt credentials (supports DEK-wrapped and legacy)
			let credentials: unknown;
			try {
				credentials = decryptProviderCredentials(provider);
			} catch (error) {
				log.error(
					{ err: serializeError(error as Error), providerId: provider.public_id },
					"Failed to decrypt provider credentials",
				);
				failedProviders.push({
					provider: provider.provider,
					error: "Failed to decrypt credentials",
				});
				continue;
			}

			// Add environment field for Dodo
			if (provider.provider === "dodo" && provider.environment) {
				(credentials as any).environment = provider.environment === "production" ? "live_mode" : "test_mode";
				(credentials as any).webhookSecret = readSealedSecret(provider.webhook_secret_enc);
			}

			// Create adapter
			const adapter = createProviderAdapter(provider.provider, credentials);
			if (adapter instanceof DodoAdapter) {
				for (const price of dodoStatusTargets) {
					const ref = existingRefsByPriceId.get(price.id)!;
					await syncDodoPriceStatus(db, adapter, plan.id, price.id, ref.external_price_id);
				}
				if (pricesToCreate.length === 0) {
					syncedProviders.push({
						provider: provider.provider,
						productId: existingRefsByPriceId.get(dodoStatusTargets[0]!.id)!.external_price_id,
						prices: [],
					});
					continue;
				}
			}

			// ── Naming convention ─────────────────────────────────────────────────────
			// Product:  "[App Name] — [Plan Name]"  e.g. "Pingpong — Pro"
			// Description prefix: "[nube:<app-slug>/<plan-slug>]" for easy grepping
			// Price label: "[Plan Name] — [Interval] ([CURRENCY] [Amount])"
			//              e.g. "Pro — Monthly (USD 9.99)", "Pro — Lifetime (INR 4999.00)"
			// ─────────────────────────────────────────────────────────────────────────
			const productName = `${app.name} — ${plan.name}`;
			const productDescription = `[nube:${app.slug}/${plan.slug}]${plan.description ? ` ${plan.description}` : ""}`;
			const productMetadata: Record<string, string> = {
				nube_app_id: app.public_id,
				nube_app_slug: app.slug,
				nube_plan_id: plan.public_id,
				nube_plan_slug: plan.slug,
				nube_env: provider.environment ?? "production",
			};

			// Reuse the existing provider product when available (Stripe), otherwise create one.
			// For Dodo this value is typically null because each Dodo price is its own product.
			const existingProductId = activePrices
				.map((p) => existingRefsByPriceId.get(p.id)?.external_product_id)
				.find((v): v is string => typeof v === "string" && v.length > 0);

			const productId =
				(adapter instanceof DodoAdapter ? undefined : existingProductId) ??
				(
					await adapter.createProduct({
						name: productName,
						description: productDescription,
						metadata: productMetadata,
					})
				).productId;

			if (!existingProductId) {
				log.info({ planId, provider: provider.provider, productId }, "Product created in provider");
			} else {
				log.info({ planId, provider: provider.provider, productId }, "Reusing existing provider product");
			}

			const syncedPrices: Array<{ interval: string; priceId: string }> = [];
			let priceSyncFailed = false;

			// Create provider prices only for missing refs.
			for (const priceRecord of pricesToCreate) {
				try {
					const billingInterval: "month" | "year" | "one_time" =
						priceRecord.billing_type === "one_time"
							? "one_time"
							: (priceRecord.interval as "month" | "year");

					const intervalLabel =
						billingInterval === "one_time"
							? "One-time"
							: billingInterval === "month"
								? "Monthly"
								: "Yearly";
					const amountFormatted = `${priceRecord.currency.toUpperCase()} ${(priceRecord.amount_cents / 100).toFixed(2)}`;
					const priceLabel = `${app.name} — ${plan.name} — ${intervalLabel} (${amountFormatted})`;

					const providerPrice = await adapter.createPrice({
						productId,
						amountCents: priceRecord.amount_cents,
						currency: priceRecord.currency,
						interval: billingInterval,
						label: priceLabel,
						// Dodo scopes keys to a business. Configs for the same business share the product,
						// and concurrent jobs or SDK retries replay the same create request.
						...(adapter instanceof DodoAdapter
							? {
									idempotencyKey: `nube-price:${provider.environment}:${priceRecord.public_id}`,
								}
							: {}),
						metadata: {
							nube_app_id: app.public_id,
							nube_plan_id: plan.public_id,
							nube_price_id: priceRecord.public_id,
							nube_env: provider.environment ?? "production",
						},
					});

					// Store external ref in price_provider_refs (supports multiple providers per price)
					await priceProviderRefQueries.upsert(db, {
						public_id: createId("priceProviderRef"),
						price_id: priceRecord.id,
						provider_config_id: provider.id,
						provider: provider.provider,
						external_price_id: providerPrice.priceId,
						external_product_id: adapter instanceof DodoAdapter ? providerPrice.priceId : productId,
					});

					// Also keep the legacy external_price_id column in sync for backwards compatibility
					// (queries that still use prices.external_price_id will work for single-provider setups)
					await db
						.update(prices)
						.set({
							external_provider: provider.provider,
							external_price_id: providerPrice.priceId,
							updated_at: new Date(),
						})
						.where(eq(prices.id, priceRecord.id));

					if (adapter instanceof DodoAdapter) {
						await syncDodoPriceStatus(db, adapter, plan.id, priceRecord.id, providerPrice.priceId, true);
					}

					log.info(
						{
							planId,
							priceId: priceRecord.public_id,
							provider: provider.provider,
							providerPriceId: providerPrice.priceId,
						},
						"Price synced to provider",
					);

					syncedPrices.push({
						interval: priceRecord.interval ?? priceRecord.billing_type,
						priceId: providerPrice.priceId,
					});
				} catch (error) {
					priceSyncFailed = true;
					log.error(
						{
							err: serializeError(error as Error),
							planId,
							priceId: priceRecord.public_id,
							provider: provider.provider,
						},
						"Failed to create price in provider",
					);
				}
			}

			if (syncedPrices.length > 0) {
				syncedProviders.push({
					provider: provider.provider,
					productId,
					prices: syncedPrices,
				});
			}
			if (priceSyncFailed) {
				failedProviders.push({
					provider: provider.provider,
					error: "One or more prices could not be synced",
				});
			}
		} catch (error) {
			log.error(
				{
					err: serializeError(error as Error),
					planId,
					provider: provider.provider,
				},
				"Failed to sync to provider",
			);

			failedProviders.push({
				provider: provider.provider,
				error: (error as Error).message,
			});
		}
	}

	const success = failedProviders.length === 0;
	const result: SyncResult = {
		success,
		planId,
		synced: syncedProviders,
		failed: failedProviders,
	};

	if (success) {
		log.info({ planId, syncedCount: syncedProviders.length }, "Plan synced to all providers");
	} else {
		log.error(
			{
				planId,
				syncedCount: syncedProviders.length,
				failedCount: failedProviders.length,
			},
			"Plan sync completed with failures",
		);

		await sendSyncFailureNotification(plan.public_id, failedProviders);
		// The jobs table retries the whole job; providers that already synced are skipped then.
		throw new Error(`Plan sync failed for ${failedProviders.map((f) => f.provider).join(", ")}`);
	}

	if (success) {
		await sendSyncSuccessNotification(plan.public_id, syncedProviders);
	}

	return result;
}

async function sendSyncSuccessNotification(planId: string, synced: SyncResult["synced"]): Promise<void> {
	log.info({ planId, providers: synced.map((s) => s.provider) }, "Plan sync successful - notification sent");
	// TODO(@devendra): Implement actual notification (email, webhook, etc.)
}

async function sendSyncFailureNotification(planId: string, failed: SyncResult["failed"]): Promise<void> {
	log.error({ planId, failures: failed }, "Plan sync failed for some providers - notification sent");
	// TODO(@devendra): Implement actual notification (email, webhook, etc.)
}
