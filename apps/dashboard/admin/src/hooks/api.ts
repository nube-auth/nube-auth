import { NubeAuthClient } from "@nube-auth/client";
import {
	AppDTOSchema,
	AppsListResponseSchema,
	LicensesListResponseSchema,
	ProjectDTOSchema,
	ProjectMembersListResponseSchema,
	ProjectOverviewResponseSchema,
	ProjectsListResponseSchema,
} from "@nube-auth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import config from "../config";
import { ApiError } from "../lib/api-error";
import { pingpong } from "../lib/pingpong";
import { ME_KEY, noteRequest, signedOut } from "../lib/session";
import { askForCode } from "../lib/two-factor";
import type {
	App,
	CreateAppRequest,
	CreateProjectRequest,
	License,
	Project,
	ProjectMember,
	UpdateAppRequest,
} from "../types/admin";

const client = new NubeAuthClient({
	gatewayUrl: config.gatewayUrl,
});

const GATEWAY_URL = config.gatewayUrl;

import { csrfHeaders } from "../lib/csrf";

// Helper to make authenticated API calls
export async function fetchAPI<T>(path: string, options?: RequestInit, schema?: any): Promise<T> {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
	};

	// Add any custom headers
	if (options?.headers) {
		const customHeaders = options.headers as Record<string, string>;
		Object.assign(headers, customHeaders);
	}

	// Add CSRF token for state-changing requests
	if (options?.method && !["GET", "HEAD", "OPTIONS"].includes(options.method.toUpperCase())) {
		Object.assign(headers, csrfHeaders());
	}

	const response = await pingpong(`${GATEWAY_URL}${path}`, {
		...options,
		credentials: "include",
		headers,
	});

	if (response.status === 401) {
		signedOut();
		throw new ApiError("You are signed out", 401);
	}
	noteRequest();
	if (!response.ok()) {
		// The API answers errors with { error: "..." }; some routes use { message: "..." }.
		const error = response.data ?? {};
		// It wants a two-factor code first. With one, the same request goes through.
		if (error.code === "TWO_FACTOR_CODE" || error.code === "TWO_FACTOR_SETUP") {
			if (await askForCode(error.code === "TWO_FACTOR_SETUP")) return fetchAPI(path, options, schema);
		}
		throw new ApiError(error.message || error.error || "Request failed", response.status);
	}

	const json = response.data;

	// Validate response with schema if provided
	if (schema) {
		try {
			return schema.parse(json);
		} catch (error) {
			// Only log in development
			if (import.meta.env.DEV) {
				console.error("Schema validation error:", error, "Response data:", json);
			}
			throw new Error(`Validation failed: ${error instanceof Error ? error.message : "Unknown error"}`);
		}
	}

	return json as T;
}

/**
 * Hook to get current admin user profile
 * Centralized hook to prevent duplicate API calls and cache conflicts
 */
export interface AdminUser {
	id: string;
	createdAt?: string | null;
	email?: string;
	name?: string;
	primary_email?: string;
	/** Whether this API has the payment test page (ENABLE_PAYMENT_PLAYGROUND). */
	paymentPlayground?: boolean;
	/** Whether codes from an authenticator app are on. */
	twoFactor?: boolean;
	/** When the session ends: at endsAt, or after idleSeconds without a request. */
	session: { endsAt: number; idleSeconds: number };
}

export function useMe() {
	return useQuery<AdminUser | null>({
		queryKey: ME_KEY,
		queryFn: async () => {
			const response = await fetch(`${GATEWAY_URL}/v1/admin/me`, {
				credentials: "include",
				signal: AbortSignal.timeout(8_000),
			});
			if (response.status === 401) return null;
			if (!response.ok) throw new Error("Could not check the admin session");
			noteRequest();
			const { session, ...user } = await response.json();
			// From seconds, so that a wrong clock on this computer does not matter.
			return { ...user, session: { ...session, endsAt: Date.now() + session.endsInSeconds * 1000 } } as AdminUser;
		},
		retry: false,
		refetchOnWindowFocus: false,
		refetchOnMount: false,
		staleTime: Number.POSITIVE_INFINITY,
	});
}

/**
 * Hook to logout
 */
export function useLogout() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async () => {
			return client.auth.logout();
		},
		onSuccess: () => {
			queryClient.clear();
			window.location.href = "/login";
		},
	});
}

export function useProjects() {
	return useQuery({
		queryKey: ["projects"],
		queryFn: async () => {
			const data = await fetchAPI<{ projects: Project[] }>(
				"/v1/admin/projects",
				undefined,
				ProjectsListResponseSchema,
			);
			return data.projects;
		},
		staleTime: 5 * 60 * 1000, // 5 minutes
		refetchOnWindowFocus: false,
	});
}

export function useProjectsStats() {
	return useQuery({
		queryKey: ["projects-stats"],
		queryFn: async () => {
			const data = await fetchAPI<{
				stats: Record<
					string,
					{
						totalApps: number;
						totalUsers: number;
						totalLicenses: number;
						activeLicenses: number;
						totalRevenue: number;
						revenueByCurrency: Record<string, number>;
						/** Paid through an account in test mode: no real money. */
						testRevenueByCurrency: Record<string, number>;
					}
				>;
			}>("/v1/admin/projects/stats");
			return data.stats;
		},
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useCreateProject() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (data: CreateProjectRequest) => {
			return fetchAPI<Project>(
				"/v1/admin/projects",
				{
					method: "POST",
					body: JSON.stringify(data),
				},
				ProjectDTOSchema,
			);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["projects"] });
			queryClient.invalidateQueries({ queryKey: ["projects-stats"] });
		},
	});
}

