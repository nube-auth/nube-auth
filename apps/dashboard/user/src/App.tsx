import {
	BrandLockup,
	Button,
	ConsoleHeader,
	ConsoleShell,
	cycleTheme,
	DocsLink,
	Icon,
	IconType,
	Spinner,
	useTheme,
} from "@nube-auth/components";
import type React from "react";
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes } from "react-router-dom";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { config } from "./config";
import { useAuth } from "./hooks/api";
import { HomePage } from "./pages/Home";
import { NotFoundPage } from "./pages/NotFound";
import { ProfilePage } from "./pages/Profile";
import { RootPage } from "./pages/Root";
import { SecurityPage } from "./pages/Security";
import { SessionsPage } from "./pages/Sessions";
import { SubscriptionsPage } from "./pages/Subscriptions";

const PAGES = [
	["/home", "Home"],
	["/profile", "Profile"],
	["/subscriptions", "Subscriptions"],
	["/sessions", "Sessions"],
	["/security", "Security"],
] as const;

function ProtectedLayout({ children }: { children: React.ReactNode }) {
	const { isAuthenticated, isLoading, logout, isLoggingOut } = useAuth();
	const { theme, setTheme } = useTheme();

	if (isLoading) {
		return (
			<div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background text-foreground">
				<Spinner />
				<span className="text-sm text-muted">Loading...</span>
			</div>
		);
	}

	if (!isAuthenticated) {
		return <Navigate to="/" replace />;
	}

	return (
		<ConsoleShell
			header={
				<>
					<ConsoleHeader
						brand={
							<Link to="/home" className="text-foreground no-underline">
								<BrandLockup envTag={config.envTag} />
							</Link>
						}
						theme={theme}
						onToggleTheme={() => setTheme(cycleTheme(theme))}
					>
						<DocsLink href={config.docsUrl} />
						<Button variant="outline" size="sm" disabled={isLoggingOut} onClick={() => logout()}>
							<Icon icon={IconType.Logout} size={16} />
							<span className="max-sm:sr-only">Sign out</span>
						</Button>
					</ConsoleHeader>
					<nav aria-label="Account" className="overflow-x-auto border-b border-border bg-card px-2 sm:px-4">
						<ul className="flex">
							{PAGES.map(([to, label]) => (
								<li key={to}>
									<NavLink
										to={to}
										className="block whitespace-nowrap border-b-2 border-transparent px-3 py-3 text-sm font-medium text-muted no-underline hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
									>
										{label}
									</NavLink>
								</li>
							))}
						</ul>
					</nav>
				</>
			}
		>
			{children}
		</ConsoleShell>
	);
}

function App() {
	useTheme();

	return (
		<BrowserRouter>
			<ErrorBoundary>
				<Routes>
					<Route path="/login" element={<RootPage />} />
					<Route
						path="/profile"
						element={
							<ProtectedLayout>
								<ProfilePage />
							</ProtectedLayout>
						}
					/>
					<Route
						path="/sessions"
						element={
							<ProtectedLayout>
								<SessionsPage />
							</ProtectedLayout>
						}
					/>
					<Route
						path="/subscriptions"
						element={
							<ProtectedLayout>
								<SubscriptionsPage />
							</ProtectedLayout>
						}
					/>
					<Route
						path="/security"
						element={
							<ProtectedLayout>
								<SecurityPage />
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
			</ErrorBoundary>
		</BrowserRouter>
	);
}

export default App;
