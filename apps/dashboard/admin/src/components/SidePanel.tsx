import { Dialog, DialogClose, DialogPopup, DialogTitle, Icon, IconType } from "@nube-auth/components";
import type { ReactNode } from "react";

/** A panel on the right, for everything about one row of a table. */
export function SidePanel({
	title,
	onClose,
	children,
	footer,
}: {
	title: ReactNode;
	onClose: () => void;
	children: ReactNode;
	footer?: ReactNode;
}) {
	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className="top-0 right-0 left-auto flex h-dvh w-md max-w-full translate-x-0 translate-y-0 flex-col rounded-none motion-reduce:transition-none data-[ending-style]:translate-x-full data-[ending-style]:scale-100 data-[starting-style]:translate-x-full data-[starting-style]:scale-100">
				<header className="flex items-start gap-3 border-b border-border px-5 py-4">
					<DialogTitle className="min-w-0 flex-1 text-lg">{title}</DialogTitle>
					<DialogClose aria-label="Close" className="size-8.5 px-0">
						<Icon icon={IconType.Close} size={18} />
					</DialogClose>
				</header>
				<div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-5">{children}</div>
				{footer && <footer className="flex flex-wrap gap-2 border-t border-border px-5 py-4">{footer}</footer>}
			</DialogPopup>
		</Dialog>
	);
}