export function useDeleteProject(projectId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: () => fetchAPI<{ id: string }>(`/v1/admin/projects/${projectId}`, { method: "DELETE" }),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["projects"] });
			queryClient.invalidateQueries({ queryKey: ["projects-stats"] });
		},
	});
}

export function useUpdateProject(projectId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (data: { name: string; slug: string; description?: string; icon?: string }) => {
			return fetchAPI<Project>(
				`/v1/admin/projects/${projectId}`,
				{
					method: "PATCH",
					body: JSON.stringify(data),
				},
				ProjectDTOSchema,
			);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["projects"] });
			queryClient.invalidateQueries({ queryKey: ["project", projectId] });
			queryClient.invalidateQueries({ queryKey: ["project-overview", projectId] });
		},
	});
}

export function useProject(projectId: string) {
	return useQuery({
		queryKey: ["project", projectId],
		queryFn: async () => {
			return fetchAPI<Project>(`/v1/admin/projects/${projectId}`, undefined, ProjectDTOSchema);
		},
		enabled: !!projectId,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useProjectOverview(projectId: string) {
	return useQuery({
		queryKey: ["project-overview", projectId],
		queryFn: () =>
			fetchAPI<ReturnType<typeof ProjectOverviewResponseSchema.parse>>(
				`/v1/admin/projects/${projectId}/overview`,
				undefined,
				ProjectOverviewResponseSchema,
			),
		enabled: !!projectId,
		refetchOnWindowFocus: false,
	});
}

export function useProjectApps(projectId: string) {
	return useQuery({
		queryKey: ["project-apps", projectId],
		queryFn: async () => {
			const data = await fetchAPI<{ apps: App[] }>(
				`/v1/admin/projects/${projectId}/apps`,
				undefined,
				AppsListResponseSchema,
			);
			return data.apps;
		},
		enabled: !!projectId,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useProjectAppsStats(projectId: string) {
	return useQuery({
		queryKey: ["project-apps-stats", projectId],
		queryFn: async () => {
			return fetchAPI<{
				stats: Record<
					string,
					{
						users: number;
						licenses: number;
						activeLicenses: number;
						revenueByCurrency: Record<string, number>;
						/** Paid through an account in test mode: no real money. */
						testRevenueByCurrency: Record<string, number>;
					}
				>;
			}>(`/v1/admin/projects/${projectId}/apps/stats`);
		},
		enabled: !!projectId,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useCreateApp(projectId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (data: CreateAppRequest) => {
			return fetchAPI<App>(
				`/v1/admin/projects/${projectId}/apps`,
				{
					method: "POST",
					body: JSON.stringify(data),
				},
				AppDTOSchema,
			);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["project-apps", projectId] });
			queryClient.invalidateQueries({ queryKey: ["project-apps-stats", projectId] });
			queryClient.invalidateQueries({ queryKey: ["projects-stats"] });
		},
	});
}

export function useApp(projectId: string, appId: string) {
	return useQuery({
		queryKey: ["app", appId],
		queryFn: async () => {
			return fetchAPI<App>(`/v1/admin/projects/${projectId}/apps/${appId}`, undefined, AppDTOSchema);
		},
		enabled: !!projectId && !!appId,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useUpdateApp(projectId: string, appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (data: UpdateAppRequest) => {
			return fetchAPI<App>(
				`/v1/admin/projects/${projectId}/apps/${appId}`,
				{
					method: "PATCH",
					body: JSON.stringify(data),
				},
				AppDTOSchema,
			);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["app", appId] });
			queryClient.invalidateQueries({ queryKey: ["project-apps", projectId] });
		},
	});
}

export function useDeleteApp(projectId: string, appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: () => fetchAPI(`/v1/admin/projects/${projectId}/apps/${appId}`, { method: "DELETE" }),
		onSuccess: () => {
			for (const key of ["project-apps", "project-apps-stats", "project-overview", "project-stats"]) {
				queryClient.invalidateQueries({ queryKey: [key, projectId] });
			}
			for (const key of ["projects-stats", "licenses", "billing"]) {
				queryClient.invalidateQueries({ queryKey: [key] });
			}
		},
	});
}

export function useLicenses() {
	return useQuery({
		queryKey: ["licenses"],
		queryFn: async () => {
			const data = await fetchAPI<{ licenses: License[] }>(
				"/v1/admin/licenses",
				undefined,
				LicensesListResponseSchema,
			);
			return data.licenses;
		},
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useProjectMembers(projectId: string) {
	return useQuery({
		queryKey: ["project-members", projectId],
		queryFn: async () => {
			const data = await fetchAPI<{ members: ProjectMember[] }>(
				`/v1/admin/projects/${projectId}/members`,
				undefined,
				ProjectMembersListResponseSchema,
			);
			return data.members;
		},
		enabled: !!projectId,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

/** Your role in a project. Undefined until it is known. */
export function useProjectRole(projectId: string) {
	const { data: me } = useMe();
	const { data: members } = useProjectMembers(projectId);
	return members?.find((member) => member.userId === me?.id)?.role;
}

export function useProjectStats(projectId: string) {
	return useQuery({
		queryKey: ["project-stats", projectId],
		queryFn: async () => {
			return fetchAPI<{
				totalApps: number;
				totalUsers: number;
				totalLicenses: number;
				activeLicenses: number;
				licensesInUseByPlan: { plan: string; app: string; count: number }[];
				/** The last 12 weeks, oldest first. */
				newUsersByWeek: number[];
				totalRevenue: number;
				revenueByCurrency: Record<string, number>;
				/** Paid through an account in test mode: no real money. */
				testRevenueByCurrency: Record<string, number>;
			}>(`/v1/admin/projects/${projectId}/stats`);
		},
		enabled: !!projectId,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useAppStats(projectId: string, appId: string) {
	return useQuery({
		queryKey: ["app-stats", projectId, appId],
		queryFn: async () => {
			return fetchAPI<{
				totalUsers: number;
				totalLicenses: number;
				activeLicenses: number;
				licensesInUseByPlan: { plan: string; count: number }[];
				/** The last 12 weeks, oldest first. */
				newUsersByWeek: number[];
				totalSessions: number;
				revenueByCurrency: Record<string, number>;
				testRevenueByCurrency: Record<string, number>;
			}>(`/v1/admin/projects/${projectId}/apps/${appId}/stats`);
		},
		enabled: !!projectId && !!appId,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export interface AppUser {
	id: string;
	name: string | null;
	email: string;
	avatarUrl: string | null;
	primaryEmailVerified: boolean;
	plan: string | null;
	status: string;
	licenseId: string | null;
	/** Every license this person has in the app. */
	licenses: {
		licenseId: string;
		plan: string;
		status: string;
		source: string;
		validUntil: string | null;
		createdAt: string;
	}[];
	createdAt: number;
	lastSeenAt: number;
	licenseValidUntil: number | null;
}

export function useAppUsers(projectId: string, appId: string) {
	return useQuery({
		queryKey: ["app-users", projectId, appId],
		queryFn: async () => {
			return fetchAPI<{ users: AppUser[]; total: number }>(`/v1/admin/projects/${projectId}/apps/${appId}/users`);
		},
		enabled: !!projectId && !!appId,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useAppPlans(projectId: string, appId: string) {
	return useQuery({
		queryKey: ["app-plans", projectId, appId],
		queryFn: async () => {
			const response = await fetchAPI<{
				plans: Array<{
					planId: string;
					name: string;
					slug: string;
					description: string | null;
					features: Record<string, boolean | number | string>;
					status: string;
					displayOrder: number;
				}>;
				total: number;
			}>(`/v1/admin/projects/${projectId}/apps/${appId}/plans`);
			return response.plans;
		},
		enabled: !!projectId && !!appId,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

// Team Member Management
export function useInviteTeamMember(projectId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (data: { email: string; role?: string }) => {
			return fetchAPI<{ id: string; email: string; role: string; expiresAt: string }>(
				`/v1/admin/projects/${projectId}/members`,
				{
					method: "POST",
					body: JSON.stringify(data),
				},
			);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["project-invitations", projectId] });
		},
	});
}

export function useProjectInvitations(projectId: string) {
	return useQuery({
		queryKey: ["project-invitations", projectId],
		queryFn: async () => {
			return fetchAPI<{
				invitations: Array<{
					id: string;
					email: string;
					role: string;
					status: string;
					createdAt: number;
					expiresAt: number;
				}>;
			}>(`/v1/admin/projects/${projectId}/invitations`);
		},
		enabled: !!projectId,
	});
}

export function useCancelInvitation(projectId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (invitationId: string) => {
			return fetchAPI<{ success: boolean }>(`/v1/admin/projects/${projectId}/invitations/${invitationId}`, {
				method: "DELETE",
			});
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["project-invitations", projectId] });
		},
	});
}

export function useUpdateTeamMember(projectId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({ memberId, role }: { memberId: string; role: string }) => {
			return fetchAPI<{
				id: string;
				userId: string;
				email: string;
				name: string | null;
				role: string;
				createdAt: number;
			}>(`/v1/admin/projects/${projectId}/members/${memberId}`, {
				method: "PATCH",
				body: JSON.stringify({ role }),
			});
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["project-members", projectId] });
		},
	});
}

export function useRemoveTeamMember(projectId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (memberId: string) => {
			return fetchAPI<{ success: boolean }>(`/v1/admin/projects/${projectId}/members/${memberId}`, {
				method: "DELETE",
			});
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["project-members", projectId] });
		},
	});
}

export function useRemoveAppUser(projectId: string, appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (userId: string) => {
			return fetchAPI<{
				message: string;
				userId: string;
				appId: string;
				projectId: string;
				cleanup: {
					revokedSessions: number;
					endedSubscriptions: number;
					deactivatedActivations: number;
					licenseRemoved: boolean;
					removedAppMembership: boolean;
				};
			}>(`/v1/admin/projects/${projectId}/apps/${appId}/users/${userId}`, {
				method: "POST",
			});
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["app-users", projectId, appId] });
			queryClient.invalidateQueries({ queryKey: ["app-stats", projectId, appId] });
		},
	});
}

