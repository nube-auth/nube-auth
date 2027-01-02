import { Button, Card, EmptyState, Icon, type IconTypeName, Spinner } from "@nube-auth/components";
import type { ReactNode } from "react";

export function PageTitle({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div>
			<h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
			<p className="mt-1 text-muted">{children}</p>
		</div>
	);
}

/** A card with a list in it, in one of its four states: loading, failed, empty or full. */
export function ListCard({
	title,
	action,
	state,
	onRetry,
	empty,
	children,
}: {
	title: string;
	action?: ReactNode;
	state: "loading" | "failed" | "empty" | "full";
	onRetry: () => void;
	empty: { icon: IconTypeName; title: string; description: string };
	children: ReactNode;
}) {
	return (
		<Card className="px-5 py-4">
			<div className="flex min-h-8.5 flex-wrap items-center justify-between gap-2">
				<h2 className="font-semibold">{title}</h2>
				{state === "full" && action}
			</div>
			{state === "loading" && (
				<p role="status" className="flex items-center justify-center gap-2.5 py-10 text-sm text-muted">
					<Spinner /> Loading
				</p>
			)}
			{state === "failed" && (
				<div role="alert" className="flex flex-col items-center gap-3 py-8 text-center text-sm">
					<p>This list did not load.</p>
					<Button variant="outline" size="sm" onClick={onRetry}>
						Try again
					</Button>
				</div>
			)}
			{state === "empty" && <EmptyState {...empty} className="py-8" />}
			{state === "full" && <ul className="divide-y divide-border">{children}</ul>}
		</Card>
	);
}

export function ListRow({
	icon,
	title,
	detail,
	children,
}: {
	icon: IconTypeName;
	title: ReactNode;
	detail: ReactNode;
	children?: ReactNode;
}) {
	return (
		<li className="flex items-center gap-x-3.5 gap-y-2 py-3.5">
			<span className="grid size-9 shrink-0 place-items-center rounded bg-(--info-bg) text-(--info-text)">
				<Icon icon={icon} size={18} />
			</span>
			<div className="min-w-0 flex-1">
				<div className="flex flex-wrap items-center gap-2 font-medium">{title}</div>
				<p className="text-sm text-muted">{detail}</p>
			</div>
			{children}
		</li>
	);
}
