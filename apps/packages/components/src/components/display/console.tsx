import type { ReactNode } from "react";
import { Alert, Button, Card, Spinner } from "../../base";
import { cycleTheme, type Theme, useTheme } from "../../hooks/useTheme";
import { Icon, IconType } from "../../icons";
import { cn } from "../../lib/cn";
import { ThemeToggle } from "./ThemeToggle";

export function BrandLockup({ envTag, className }: { envTag?: string; className?: string }) {
	return (
		<span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
			<img src="/favicon.png" alt="" className="size-7 shrink-0" />
			<span className="truncate text-base font-semibold tracking-tight">Nube Auth</span>
			{envTag ? (
				<span className="shrink-0 rounded-full bg-(--info-bg) px-2 py-0.5 text-xs font-medium text-(--info-text)">
					{envTag}
				</span>
			) : null}
		</span>
	);
}

export function DocsLink({ href }: { href: string }) {
	return (
		<Button
			variant="outline"
			size="sm"
			className="max-sm:px-2"
			onClick={() => window.open(href, "_blank", "noopener,noreferrer")}
		>
			<Icon icon={IconType.BookOpen} size={16} />
			<span className="max-sm:sr-only">Docs</span>
		</Button>
	);
}

export function ConsoleHeader({
	brand,
	theme,
	onToggleTheme,
	children,
}: {
	brand: ReactNode;
	theme: Theme;
	onToggleTheme: () => void;
	children?: ReactNode;
}) {
	return (
		<header className="flex items-center justify-between gap-3 border-b border-border bg-card px-4 py-3 sm:px-6">
			<div className="min-w-0">{brand}</div>
			<div className="flex shrink-0 items-center gap-2 sm:gap-3">
				<ThemeToggle theme={theme} onToggle={onToggleTheme} />
				{children}
			</div>
		</header>
	);
}

export interface ConsoleLandingProps {
	title: string;
	subtitle: string;
	envTag: string;
	errorMessage?: string | null;
	/** Why the person sees this screen, when nothing went wrong. An error takes its place. */
	notice?: string | null;
	busy?: boolean;
	onSignIn: () => void;
	termsUrl: string;
	privacyUrl: string;
}

/** The sign-in screen of both dashboards. */
export function ConsoleLanding({
	title,
	subtitle,
	envTag,
	errorMessage,
	notice,
	busy = false,
	onSignIn,
	termsUrl,
	privacyUrl,
}: ConsoleLandingProps) {
	const { theme, setTheme } = useTheme();

	return (
		<div className="flex min-h-screen flex-col bg-background bg-[radial-gradient(600px_420px_at_50%_0,var(--primary-light),transparent)] text-foreground">
			<header className="flex items-center justify-between gap-3 px-4 py-4 sm:px-6">
				<BrandLockup envTag={envTag} />
				<ThemeToggle theme={theme} onToggle={() => setTheme(cycleTheme(theme))} />
			</header>
			<main className="flex flex-1 items-center justify-center px-4 pb-24 pt-8">
				<Card className="w-full max-w-sm p-8 text-center shadow-lg">
					<img src="/favicon.png" alt="" className="mx-auto size-13 rounded-xl" />
					<h1 className="mt-5 text-xl font-semibold tracking-tight">{title}</h1>
					<p className="mt-1.5 text-sm text-muted">{subtitle}</p>
					{errorMessage ? (
						<Alert variant="danger" role="alert" className="mt-5 py-2.5 text-left text-sm">
							<Icon icon={IconType.AlertCircle} size={16} />
							<span>{errorMessage}</span>
						</Alert>
					) : notice ? (
						<Alert variant="info" role="status" className="mt-5 py-2.5 text-left text-sm">
							<span>{notice}</span>
						</Alert>
					) : null}
					<Button variant="outline" size="lg" className="mt-6 w-full" onClick={onSignIn} disabled={busy}>
						{busy ? <Spinner /> : <Icon icon={IconType.Google} size={18} />}
						{busy ? "Opening Google…" : "Continue with Google"}
					</Button>
					<p className="mt-5 text-xs leading-relaxed text-muted">
						By continuing you agree to the{" "}
						<a href={termsUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">
							terms
						</a>{" "}
						and{" "}
						<a
							href={privacyUrl}
							target="_blank"
							rel="noopener noreferrer"
							className="text-primary underline"
						>
							privacy policy
						</a>
						.
					</p>
				</Card>
			</main>
		</div>
	);
}

export function ConsoleShell({ header, children }: { header: ReactNode; children: ReactNode }) {
	return (
		<div className="flex min-h-screen flex-col bg-background text-foreground">
			{header}
			<main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:py-10">{children}</main>
		</div>
	);
}
