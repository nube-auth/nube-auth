import { Icon, type IconTypeName } from "@nube-auth/components";
import { Link } from "react-router-dom";
import { Panel } from "./Page";

export interface AttentionItem {
	icon: IconTypeName;
	title: string;
	detail: string;
	to: string;
	link: string;
	/** Something is broken, not only worth a look. */
	urgent?: boolean;
}

/** What to look at now. `failed` says that some of it could not be checked. */
export function NeedsAttention({ items, failed }: { items: AttentionItem[]; failed?: boolean }) {
	return (
		<Panel title="Needs attention">
			{items.length === 0 && !failed && <p className="py-6 text-center text-muted">Nothing right now.</p>}
			<ul className="divide-y divide-border">
				{items.map((item) => (
					<li key={`${item.to} ${item.title}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3.5">
						<span
							className={`grid size-9 shrink-0 place-items-center rounded ${
								item.urgent
									? "bg-(--danger-bg) text-(--danger-text)"
									: "bg-(--warning-bg) text-(--warning-text)"
							}`}
						>
							<Icon icon={item.icon} size={18} />
						</span>
						<span className="min-w-40 flex-1">
							<span className="block font-medium">{item.title}</span>
							<span className="block text-sm text-muted">{item.detail}</span>
						</span>
						<Link to={item.to} className="text-sm font-medium text-primary">
							{item.link}
						</Link>
					</li>
				))}
			</ul>
			{failed && (
				<p role="alert" className="py-3 text-sm text-muted">
					Some of this could not be checked. Reload the page to try again.
				</p>
			)}
		</Panel>
	);
}

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
