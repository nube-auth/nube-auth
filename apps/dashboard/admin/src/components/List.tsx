import { Avatar, AvatarFallback, Button, Chip, Icon, IconType, Input, initialsOf } from "@nube-auth/components";

type Tone = "success" | "warning" | "danger" | "default";

/** One word and one color for each status, on every page. */
const STATUSES: Record<string, [label: string, tone: Tone]> = {
	active: ["Active", "success"],
	trialing: ["Trial", "warning"],
	canceled: ["Canceled", "default"],
	expired: ["Expired", "danger"],
	suspended: ["Suspended", "danger"],
	no_license: ["No license", "default"],
	past_due: ["Past due", "danger"],
	unpaid: ["Unpaid", "danger"],
	ended: ["Ended", "default"],
	paused: ["Paused", "warning"],
	incomplete: ["Not finished", "warning"],
	completed: ["Paid", "success"],
	abandoned: ["Not finished", "default"],
	refunded: ["Refunded", "default"],
	success: ["Done", "success"],
	pending: ["Pending", "warning"],
	failed: ["Failed", "danger"],
	disputed: ["Disputed", "danger"],
};

export function StatusChip({ status, label }: { status: string; label?: string }) {
	const [name, tone] = STATUSES[status] ?? [status.replace(/_/g, " "), "default"];
	return (
		<Chip size="sm" variant={tone}>
			{label ?? name}
		</Chip>
	);
}

/** Marks a payment that was no real money. */
export const TestChip = () => (
	<Chip size="sm" variant="outline">
		Test
	</Chip>
);

export function Person({ name, email }: { name?: string | null; email?: string | null }) {
	const shown = name || email || "No name";
	return (
		<div className="flex items-center gap-3">
			<Avatar size="sm" className="shrink-0 max-sm:hidden">
				<AvatarFallback>{initialsOf(shown)}</AvatarFallback>
			</Avatar>
			<div className="min-w-0">
				<div className="truncate font-medium">{shown}</div>
				{name && email && <div className="truncate text-sm text-muted">{email}</div>}
			</div>
		</div>
	);
}

export function SearchField({
	value,
	onChange,
	label,
}: {
	value: string;
	onChange: (value: string) => void;
	/** What you can search for, such as "Name or email". */
	label: string;
}) {
	return (
		<div className="relative w-full sm:w-72">
			<Icon
				icon={IconType.Search}
				size={16}
				className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
			/>
			<Input
				type="search"
				aria-label={label}
				placeholder={label}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				className="pl-9"
			/>
		</div>
	);
}

/** "1 to 20 of 55", with the buttons to go on. Nothing when everything fits on one page. */
export function Pager({
	offset,
	limit,
	total,
	onChange,
}: {
	offset: number;
	limit: number;
	total: number;
	onChange: (offset: number) => void;
}) {
	if (total <= limit && offset === 0) return null;
	return (
		<nav aria-label="Pages" className="flex items-center gap-2 text-sm text-muted">
			<span className="mr-auto tabular-nums">
				{Math.min(offset + 1, total)} to {Math.min(offset + limit, total)} of {total}
			</span>
			<Button
				variant="outline"
				size="sm"
				disabled={offset === 0}
				onClick={() => onChange(Math.max(0, offset - limit))}
			>
				Previous
			</Button>
			<Button
				variant="outline"
				size="sm"
				disabled={offset + limit >= total}
				onClick={() => onChange(offset + limit)}
			>
				Next
			</Button>
		</nav>
	);
}
