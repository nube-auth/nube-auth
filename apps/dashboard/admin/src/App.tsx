import { cycleTheme, DocsLink, Spinner, ThemeToggle, Toast, useTheme } from "@nube-auth/components";
import { QueryClientProvider } from "@tanstack/react-query";
import { lazy, type ReactNode, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { SessionWatch } from "./components/SessionWatch";
import { ToastProvider } from "./components/Toast";
import { TwoFactorGate } from "./components/TwoFactor";
import config from "./config";
import { useLogout, useMe } from "./hooks/api";
import { AppSidebar } from "./layouts/AppSidebar";
import { DashboardLayout } from "./layouts/DashboardLayout";
import { TopBarPath } from "./layouts/TopBarPath";
import { queryClient } from "./lib/session";
import { NotFoundPage } from "./pages/NotFound";
import { RootPage } from "./pages/Root";

const AppApiKeysPage = lazy(() => import("./pages/AppApiKeys").then((module) => ({ default: module.AppApiKeysPage })));
const AppDetailPage = lazy(() => import("./pages/AppDetail").then((module) => ({ default: module.AppDetailPage })));
const AppDevelopersPage = lazy(() =>
	import("./pages/AppDevelopers").then((module) => ({ default: module.AppDevelopersPage })),
);
const AppLicensesPage = lazy(() =>
	import("./pages/AppLicenses").then((module) => ({ default: module.AppLicensesPage })),
);
const AppOAuthPage = lazy(() => import("./pages/AppOAuth"));
const AppPaymentSettingsPage = lazy(() => import("./pages/AppPaymentSettings"));
const AppPromotionsPage = lazy(() =>
	import("./pages/AppPromotions").then((module) => ({ default: module.AppPromotionsPage })),
);
const AppSettingsPage = lazy(() =>
	import("./pages/AppSettings").then((module) => ({ default: module.AppSettingsPage })),
);
const AppSetupPage = lazy(() => import("./pages/AppSetup").then((module) => ({ default: module.AppSetupPage })));
const AppSubscriptionsPage = lazy(() =>
	import("./pages/AppSubscriptions").then((module) => ({ default: module.AppSubscriptionsPage })),
);
const AppUsersPage = lazy(() => import("./pages/AppUsers").then((module) => ({ default: module.AppUsersPage })));
const AppWebhooksPage = lazy(() =>
	import("./pages/AppWebhooks").then((module) => ({ default: module.AppWebhooksPage })),
);
const BillingDashboardPage = lazy(() =>
	import("./pages/BillingDashboard").then((module) => ({ default: module.BillingDashboardPage })),
);
const CreateProjectPage = lazy(() =>
	import("./pages/CreateProject").then((module) => ({ default: module.CreateProjectPage })),
);
const HomePage = lazy(() => import("./pages/Home").then((module) => ({ default: module.HomePage })));
const LicensesPage = lazy(() => import("./pages/Licenses").then((module) => ({ default: module.LicensesPage })));
const OnboardingPage = lazy(() => import("./pages/Onboarding").then((module) => ({ default: module.OnboardingPage })));
const PaymentTestingPlayground = lazy(() => import("./pages/PaymentTestingPlayground"));
const ProfilePage = lazy(() => import("./pages/Profile").then((module) => ({ default: module.ProfilePage })));
const ProjectAppsPage = lazy(() =>
	import("./pages/ProjectApps").then((module) => ({ default: module.ProjectAppsPage })),
);
const ProjectDetailPage = lazy(() =>
	import("./pages/ProjectDetail").then((module) => ({ default: module.ProjectDetailPage })),
);
const ProjectPaymentProvidersPage = lazy(() => import("./pages/ProjectPaymentProviders"));
const ProjectSettingsPage = lazy(() =>
	import("./pages/ProjectSettings").then((module) => ({ default: module.ProjectSettingsPage })),
);
const ProjectStatsPage = lazy(() =>
	import("./pages/ProjectStats").then((module) => ({ default: module.ProjectStatsPage })),
);
const ProjectsPage = lazy(() => import("./pages/Projects"));
const ProjectTeamPage = lazy(() =>
	import("./pages/ProjectTeam").then((module) => ({ default: module.ProjectTeamPage })),
);
const RefundProcessingPage = lazy(() => import("./pages/RefundProcessing"));
const TransactionExportPage = lazy(() => import("./pages/TransactionExport"));
const WebhookMonitoringPage = lazy(() => import("./pages/WebhookMonitoring"));

// Theme wrapper to apply theme globally to all routes
function ThemeWrapper({ children }: { children: ReactNode }) {
	useTheme(); // Initialize theme on document root
	return <>{children}</>;
}

function ProtectedLayout({ children }: { children: ReactNode }) {
	const { data: user, isLoading } = useMe();
	const { theme, setTheme } = useTheme();
	const { mutate: logout, isPending: isLoggingOut } = useLogout();
	const { pathname, search } = useLocation();

	if (isLoading) {
		return (
			<div className="min-h-screen flex items-center justify-center">
				<div className="text-center">
					<Spinner className="mx-auto mb-4" />
					<p className="text-muted">Loading...</p>
				</div>
			</div>
		);
	}

	if (!user) {
		return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
	}

	const topBar = (
		<>
			<TopBarPath />
			<div className="flex shrink-0 items-center gap-2 sm:gap-3">
				<ThemeToggle theme={theme} onToggle={() => setTheme(cycleTheme(theme))} />
				<DocsLink href={config.docsUrl} />
			</div>
		</>
	);

	return (
		<DashboardLayout
			sidebar={<AppSidebar user={user} onLogout={logout} isLoggingOut={isLoggingOut} />}
			topBar={topBar}
		>
			<SessionWatch />
			<TwoFactorGate />
			<Suspense fallback={<Spinner className="mx-auto my-10" />}>{children}</Suspense>
		</DashboardLayout>
	);
}

function App() {
	return (
		<QueryClientProvider client={queryClient}>
			<ToastProvider>
				<Toast />
				<BrowserRouter>
					<ErrorBoundary>
						<ThemeWrapper>
							<Routes>
								<Route path="/login" element={<RootPage />} />
								<Route
									path="/onboarding"
									element={
										<ProtectedLayout>
											<OnboardingPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/profile"
									element={
										<ProtectedLayout>
											<ProfilePage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects"
									element={
										<ProtectedLayout>
											<ProjectsPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/new"
									element={
										<ProtectedLayout>
											<CreateProjectPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId"
									element={
										<ProtectedLayout>
											<ProjectDetailPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps"
									element={
										<ProtectedLayout>
											<ProjectAppsPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/stats"
									element={
										<ProtectedLayout>
											<ProjectStatsPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/team"
									element={
										<ProtectedLayout>
											<ProjectTeamPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/settings"
									element={
										<ProtectedLayout>
											<ProjectSettingsPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/payment-providers"
									element={
										<ProtectedLayout>
											<ProjectPaymentProvidersPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/new"
									element={
										<ProtectedLayout>
											<AppSetupPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId/users"
									element={
										<ProtectedLayout>
											<AppUsersPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId/settings"
									element={
										<ProtectedLayout>
											<AppSettingsPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId/oauth"
									element={
										<ProtectedLayout>
											<AppOAuthPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId/payment"
									element={
										<ProtectedLayout>
											<AppPaymentSettingsPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId/licenses"
									element={
										<ProtectedLayout>
											<AppLicensesPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId/subscriptions"
									element={
										<ProtectedLayout>
											<AppSubscriptionsPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId/promotions"
									element={
										<ProtectedLayout>
											<AppPromotionsPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId/api-keys"
									element={
										<ProtectedLayout>
											<AppApiKeysPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId/developers"
									element={
										<ProtectedLayout>
											<AppDevelopersPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId/webhooks"
									element={
										<ProtectedLayout>
											<AppWebhooksPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/projects/:projectId/apps/:appId"
									element={
										<ProtectedLayout>
											<AppDetailPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/licenses"
									element={
										<ProtectedLayout>
											<LicensesPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/billing"
									element={
										<ProtectedLayout>
											<BillingDashboardPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/webhooks"
									element={
										<ProtectedLayout>
											<WebhookMonitoringPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/refunds"
									element={
										<ProtectedLayout>
											<RefundProcessingPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/export"
									element={
										<ProtectedLayout>
											<TransactionExportPage />
										</ProtectedLayout>
									}
								/>
								<Route
									path="/playground/payments"
									element={
										<ProtectedLayout>
											<PaymentTestingPlayground />
										</ProtectedLayout>
									}
								/>
								<Route path="/" element={<RootPage />} />
								<Route
									path="/home"
									element={
										<ProtectedLayout>
											<HomePage />
										</ProtectedLayout>
									}
								/>
								<Route path="*" element={<NotFoundPage />} />
							</Routes>
						</ThemeWrapper>
					</ErrorBoundary>
				</BrowserRouter>
			</ToastProvider>
		</QueryClientProvider>
	);
}

export default App;