// ===== OAuth Provider Hooks =====

/**
 * Get available OAuth providers for an app (from platform level)
 */
// ===== Payment Provider Hooks =====

/**
 * Get all payment providers for a project
 */
export function useProjectPaymentProviders(projectId: string) {
	return useQuery({
		queryKey: ["payment-providers", "project", projectId],
		queryFn: async () => {
			const data = await fetchAPI<{ providers: any[] }>(`/v1/admin/providers/${projectId}/configs`);
			return data.providers;
		},
		enabled: !!projectId,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

/**
 * Get available payment providers for an app
 */
export function useAvailablePaymentProviders() {
	return useQuery({
		queryKey: ["payment-providers", "available"],
		queryFn: async () => {
			const data = await fetchAPI<{ providers: Array<{ id: string; name: string }>; environments: string[] }>(
				`/v1/admin/providers/available`,
			);
			return data;
		},
		enabled: true,
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

/**
 * Create payment provider
 */
export function useCreatePaymentProvider() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (data: {
			projectId: string;
			data: {
				provider: string;
				environment: "test" | "production";
				name?: string;
				credentials: Record<string, string>;
				webhookSecret?: string;
				metadata?: Record<string, any>;
				publicId?: string;
			};
		}) => {
			return fetchAPI<{ id: string }>(`/v1/admin/providers/${data.projectId}/configs`, {
				method: "POST",
				body: JSON.stringify({
					provider: data.data.provider,
					environment: data.data.environment,
					name: data.data.name,
					credentials: data.data.credentials,
					webhookSecret: data.data.webhookSecret,
					metadata: data.data.metadata,
					publicId: data.data.publicId,
				}),
			});
		},
		onSuccess: (_, variables) => {
			queryClient.invalidateQueries({ queryKey: ["payment-providers", "project", variables.projectId] });
		},
	});
}

/**
 * Update payment provider
 */
export function useUpdatePaymentProvider() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (data: {
			projectId: string;
			providerId: string;
			data: {
				name?: string | null;
				credentials?: Record<string, string>;
				webhookSecret?: string;
				isActive?: boolean;
				metadata?: Record<string, any>;
			};
		}) => {
			return fetchAPI<{ success?: boolean }>(`/v1/admin/providers/${data.projectId}/configs/${data.providerId}`, {
				method: "PATCH",
				body: JSON.stringify({
					name: data.data.name,
					credentials: data.data.credentials,
					webhookSecret: data.data.webhookSecret,
					isActive: data.data.isActive,
					metadata: data.data.metadata,
				}),
			});
		},
		onSuccess: (_, variables) => {
			queryClient.invalidateQueries({ queryKey: ["payment-providers", "project", variables.projectId] });
		},
	});
}

