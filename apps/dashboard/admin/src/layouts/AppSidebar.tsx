import {
	Avatar,
	AvatarFallback,
	BrandLockup,
	cn,
	Icon,
	IconType,
	initialsOf,
	Menu,
	MenuGroup,
	MenuGroupLabel,
	MenuItem,
	MenuPopup,
	MenuTrigger,
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupTitle,
	SidebarHeader,
	SidebarItem,
	SidebarItemButton,
	SidebarList,
	SidebarMenu,
	Spinner,
} from "@nube-auth/components";
import { DEFAULT_APP_ICON_ID, DEFAULT_PROJECT_ICON_ID } from "@nube-auth/shared";
import { Link, useLocation, useParams } from "react-router-dom";
import { EntityIcon } from "../components/EntityIcon";
import config from "../config";
import { type AdminUser, useApp, useProject, useProjectApps, useProjects } from "../hooks/api";
import { activeItem, navigationFor } from "./navigation";

interface AppSidebarProps {
	user: AdminUser;
	onLogout: () => void;
	isLoggingOut: boolean;
}

export function AppSidebar({ user, onLogout, isLoggingOut }: AppSidebarProps) {
	const { pathname } = useLocation();
	const { projectId, appId } = useParams<{ projectId?: string; appId?: string }>();
	const groups = navigationFor({ projectId, appId, paymentPlayground: user.paymentPlayground });
	const active = activeItem(groups, pathname);
	const email = user.email || user.primary_email || "";

	return (
		<Sidebar className="h-full text-sm">
			<SidebarHeader>
				{projectId ? (
					<Switcher projectId={projectId} appId={appId} />
				) : (
					<Link to="/home" className="flex h-12 items-center px-2.5 no-underline">
						<BrandLockup envTag={config.envTag} />
					</Link>
				)}
			</SidebarHeader>

			<SidebarContent>
				<SidebarMenu aria-label="Main">
					{groups.map((group) => (
						<SidebarGroup key={group.title} aria-label={group.title}>
							<SidebarGroupTitle className="pb-1 text-[13px] font-normal">
								{group.title}
							</SidebarGroupTitle>
							<SidebarList>
								{group.items.map((item) => {
									const isActive = item === active;
									return (
										<SidebarItem key={item.to}>
											<SidebarItemButton
												render={
													<Link to={item.to} aria-current={isActive ? "page" : undefined} />
												}
												active={isActive}
												className={cn(
													"font-medium",
													isActive &&
														"text-(--sidebar-active-text) **:[svg]:text-(--sidebar-active-text)",
												)}
											>
												<Icon icon={item.icon} />
												{item.label}
											</SidebarItemButton>
										</SidebarItem>
									);
								})}
							</SidebarList>
						</SidebarGroup>
					))}
				</SidebarMenu>
			</SidebarContent>

			<SidebarFooter>
				<Menu>
					<MenuTrigger
						data-slot="sidebar-item-button"
						render={
							<SidebarItemButton>
								<Avatar size="sm">
									<AvatarFallback>{initialsOf(user.name || email || "Admin")}</AvatarFallback>
								</Avatar>
								<span className="min-w-0 flex-1">
									<span className="block truncate font-medium">{user.name || "Admin"}</span>
									<span className="block truncate text-[13px] text-muted">{email}</span>
								</span>
								<Icon icon={IconType.Unfold} size={16} />
							</SidebarItemButton>
						}
					/>
					<MenuPopup className="w-(--anchor-width)" side="top" size="compact">
						<MenuItem render={<Link to="/profile" />}>
							<Icon icon={IconType.User} />
							Profile
						</MenuItem>
						<MenuItem onClick={onLogout} disabled={isLoggingOut}>
							<Icon icon={IconType.Logout} />
							{isLoggingOut ? "Signing out…" : "Sign out"}
						</MenuItem>
					</MenuPopup>
				</Menu>
			</SidebarFooter>
		</Sidebar>
	);
}

/** Shows the project or app you are in, and opens the others. */
function Switcher({ projectId, appId }: { projectId: string; appId?: string }) {
	const { data: project } = useProject(projectId);
	const { data: app } = useApp(projectId, appId ?? "");
	const current = appId ? app : project;

	return (
		<Menu>
			<MenuTrigger
				data-slot="sidebar-item-button"
				render={
					<SidebarItemButton className="h-12">
						<span className="grid size-8.5 shrink-0 place-items-center rounded bg-primary text-white">
							<EntityIcon
								id={current?.icon}
								fallbackId={appId ? DEFAULT_APP_ICON_ID : DEFAULT_PROJECT_ICON_ID}
								size={18}
							/>
						</span>
						<span className="min-w-0 flex-1">
							<span className="block truncate font-semibold">{current?.name ?? "…"}</span>
							<span className="block truncate text-[13px] text-muted">
								{appId ? project?.name : "Project"}
							</span>
						</span>
						<Icon icon={IconType.Unfold} size={16} />
					</SidebarItemButton>
				}
			/>
			<MenuPopup
				align="start"
				size="compact"
				className="max-h-(--available-height) w-(--anchor-width) overflow-y-auto"
			>
				<AppChoices projectId={projectId} projectName={project?.name} />
				<ProjectChoices />
			</MenuPopup>
		</Menu>
	);
}

// These two are only on the page while the menu is open, so the lists load when they are needed.
function AppChoices({ projectId, projectName }: { projectId: string; projectName?: string }) {
	const { data: apps, isPending } = useProjectApps(projectId);
	return (
		<MenuGroup>
			<MenuGroupLabel>Apps in {projectName ?? "this project"}</MenuGroupLabel>
			{isPending && <Spinner className="mx-auto my-2" />}
			{apps?.length === 0 && <p className="px-3 py-1.5 text-sm text-muted">No apps yet</p>}
			{apps?.map((app) => (
				<MenuItem key={app.id} render={<Link to={`/projects/${projectId}/apps/${app.id}`} />}>
					<EntityIcon id={app.icon} fallbackId={DEFAULT_APP_ICON_ID} size={16} />
					<span className="truncate">{app.name}</span>
				</MenuItem>
			))}
		</MenuGroup>
	);
}

function ProjectChoices() {
	const { data: projects, isPending } = useProjects();
	return (
		<MenuGroup>
			<MenuGroupLabel>Projects</MenuGroupLabel>
			{isPending && <Spinner className="mx-auto my-2" />}
			{projects?.map((project) => (
				<MenuItem key={project.id} render={<Link to={`/projects/${project.id}`} />}>
					<EntityIcon id={project.icon} fallbackId={DEFAULT_PROJECT_ICON_ID} size={16} />
					<span className="truncate">{project.name}</span>
				</MenuItem>
			))}
		</MenuGroup>
	);
}
