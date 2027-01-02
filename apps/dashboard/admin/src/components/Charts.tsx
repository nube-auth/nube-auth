import { formatDate } from "@nube-auth/components";

const WEEK = 7 * 86_400_000;

/** New users in each week. The last bar is the past 7 days. */
export function WeekChart({ weeks, until }: { weeks: number[]; until: number }) {
	const most = Math.max(...weeks, 1);
	const startOf = (index: number) => formatDate(until - (weeks.length - index) * WEEK);
	return (
		<ol className="flex h-52 items-end gap-1.5 pt-4 sm:gap-4">
			{weeks.map((count, index) => {
				const isLast = index === weeks.length - 1;
				return (
					<li
						key={index}
						className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5 text-sm text-muted tabular-nums"
					>
						<span className="sr-only">{isLast ? "The last 7 days" : `Week from ${startOf(index)}`}: </span>
						<span>{count}</span>
						<span
							aria-hidden="true"
							className={`w-full max-w-12 rounded-t ${isLast ? "bg-primary" : "bg-primary/35"}`}
							style={{ height: `max(3px, ${(count / most) * 75}%)` }}
						/>
						<span aria-hidden="true" className="h-5 whitespace-nowrap text-[13px]">
							{isLast ? "Now" : index % 4 === 0 ? startOf(index).slice(0, -5) : ""}
						</span>
					</li>
				);
			})}
		</ol>
	);
}

/** Rows with a bar for each one's size next to the largest. */
export function Shares({
	rows,
	empty,
}: {
	rows: { key: string; name: string; detail?: string; count: number }[];
	empty: string;
}) {
	if (rows.length === 0) return <p className="py-6 text-center text-muted">{empty}</p>;
	const most = Math.max(...rows.map((row) => row.count), 1);
	return (
		<ul className="flex flex-col gap-3.5 py-2">
			{rows.map((row) => (
				<li key={row.key}>
					<div className="flex justify-between gap-3">
						<span className="min-w-0 truncate">
							<span className="font-medium">{row.name}</span>
							{row.detail && <span className="text-sm text-muted"> {row.detail}</span>}
						</span>
						<span className="tabular-nums">{row.count}</span>
					</div>
					<div aria-hidden="true" className="mt-1.5 h-1.5 rounded-full bg-(--track)">
						<div
							className="h-full rounded-full bg-primary"
							style={{ width: `${(row.count / most) * 100}%` }}
						/>
					</div>
				</li>
			))}
		</ul>
	);
}
