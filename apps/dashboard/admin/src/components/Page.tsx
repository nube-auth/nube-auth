import { Button, Card, Icon, IconType, type IconTypeName } from "@nube-auth/components";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { revenueAmounts, testNote } from "../lib/revenue";
import { EntityIcon } from "./EntityIcon";
import { useToast } from "./Toast";

export function PageTitle({ children }: { children: ReactNode }) {
	return <h1 className="text-2xl font-semibold tracking-tight">{children}</h1>;
}

export function PageHeader({
	title,
	children,
	actions,
}: {
	title: ReactNode;
	children?: ReactNode;
	actions?: ReactNode;
}) {
	return (
		<div className="flex flex-wrap items-end justify-between gap-4">
			<div className="min-w-0">
				<PageTitle>{title}</PageTitle>
				{children && <div className="mt-1 text-muted">{children}</div>}
			</div>
			{actions && <div className="flex flex-wrap gap-2">{actions}</div>}
		</div>
	);
}

/** In place of a list or page that did not load, so a failed server never looks like an empty one. */
export function LoadFailed({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
	return (
		<Card role="alert" className="flex flex-col items-center gap-3 px-5 py-10 text-center">
			<p>{children}</p>
			<Button variant="outline" size="sm" onClick={onRetry}>
				Try again
			</Button>
		</Card>
	);
}

export function StatCard({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }) {
	return (
		<Card className="flex flex-col gap-1 px-5 py-4">
			<dt className="text-sm text-muted">{label}</dt>
			<dd className="text-2xl font-semibold tracking-tight tabular-nums">{value}</dd>
			{detail && <dd className="text-sm text-muted">{detail}</dd>}
		</Card>
	);
}

/** What was paid, one amount per currency, with test payments named as such. */
export function PaidCard({ live, test }: { live: Record<string, number>; test: Record<string, number> }) {
	const [first, ...others] = revenueAmounts(live);
	const notes = [others.length > 0 && `and ${others.join(", ")}.`, "Before refunds.", testNote(test)];
	return <StatCard label="Paid so far" value={first} detail={notes.filter(Boolean).join(" ")} />;
}

/** A titled card. Lists and charts on an overview go in one. */
export function Panel({
	title,
	action,
	className = "",
	children,
}: {
	title: string;
	action?: ReactNode;
	className?: string;
	children: ReactNode;
}) {
	return (
		<Card className={`px-5 py-4 ${className}`}>
			<div className="flex min-h-8.5 items-center justify-between gap-2">
				<h2 className="font-semibold">{title}</h2>
				{action}
			</div>
			{children}
		</Card>
	);
}

/** The first cell of a project or app row. The link is what the keyboard reaches; the row itself is for the mouse. */
export function EntityLink({
	to,
	icon,
	fallbackIcon,
	name,
	detail,
}: {
	to: string;
	icon?: string | null;
	fallbackIcon: string;
	name: string;
	detail?: string;
}) {
	return (
		<Link
			to={to}
			onClick={(event) => event.stopPropagation()}
			className="items-center gap-3 outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2"
		>
			<span className="grid size-9 shrink-0 place-items-center rounded bg-(--info-bg) text-(--info-text)">
				<EntityIcon id={icon} fallbackId={fallbackIcon} size={18} />
			</span>
			<span className="min-w-0">
				<span className="block font-medium">{name}</span>
				{detail && <span className="line-clamp-1 text-sm text-muted">{detail}</span>}
			</span>
		</Link>
	);
}

export function CopyButton({
	value,
	label,
	icon = IconType.Copy,
}: {
	value: string;
	label: string;
	icon?: IconTypeName;
}) {
	const { showToast } = useToast();
	return (
		<Button
			type="button"
			variant="outline"
			onClick={() =>
				navigator.clipboard.writeText(value).then(
					() => showToast("Copied", "success"),
					() => showToast("Could not copy. Select the text and copy it yourself.", "error"),
				)
			}
		>
			<Icon icon={icon} size={16} />
			{label}
		</Button>
	);
}
