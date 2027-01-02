import { Button, cn, Dialog, DialogClose, DialogPopup, DialogTitle, Icon, IconType } from "@nube-auth/components";
import { type ReactNode, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

export interface DashboardLayoutProps {
	children: ReactNode;
	sidebar: ReactNode;
	topBar?: ReactNode;
}

export function DashboardLayout({ children, sidebar, topBar }: DashboardLayoutProps) {
	const { pathname } = useLocation();
	const [collapsed, setCollapsed] = useState(false);
	const [drawerOpen, setDrawerOpen] = useState(false);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new page closes the drawer
	useEffect(() => setDrawerOpen(false), [pathname]);

	// The drawer is for narrow screens: close it when the window becomes wide, or the page stays blocked.
	useEffect(() => {
		const wide = window.matchMedia("(min-width: 64rem)");
		const close = () => setDrawerOpen(false);
		wide.addEventListener("change", close);
		return () => wide.removeEventListener("change", close);
	}, []);

	return (
		<div className="flex min-h-dvh bg-(--sidebar-bg)">
			<div className={cn("sticky top-0 h-dvh w-62 shrink-0 max-lg:hidden", collapsed && "hidden")}>{sidebar}</div>

			<Dialog open={drawerOpen} onOpenChange={setDrawerOpen}>
				<DialogPopup className="top-0 left-0 h-dvh w-72 max-w-[80vw] translate-x-0 translate-y-0 scale-100 rounded-none bg-(--sidebar-bg) motion-reduce:transition-none data-[ending-style]:-translate-x-full data-[ending-style]:scale-100 data-[starting-style]:-translate-x-full data-[starting-style]:scale-100">
					<DialogTitle className="sr-only">Menu</DialogTitle>
					{sidebar}
					<DialogClose
						aria-label="Close menu"
						className="absolute top-3 -right-11 size-9 px-0 text-white hover:bg-white/15"
					>
						<Icon icon={IconType.Close} size={18} />
					</DialogClose>
				</DialogPopup>
			</Dialog>

			<div
				className={cn(
					"flex min-w-0 flex-1 flex-col bg-background lg:my-2 lg:mr-2 lg:rounded-xl lg:ring lg:ring-border",
					collapsed && "lg:ml-2",
				)}
			>
				<header className="flex h-14 min-w-0 items-center gap-2.5 border-b border-border px-4 lg:px-6">
					<Button
						variant="plain"
						size="sm-icon"
						className="-ml-2 lg:hidden"
						aria-label="Open menu"
						onClick={() => setDrawerOpen(true)}
					>
						<Icon icon={IconType.Sidebar} size={18} />
					</Button>
					<Button
						variant="plain"
						size="sm-icon"
						className="-ml-2 max-lg:hidden"
						aria-label="Menu"
						aria-expanded={!collapsed}
						onClick={() => setCollapsed(!collapsed)}
					>
						<Icon icon={IconType.Sidebar} size={18} />
					</Button>
					{topBar}
				</header>
				<main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-6 lg:px-6">
					{children}
				</main>
			</div>
		</div>
	);
}