/**
 * Delete payment provider
 */
export function useDeletePaymentProvider() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (data: { projectId: string; providerId: string }) => {
			return fetchAPI<{ success: boolean }>(`/v1/admin/providers/${data.projectId}/configs/${data.providerId}`, {
				method: "DELETE",
			});
		},
		onSuccess: (_, variables) => {
			queryClient.invalidateQueries({ queryKey: ["payment-providers", "project", variables.projectId] });
		},
	});
}

/**
 * Select default payment provider for project
 */
export function useSelectDefaultProjectProvider(projectId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (providerPublicId: string) => {
			return fetchAPI<{ id: string }>(`/v1/admin/providers/${projectId}/configs/${providerPublicId}/select`, {
				method: "POST",
			});
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["payment-providers", "project", projectId] });
		},
	});
}

// ============================================
// BILLING API HOOKS
// ============================================

export interface BillingPurchase {
	id: string;
	app_id: string;
	user_id: string;
	provider: "stripe" | "dodo";
	provider_purchase_id: string;
	/** Null, like the currency, until the purchase is paid. */
	amount: number | null;
	currency: string | null;
	status: string;
	created_at: string;
	updated_at: string;
	/** Paid through an account in test mode. */
	test: boolean;
	/** In the list of purchases: whether you may refund this one. */
	can_refund?: boolean;
	app?: { id: string; name: string };
	user?: { id: string; email: string | null; name: string | null };
}

export interface BillingTransaction {
	id: string;
	purchase_id: string;
	type: "purchase" | "renewal" | "refund" | "chargeback" | "manual_adjustment";
	status: "pending" | "success" | "failed" | "disputed";
	amount: number;
	currency: string;
	provider: "stripe" | "dodo";
	created_at: string;
	updated_at: string;
	purchase?: BillingPurchase;
}

/** Money per currency, in whole units. */
export type Amounts = Record<string, number>;

export interface BillingTotals {
	paid: Amounts;
	refunded: Amounts;
	byProvider: Record<string, Amounts>;
	byType: Record<string, Amounts>;
	payments: number;
}

interface BillingStats {
	live: BillingTotals;
	/** Payments through accounts in test mode: no real money. */
	test: BillingTotals;
	/** Running subscriptions, per app and status. */
	subscriptions: {
		appId: string;
		appName: string;
		projectId: string;
		status: "active" | "trialing" | "past_due";
		count: number;
	}[];
	webhooks: { success: number; failed: number; processing: number };
}

const queryOf = (filters: Record<string, string | number | undefined> = {}) => {
	const set = Object.entries(filters).filter(([, value]) => value !== undefined && value !== "");
	return set.length ? `?${new URLSearchParams(set.map(([key, value]) => [key, String(value)]))}` : "";
};

export function useBillingPurchases(filters?: {
	status?: string;
	provider?: string;
	app_id?: string;
	customer?: string;
	limit?: number;
	offset?: number;
	start_date?: string;
	end_date?: string;
}) {
	const queryString = queryOf(filters);

	return useQuery({
		queryKey: ["billing", "purchases", filters],
		queryFn: async () => {
			const data = await fetchAPI<{
				data: BillingPurchase[];
				pagination: { total: number; limit: number; offset: number; hasMore: boolean };
			}>(`/v1/admin/billing/purchases${queryString}`);
			return data;
		},
		staleTime: 2 * 60 * 1000, // 2 minutes
		refetchOnWindowFocus: false,
	});
}

