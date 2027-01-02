import { Breadcrumb, BreadcrumbButton, BreadcrumbItem, BreadcrumbList } from "@nube-auth/components";
import { Link, useLocation, useParams } from "react-router-dom";
import { useApp, useProject } from "../hooks/api";
import { activeItem, navigationFor } from "./navigation";

// Pages that are not in the menu.
const OTHER_PAGES: Record<string, string> = {
	"/projects/new": "New project",
	"/profile": "Profile",
	"/onboarding": "Get started",
};

/** Where you are: project / app / page. Phones show the page only. */
export function TopBarPath() {
	const { pathname } = useLocation();
	const { projectId, appId } = useParams<{ projectId?: string; appId?: string }>();
	const { data: project } = useProject(projectId ?? "");
	const { data: app } = useApp(projectId ?? "", appId ?? "");
	const page =
		OTHER_PAGES[pathname] ??
		(pathname.endsWith("/apps/new")
			? "New app"
			: activeItem(navigationFor({ projectId, appId, paymentPlayground: true }), pathname)?.label);

	return (
		<Breadcrumb aria-label="Where you are" className="min-w-0 flex-1 text-sm">
			<BreadcrumbList className="flex-nowrap">
				{projectId && (
					<BreadcrumbItem className="min-w-0 max-md:hidden">
						<BreadcrumbButton className="truncate" render={<Link to={`/projects/${projectId}`} />}>
							{project?.name ?? "…"}
						</BreadcrumbButton>
					</BreadcrumbItem>
				)}
				{projectId && appId && (
					<BreadcrumbItem className="min-w-0 max-md:hidden">
						<BreadcrumbButton
							className="truncate"
							render={<Link to={`/projects/${projectId}/apps/${appId}`} />}
						>
							{app?.name ?? "…"}
						</BreadcrumbButton>
					</BreadcrumbItem>
				)}
				<BreadcrumbItem className="min-w-0">
					<span aria-current="page" className="truncate font-semibold">
						{page}
					</span>
				</BreadcrumbItem>
			</BreadcrumbList>
		</Breadcrumb>
	);
}