export function useBillingPurchaseDetail(purchaseId: string) {
	return useQuery({
		queryKey: ["billing", "purchase", purchaseId],
		queryFn: async () => {
			return fetchAPI<{ data: BillingPurchase & { refundable_cents: number } }>(
				`/v1/admin/billing/purchases/${purchaseId}`,
			);
		},
		enabled: !!purchaseId,
		staleTime: 2 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useBillingTransactions(filters?: {
	type?: string;
	status?: string;
	provider?: string;
	customer?: string;
	limit?: number;
	offset?: number;
	start_date?: string;
	end_date?: string;
}) {
	const queryString = queryOf(filters);

	return useQuery({
		queryKey: ["billing", "transactions", filters],
		queryFn: async () => {
			const data = await fetchAPI<{
				data: BillingTransaction[];
				pagination: { total: number; limit: number; offset: number; hasMore: boolean };
			}>(`/v1/admin/billing/transactions${queryString}`);
			return data;
		},
		staleTime: 2 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

/** Every transaction that matches, a page of 100 at a time. */
export async function fetchAllTransactions(filters: Parameters<typeof useBillingTransactions>[0]) {
	const all: BillingTransaction[] = [];
	for (let hasMore = true; hasMore; ) {
		const page = await fetchAPI<{ data: BillingTransaction[]; pagination: { hasMore: boolean } }>(
			`/v1/admin/billing/transactions${queryOf({ ...filters, limit: 100, offset: all.length })}`,
		);
		all.push(...page.data);
		hasMore = page.pagination.hasMore && page.data.length > 0;
	}
	return all;
}

export function useBillingStats(filters?: { start_date?: string; end_date?: string }) {
	const queryString = queryOf(filters);

	return useQuery({
		queryKey: ["billing", "stats", filters],
		queryFn: async () => {
			return fetchAPI<{ data: BillingStats }>(`/v1/admin/billing/stats${queryString}`);
		},
		staleTime: 5 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

// ============================================
// PAYMENT PROVIDER HEALTH
// ============================================

// ============================================
// WEBHOOK MONITORING
// ============================================

export interface WebhookLog {
	id: string;
	provider: "stripe" | "dodo";
	event_type: string;
	event_id: string;
	status: "not_started" | "picked" | "processing" | "completed" | "failed" | "signature_failed" | "skipped";
	ip_address: string;
	processing_duration_ms: number;
	error_message?: string;
	retry_count: number;
	received_at: string;
	processing_completed_at?: string;
}

interface WebhookDetail extends WebhookLog {
	/** Hidden from members, and cleared after 90 days. */
	content: "shown" | "hidden" | "cleared";
	request_body: Record<string, any> | null;
	request_headers: Record<string, string> | null;
	signature: string | null;
	error_stack?: string;
	processing_started_at?: string;
	last_retry_at?: string;
}

export function useWebhookLogs(filters?: {
	provider?: string;
	status?: string;
	event_type?: string;
	limit?: number;
	offset?: number;
	start_date?: string;
	end_date?: string;
}) {
	const queryString = queryOf(filters);

	return useQuery({
		queryKey: ["webhooks", filters],
		queryFn: async () => {
			const data = await fetchAPI<{
				webhooks: WebhookLog[];
				pagination: { total: number; limit: number; offset: number; hasMore: boolean };
			}>(`/v1/admin/billing/webhooks${queryString}`);
			return data;
		},
		staleTime: 30 * 1000, // 30 seconds for webhook data
		refetchOnWindowFocus: false,
	});
}

export function useWebhookDetail(webhookId: string) {
	return useQuery({
		queryKey: ["webhook", webhookId],
		queryFn: async () => {
			return fetchAPI<WebhookDetail>(`/v1/admin/billing/webhooks/${webhookId}`);
		},
		enabled: !!webhookId,
		staleTime: 2 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useRetryWebhook() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (webhookId: string) => {
			return fetchAPI<{ success: boolean; webhookId: string; status: string }>(
				`/v1/admin/billing/webhooks/${webhookId}/retry`,
				{
					method: "POST",
				},
			);
		},
		onSuccess: (_data, webhookId) => {
			queryClient.invalidateQueries({ queryKey: ["webhooks"] });
			queryClient.invalidateQueries({ queryKey: ["webhook", webhookId] });
			queryClient.invalidateQueries({ queryKey: ["billing", "stats"] });
		},
	});
}

// ============================================
// REFUND PROCESSING
// ============================================

export interface Refund {
	id: string;
	provider: "stripe" | "dodo";
	purchase_id: string;
	amount: number;
	currency: string;
	status: "pending" | "success" | "failed";
	reason: string;
	created_at: string;
	completed_at?: string;
	provider_refund_id?: string;
	error_message?: string;
	purchase?: BillingPurchase;
}

export function useBillingRefunds(filters?: {
	status?: string;
	provider?: string;
	purchase_id?: string;
	limit?: number;
	offset?: number;
	start_date?: string;
	end_date?: string;
}) {
	const queryString = queryOf(filters);

	return useQuery({
		queryKey: ["billing", "refunds", filters],
		queryFn: async () => {
			const data = await fetchAPI<{
				refunds: Refund[];
				pagination: { total: number; limit: number; offset: number; hasMore: boolean };
			}>(`/v1/admin/billing/refunds${queryString}`);
			return data;
		},
		staleTime: 2 * 60 * 1000,
		refetchOnWindowFocus: false,
	});
}

export function useCreateRefund() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (data: { purchase_id: string; amount: number; reason: string }) => {
			return fetchAPI<{ refund: Refund }>("/v1/admin/billing/refunds", {
				method: "POST",
				body: JSON.stringify(data),
			});
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["billing"] });
		},
	});
}

// ===========================================================================
// V2 Licensing API Hooks
// ===========================================================================

// --- Plans (v2 capability-only) ---

export interface V2Plan {
	planId: string;
	name: string;
	slug: string;
	description: string | null;
	features: Record<string, boolean | number | string>;
	isDefault: boolean;
	displayOrder: number;
	metadata: Record<string, unknown> | null;
	isActive: boolean;
	createdAt: string;
	prices?: V2Price[];
}

export interface V2Price {
	priceId: string;
	billingType: string;
	interval: string | null;
	intervalCount: number | null;
	amountCents: number;
	currency: string;
	externalProvider: string | null;
	externalPriceId: string | null;
	durationDays?: number | null;
	trialEnabled?: boolean;
	trialDays?: number | null;
	metadata?: Record<string, string | number | boolean | null>;
	isActive: boolean;
	createdAt: string;
}

export function useV2Plans(appId: string) {
	return useQuery({
		queryKey: ["v2-plans", appId],
		queryFn: () => fetchAPI<{ plans: V2Plan[] }>(`/v1/admin/apps/${appId}/plans`),
		enabled: !!appId,
		staleTime: 30_000,
	});
}

export function useCreateV2Plan(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (data: Record<string, unknown>) =>
			fetchAPI<V2Plan>(`/v1/admin/apps/${appId}/plans`, {
				method: "POST",
				body: JSON.stringify(data),
			}),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["v2-plans", appId] }),
	});
}

export function useUpdateV2Plan(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ planId, data }: { planId: string; data: Record<string, unknown> }) =>
			fetchAPI<V2Plan>(`/v1/admin/apps/${appId}/plans/${planId}`, {
				method: "PATCH",
				body: JSON.stringify(data),
			}),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["v2-plans", appId] }),
	});
}

export function useDeleteV2Plan(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (planId: string) => fetchAPI(`/v1/admin/apps/${appId}/plans/${planId}`, { method: "DELETE" }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["v2-plans", appId] }),
	});
}

// --- Prices ---

export function useV2Prices(appId: string, planId: string) {
	return useQuery({
		queryKey: ["v2-prices", appId, planId],
		queryFn: () =>
			fetchAPI<{ prices: V2Price[] }>(`/v1/admin/apps/${appId}/plans/${planId}/prices?includeInactive=true`),
		enabled: !!appId && !!planId,
		staleTime: 30_000,
	});
}

export function useCreateV2Price(appId: string, planId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (data: Record<string, unknown>) =>
			fetchAPI<V2Price>(`/v1/admin/apps/${appId}/plans/${planId}/prices`, {
				method: "POST",
				body: JSON.stringify(data),
			}),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["v2-prices", appId, planId] });
			queryClient.invalidateQueries({ queryKey: ["v2-plans", appId] });
		},
	});
}

export function useUpdateV2Price(appId: string, planId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ priceId, data }: { priceId: string; data: Record<string, unknown> }) =>
			fetchAPI<V2Price>(`/v1/admin/apps/${appId}/plans/${planId}/prices/${priceId}`, {
				method: "PATCH",
				body: JSON.stringify(data),
			}),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["v2-prices", appId, planId] });
			queryClient.invalidateQueries({ queryKey: ["v2-plans", appId] });
		},
	});
}

export function useSyncPrice(appId: string, planId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (priceId: string) =>
			fetchAPI(`/v1/admin/apps/${appId}/plans/${planId}/prices/${priceId}/sync`, {
				method: "POST",
			}),
		onSuccess: () => {
			// Refetch prices after a short delay to pick up updated external_provider/external_price_id
			setTimeout(() => {
				queryClient.invalidateQueries({ queryKey: ["v2-prices", appId, planId] });
			}, 3000);
		},
	});
}

// --- Licenses (v2 app-scoped) ---

export interface V2License {
	licenseId: string;
	appId?: string;
	userId?: string;
	userEmail?: string;
	userName?: string;
	plan?: { planId: string; name: string; slug: string };
	price?: { priceId: string; billingType: string; interval: string | null; amountCents: number };
	status: string;
	source: string;
	validUntil: string | null;
	maxActivations: number | null;
	activationsCount?: number;
	isTest: boolean;
	metadata: Record<string, unknown> | null;
	createdAt: string;
	updatedAt: string;
}

export interface V2LicenseHistory {
	historyId: string;
	changeType: string;
	oldValue: string | null;
	newValue: string | null;
	reason: string | null;
	notes: string | null;
	createdAt: string;
}

export function useV2Licenses(appId: string, params?: { status?: string; source?: string }) {
	const searchParams = new URLSearchParams();
	if (params?.status) searchParams.set("status", params.status);
	if (params?.source) searchParams.set("source", params.source);
	const qs = searchParams.toString();

	return useQuery({
		queryKey: ["v2-licenses", appId, params],
		queryFn: () => fetchAPI<{ licenses: V2License[] }>(`/v1/admin/apps/${appId}/licenses${qs ? `?${qs}` : ""}`),
		enabled: !!appId,
		staleTime: 30_000,
	});
}

export function useV2LicenseSummary(appId: string) {
	return useQuery({
		queryKey: ["v2-license-summary", appId],
		queryFn: () =>
			fetchAPI<{
				statusCounts: Record<string, number>;
				sourceCounts: Record<string, number>;
				planCounts: Record<string, number>;
				uniqueUsers: number;
			}>(`/v1/admin/apps/${appId}/licenses/summary`),
		enabled: !!appId,
		staleTime: 30_000,
	});
}

export function useGrantV2License(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (data: Record<string, unknown>) =>
			fetchAPI(`/v1/admin/apps/${appId}/licenses/grant`, {
				method: "POST",
				body: JSON.stringify(data),
			}),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["v2-licenses", appId] });
			queryClient.invalidateQueries({ queryKey: ["app-users"] });
			queryClient.invalidateQueries({ queryKey: ["v2-subscriptions", appId] });
			queryClient.invalidateQueries({ queryKey: ["v2-license-summary", appId] });
		},
	});
}

export function useUpdateV2License(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ licenseId, data }: { licenseId: string; data: Record<string, unknown> }) =>
			fetchAPI(`/v1/admin/apps/${appId}/licenses/${licenseId}`, {
				method: "PATCH",
				body: JSON.stringify(data),
			}),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["v2-licenses", appId] });
			queryClient.invalidateQueries({ queryKey: ["v2-license-summary", appId] });
			queryClient.invalidateQueries({ queryKey: ["app-users"] });
		},
	});
}

export function useRevokeV2License(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (licenseId: string) =>
			fetchAPI(`/v1/admin/apps/${appId}/licenses/${licenseId}`, { method: "DELETE" }),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["v2-licenses", appId] });
			queryClient.invalidateQueries({ queryKey: ["app-users"] });
			queryClient.invalidateQueries({ queryKey: ["v2-subscriptions", appId] });
			queryClient.invalidateQueries({ queryKey: ["v2-license-summary", appId] });
		},
	});
}

export function useV2LicenseHistory(appId: string, licenseId: string) {
	return useQuery({
		queryKey: ["v2-license-history", appId, licenseId],
		queryFn: () =>
			fetchAPI<{ history: V2LicenseHistory[] }>(`/v1/admin/apps/${appId}/licenses/${licenseId}/history`),
		enabled: !!appId && !!licenseId,
		staleTime: 30_000,
	});
}

// --- Subscriptions ---

export interface V2Subscription {
	subscriptionId: string;
	userId?: string;
	userEmail?: string;
	userName?: string;
	plan?: { planId: string; name: string; slug: string };
	price?: { priceId: string; billingType: string; interval: string | null; amountCents: number };
	status: string;
	provider: string | null;
	/** What this subscription costs each period. */
	amountCents: number | null;
	currency: string | null;
	billingInterval: string | null;
	canceledAt: string | null;
	billingPeriodStart: string | null;
	billingPeriodEnd: string | null;
	cancelAtPeriodEnd: boolean;
	createdAt: string;
}

export function useV2Subscriptions(appId: string, params?: { status?: string }) {
	const searchParams = new URLSearchParams();
	if (params?.status) searchParams.set("status", params.status);
	const qs = searchParams.toString();

	return useQuery({
		queryKey: ["v2-subscriptions", appId, params],
		queryFn: () =>
			fetchAPI<{ subscriptions: V2Subscription[] }>(`/v1/admin/apps/${appId}/subscriptions${qs ? `?${qs}` : ""}`),
		enabled: !!appId,
		staleTime: 30_000,
	});
}

export function useV2SubscriptionAction(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ subId, action, note }: { subId: string; action: string; note?: string }) =>
			fetchAPI(`/v1/admin/apps/${appId}/subscriptions/${subId}`, {
				method: "PATCH",
				body: JSON.stringify({ action, note }),
			}),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["v2-subscriptions", appId] });
			queryClient.invalidateQueries({ queryKey: ["v2-licenses", appId] });
			queryClient.invalidateQueries({ queryKey: ["app-users"] });
		},
	});
}

// --- Promotions ---

export interface V2PromotionPlan {
	planId: string;
	name: string;
}

export interface V2Promotion {
	promotionId: string;
	name: string;
	description: string | null;
	discountType: string;
	discountValue: number;
	startsAt: string;
	endsAt: string | null;
	allowedIntervals: string[] | null;
	isNewCustomersOnly: boolean;
	maxRedemptions: number | null;
	currentRedemptions: number;
	isActive: boolean;
	plans: V2PromotionPlan[];
	codes: V2PromoCode[];
	providerRefs?: V2ProviderRef[];
	createdAt: string;
	updatedAt: string;
}

export interface V2PromoCode {
	codeId: string;
	code: string;
	maxUses: number | null;
	currentUses: number;
	isActive: boolean;
	createdAt: string;
}

export interface V2ProviderRef {
	refId: string;
	providerCouponId: string;
	providerObjectType: string;
	isActive: boolean;
	createdAt: string;
}

export function useV2Promotions(appId: string) {
	return useQuery({
		queryKey: ["v2-promotions", appId],
		queryFn: () => fetchAPI<{ promotions: V2Promotion[] }>(`/v1/admin/apps/${appId}/promotions`),
		enabled: !!appId,
		staleTime: 30_000,
	});
}

export function useCreateV2Promotion(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (data: Record<string, unknown>) =>
			fetchAPI<V2Promotion>(`/v1/admin/apps/${appId}/promotions`, {
				method: "POST",
				body: JSON.stringify(data),
			}),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["v2-promotions", appId] }),
	});
}

export function useUpdateV2Promotion(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ promoId, data }: { promoId: string; data: Record<string, unknown> }) =>
			fetchAPI(`/v1/admin/apps/${appId}/promotions/${promoId}`, {
				method: "PATCH",
				body: JSON.stringify(data),
			}),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["v2-promotions", appId] }),
	});
}

export function useDeactivateV2Promotion(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (promoId: string) =>
			fetchAPI(`/v1/admin/apps/${appId}/promotions/${promoId}`, { method: "DELETE" }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["v2-promotions", appId] }),
	});
}

export function useCreateV2PromoCode(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ promoId, data }: { promoId: string; data: Record<string, unknown> }) =>
			fetchAPI(`/v1/admin/apps/${appId}/promotions/${promoId}/codes`, {
				method: "POST",
				body: JSON.stringify(data),
			}),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["v2-promotions", appId] }),
	});
}

export function useDeactivateV2PromoCode(appId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ promoId, codeId }: { promoId: string; codeId: string }) =>
			fetchAPI(`/v1/admin/apps/${appId}/promotions/${promoId}/codes/${codeId}`, { method: "DELETE" }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["v2-promotions", appId] }),
	});
}

// ─── Outbound Webhooks ────────────────────────────────────────────────────────

export interface AppWebhook {
	webhookId: string;
	url: string;
	events: string[];
	description: string | null;
	isActive: boolean;
	createdAt: string;
	updatedAt: string;
	/** Only returned on create / rotate-secret */
	secret?: string;
}

export interface WebhookHealth {
	total: number;
	success: number;
	failed: number;
	successRate: number | null;
	window: string;
}

export interface OutboundWebhookLog {
	logId: string;
	event: string;
	status: "success" | "failed" | "pending";
	responseStatus: number | null;
	durationMs: number | null;
	attempt: number;
	errorMessage: string | null;
	createdAt: string;
}

export function useAppWebhooks(appId: string) {
	return useQuery<{ webhooks: AppWebhook[]; total: number; supportedEvents: string[] }>({
		queryKey: ["app-webhooks", appId],
		queryFn: () => fetchAPI(`/v1/admin/apps/${appId}/webhooks`),
		enabled: !!appId,
		staleTime: 30_000,
	});
}

export function useWebhookHealth(appId: string) {
	return useQuery<{ health: WebhookHealth }>({
		queryKey: ["app-webhook-health", appId],
		queryFn: () => fetchAPI(`/v1/admin/apps/${appId}/webhooks/health`),
		enabled: !!appId,
		staleTime: 60_000,
	});
}

export function useOutboundWebhookLogs(appId: string, webhookId: string) {
	return useQuery<{ logs: OutboundWebhookLog[]; total: number }>({
		queryKey: ["app-webhook-logs", appId, webhookId],
		queryFn: () => fetchAPI(`/v1/admin/apps/${appId}/webhooks/${webhookId}/logs?limit=50`),
		enabled: !!appId && !!webhookId,
		staleTime: 15_000,
	});
}

export function useCreateWebhook(appId: string) {
	const queryClient = useQueryClient();
	return useMutation<AppWebhook, Error, { url: string; events: string[]; description?: string }>({
		mutationFn: (data) =>
			fetchAPI<{ webhook: AppWebhook }>(`/v1/admin/apps/${appId}/webhooks`, {
				method: "POST",
				body: JSON.stringify(data),
			}).then((r) => r.webhook),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["app-webhooks", appId] }),
	});
}

export function useUpdateWebhook(appId: string) {
	const queryClient = useQueryClient();
	return useMutation<
		AppWebhook,
		Error,
		{ webhookId: string; url?: string; events?: string[]; description?: string | null; isActive?: boolean }
	>({
		mutationFn: ({ webhookId, ...data }) =>
			fetchAPI<{ webhook: AppWebhook }>(`/v1/admin/apps/${appId}/webhooks/${webhookId}`, {
				method: "PATCH",
				body: JSON.stringify(data),
			}).then((r) => r.webhook),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["app-webhooks", appId] }),
	});
}

export function useResendOutboundWebhook(appId: string, webhookId: string) {
	const queryClient = useQueryClient();
	return useMutation<{ queued: boolean }, Error, string>({
		mutationFn: (logId) =>
			fetchAPI(`/v1/admin/apps/${appId}/webhooks/${webhookId}/logs/${logId}/resend`, {
				method: "POST",
			}),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["app-webhook-logs", appId, webhookId] }),
	});
}

export function useDeleteWebhook(appId: string) {
	const queryClient = useQueryClient();
	return useMutation<void, Error, string>({
		mutationFn: (webhookId) => fetchAPI(`/v1/admin/apps/${appId}/webhooks/${webhookId}`, { method: "DELETE" }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["app-webhooks", appId] }),
	});
}

export function useRotateWebhookSecret(appId: string) {
	return useMutation<{ webhookId: string; secret: string }, Error, string>({
		mutationFn: (webhookId) =>
			fetchAPI(`/v1/admin/apps/${appId}/webhooks/${webhookId}/rotate-secret`, { method: "POST" }),
	});
}

export function useSendTestEvent(appId: string) {
	return useMutation<
		{ success: boolean; event: string; durationMs: number; responseStatus: number | null; deliveryId: string },
		Error,
		{ webhookId: string; event: string }
	>({
		mutationFn: ({ webhookId, event }) =>
			fetchAPI(`/v1/admin/apps/${appId}/webhooks/${webhookId}/test`, {
				method: "POST",
				body: JSON.stringify({ event }),
			}),
	});
}
