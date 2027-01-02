import {
	Alert,
	Breadcrumb,
	BreadcrumbButton,
	BreadcrumbItem,
	BreadcrumbList,
	Button,
	Card,
	CardBody,
	Chip,
	DataTable,
	DataTableRow,
	Dialog,
	DialogBody,
	DialogFooter,
	DialogHeader,
	DialogPopup,
	DialogTitle,
	EmptyState,
	Icon,
	IconType,
	Input,
	Menu,
	MenuItem,
	MenuPopup,
	MenuSeparator,
	MenuTrigger,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	Text,
} from "@nube-auth/components";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { PageLoader } from "../components/PageLoader";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import {
	type AppUser,
	useApp,
	useAppUsers,
	useProject,
	useRemoveAppUser,
	useUpdateV2License,
	useV2Plans,
} from "../hooks/api";

export function AppUsersPage() {
	const { projectId, appId } = useParams<{ projectId: string; appId: string }>();
	const { data: project, isLoading: projectLoading } = useProject(projectId || "");
	const { data: app, isLoading: appLoading } = useApp(projectId || "", appId || "");
	const { data, isLoading: usersLoading } = useAppUsers(projectId || "", appId || "");
	const { data: plansData } = useV2Plans(appId || "");
	const updateLicense = useUpdateV2License(appId || "");
	const removeAppUserMutation = useRemoveAppUser(projectId || "", appId || "");

	const [searchQuery, setSearchQuery] = useState("");
	const [filterStatus, setFilterStatus] = useState<string>("all");
	const [editingUser, setEditingUser] = useState<AppUser | null>(null);
	const [editPlanId, setEditPlanId] = useState("");
	const [editStatus, setEditStatus] = useState("active");
	const [userToRemove, setUserToRemove] = useState<{ id: string; name: string; email: string } | null>(null);
	const { showToast } = useToast();

	const users = data?.users || [];

	const plans = plansData?.plans ?? [];

	// Filter users based on search and status
	const filteredUsers = users.filter((user) => {
		const matchesSearch =
			user.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
			user.email.toLowerCase().includes(searchQuery.toLowerCase());

		const matchesStatus = filterStatus === "all" || user.status === filterStatus;

		return matchesSearch && matchesStatus;
	});

	const handleSuspendToggle = async (licenseId: string, currentStatus: string) => {
		try {
			await updateLicense.mutateAsync({
				licenseId,
				data: { status: currentStatus === "suspended" ? "active" : "suspended" },
			});
		} catch (err) {
			showToast(err instanceof Error ? err.message : "Failed to update user status", "error");
		}
	};

	const openEdit = (user: AppUser) => {
		updateLicense.reset();
		setEditingUser(user);
		setEditPlanId(plans.find((plan) => plan.slug === user.plan)?.planId ?? "");
		setEditStatus(user.status === "suspended" ? "suspended" : "active");
	};

	const handleEditSave = async () => {
		if (!editingUser?.licenseId) return;
		try {
			await updateLicense.mutateAsync({
				licenseId: editingUser.licenseId,
				data: { status: editStatus, ...(editPlanId ? { planId: editPlanId } : {}) },
			});
			setEditingUser(null);
		} catch {
			// The dialog stays open and shows updateLicense.error.
		}
	};

	const handleRemoveUser = async () => {
		if (!userToRemove) return;

		try {
			const result = await removeAppUserMutation.mutateAsync(userToRemove.id);
			showToast(result.message, "success");
			setUserToRemove(null);
		} catch (error: unknown) {
			if (error && typeof error === "object" && "message" in error) {
				showToast(`Failed to remove user: ${(error as { message: string }).message}`, "error");
			} else {
				showToast("Failed to remove user", "error");
			}
		}
	};

	const isUpdating = updateLicense.isPending;
	const isAnyUserActionPending = removeAppUserMutation.isPending || isUpdating;

	if (projectLoading || appLoading) {
		return <PageLoader />;
	}

	if (!project || !app) {
		return (
			<Alert variant="danger">
				<Icon icon={IconType.AlertCircle} size={20} />
				<span>Project or App not found</span>
			</Alert>
		);
	}

	return (
		<div className="space-y-6">
			{/* Breadcrumb */}
			<Breadcrumb>
				<BreadcrumbList>
					<BreadcrumbItem>
						<BreadcrumbButton render={<Link to="/projects" />}>Projects</BreadcrumbButton>
					</BreadcrumbItem>
					<BreadcrumbItem>
						<BreadcrumbButton render={<Link to={`/projects/${projectId}`} />}>
							{project.name}
						</BreadcrumbButton>
					</BreadcrumbItem>
					<BreadcrumbItem>
						<BreadcrumbButton render={<Link to={`/projects/${projectId}/apps/${appId}`} />}>
							{app.name}
						</BreadcrumbButton>
					</BreadcrumbItem>
					<BreadcrumbItem>
						<BreadcrumbButton active>Users</BreadcrumbButton>
					</BreadcrumbItem>
				</BreadcrumbList>
			</Breadcrumb>

			{/* Page Header */}
			<div className="flex items-center justify-between gap-4">
				<Text className="text-muted">Manage users and their licenses for {app.name}</Text>
			</div>

			{/* Filters */}
			<div className="flex items-center gap-3">
				<div className="w-full max-w-100">
					<Input
						type="text"
						placeholder="Search by name or email..."
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
					/>
				</div>

				{/* Status Filter */}
				<div className="min-w-40">
					<Select
						value={filterStatus}
						onChange={(value) => setFilterStatus(value)}
						placeholder="All Status"
						options={[
							{ value: "all", label: "All Status" },
							{ value: "active", label: "Active" },
							{ value: "suspended", label: "Suspended" },
							{ value: "expired", label: "Expired" },
							{ value: "no_license", label: "No license" },
						]}
					/>
				</div>
			</div>

			{/* Empty State */}
			{!usersLoading && filteredUsers.length === 0 && users.length === 0 && (
				<EmptyState
					icon={IconType.UserMultiple}
					title="No users yet"
					description="Users will appear here after they sign in to your app."
				/>
			)}

			{/* No Search Results */}
			{!usersLoading && filteredUsers.length === 0 && users.length > 0 && (
				<Card>
					<CardBody className="text-center py-10">
						<Text className="text-muted">No users found matching your search criteria.</Text>
					</CardBody>
				</Card>
			)}

			{/* Users Table */}
			{!usersLoading && filteredUsers.length > 0 && (
				<DataTable>
					<TableHeader>
						<tr>
							<TableHead>User</TableHead>
							<TableHead align="center">Plan</TableHead>
							<TableHead align="center">Status</TableHead>
							<TableHead align="center">Joined</TableHead>
							<TableHead align="center">License Valid Until</TableHead>
							<TableHead align="right">Actions</TableHead>
						</tr>
					</TableHeader>
					<TableBody>
						{filteredUsers.map((user) => (
							<DataTableRow key={user.id}>
								<TableCell>
									<div className="flex items-center gap-3">
										<div className="w-8 h-8 bg-linear-to-br from-primary to-primary/70 rounded-full flex items-center justify-center text-white text-sm font-semibold shrink-0">
											{(user.name || user.email).charAt(0).toUpperCase()}
										</div>
										<div>
											<Text className="font-medium mb-0.5">
												{user.name || "Anonymous"}
												{user.primaryEmailVerified && (
													<Icon
														icon={IconType.Check}
														size={14}
														className="text-primary ml-1 inline"
													/>
												)}
											</Text>
											<Text className="text-xs text-muted">{user.email}</Text>
										</div>
									</div>
								</TableCell>
								<TableCell align="center">
									<Chip variant={user.plan === "pro" ? "primary" : "default"} size="sm" pill>
										{user.plan}
									</Chip>
								</TableCell>
								<TableCell align="center">
									<Chip variant={user.status === "active" ? "success" : "danger"} size="sm" pill>
										{user.status}
									</Chip>
								</TableCell>
								<TableCell align="center">
									<Text className="text-muted">
										{new Date(user.createdAt * 1000).toLocaleDateString()}
									</Text>
								</TableCell>
								<TableCell align="center">
									{user.licenseValidUntil ? (
										(() => {
											const now = Math.floor(Date.now() / 1000);
											const daysUntilExpiry = Math.floor(
												(user.licenseValidUntil - now) / (24 * 60 * 60),
											);
											const isExpired = daysUntilExpiry < 0;
											const isExpiringSoon = daysUntilExpiry >= 0 && daysUntilExpiry <= 7;

											return (
												<div className="flex items-center justify-center gap-1.5">
													<Text
														className={
															isExpired
																? "text-danger"
																: isExpiringSoon
																	? "text-warning"
																	: "text-muted"
														}
													>
														{new Date(user.licenseValidUntil * 1000).toLocaleDateString()}
													</Text>
													{isExpired && (
														<Chip variant="danger" size="sm">
															EXPIRED
														</Chip>
													)}
													{isExpiringSoon && !isExpired && (
														<Chip variant="warning" size="sm">
															{daysUntilExpiry}d left
														</Chip>
													)}
												</div>
											);
										})()
									) : (
										<Text className="text-muted">Lifetime</Text>
									)}
								</TableCell>
								<TableCell align="right">
									<div className="flex gap-2 justify-end items-center">
										<Menu>
											<MenuTrigger
												render={
													<Button
														variant="outline"
														size="sm"
														disabled={isAnyUserActionPending}
													>
														<Icon icon={IconType.Menu} size={14} /> More actions
													</Button>
												}
											/>
											<MenuPopup align="end" size="compact">
												{user.licenseId && (
													<>
														<MenuItem
															onClick={() =>
																handleSuspendToggle(user.licenseId ?? "", user.status)
															}
															disabled={isAnyUserActionPending}
														>
															<Icon
																icon={
																	user.status === "suspended"
																		? IconType.Check
																		: IconType.Shield
																}
																size={14}
															/>
															{user.status === "suspended" ? "Activate" : "Suspend"}
														</MenuItem>
														<MenuItem
															onClick={() => openEdit(user)}
															disabled={isAnyUserActionPending}
														>
															<Icon icon={IconType.Edit} size={14} />
															Edit license
														</MenuItem>
														<MenuSeparator />
													</>
												)}

												<MenuItem
													onClick={() => {
														setUserToRemove({
															id: user.id,
															name: user.name || "",
															email: user.email,
														});
													}}
													disabled={isAnyUserActionPending}
													className="text-danger"
												>
													<Icon icon={IconType.Delete} size={14} className="text-danger" />
													Remove from app
												</MenuItem>
											</MenuPopup>
										</Menu>
									</div>
								</TableCell>
							</DataTableRow>
						))}
					</TableBody>
				</DataTable>
			)}

			{/* Edit User Modal */}
			{editingUser && (
				<Dialog open={!!editingUser} onOpenChange={(open: boolean) => !open && setEditingUser(null)}>
					<DialogPopup>
						<DialogHeader>
							<DialogTitle>Edit User License</DialogTitle>
							<Text className="text-muted mt-2">
								Update license plan and status for {editingUser.name || editingUser.email}
							</Text>
						</DialogHeader>

						<DialogBody>
							{updateLicense.error && (
								<Alert variant="danger" className="mb-4">
									<Icon icon={IconType.AlertCircle} size={20} />
									<span>{updateLicense.error.message}</span>
								</Alert>
							)}

							<div className="space-y-4">
								<div>
									<label className="block text-sm font-semibold text-muted mb-2">License Plan</label>
									<Select
										value={editPlanId}
										onChange={setEditPlanId}
										placeholder="Select plan..."
										options={plans.map((plan) => ({ value: plan.planId, label: plan.name }))}
										disabled={isUpdating}
										className={`w-full px-3 py-2.5 border border-border rounded-lg bg-bg-content text-text-primary text-14px ${
											isUpdating ? "opacity-60" : "opacity-100"
										}`}
									/>
								</div>

								<div>
									<label className="block text-sm font-semibold text-muted mb-2">Status</label>
									<Select
										value={editStatus}
										onChange={setEditStatus}
										options={[
											{ value: "active", label: "Active" },
											{ value: "suspended", label: "Suspended" },
										]}
										disabled={isUpdating}
										className={`w-full px-3 py-2.5 border border-border rounded-lg bg-bg-content text-text-primary text-14px ${
											isUpdating ? "opacity-60" : "opacity-100"
										}`}
									/>
								</div>
							</div>
						</DialogBody>

						<DialogFooter>
							<Button variant="secondary" onClick={() => setEditingUser(null)} disabled={isUpdating}>
								Cancel
							</Button>
							<Button variant="primary" onClick={handleEditSave} disabled={isUpdating}>
								{isUpdating && <Icon icon={IconType.Refresh} size={16} className="animate-spin" />}
								{isUpdating ? "Saving..." : "Save Changes"}
							</Button>
						</DialogFooter>
					</DialogPopup>
				</Dialog>
			)}

			<ConfirmModal
				isOpen={!!userToRemove}
				onClose={() => setUserToRemove(null)}
				onConfirm={handleRemoveUser}
				title="Remove User From App"
				message={`Remove ${userToRemove?.name || userToRemove?.email} from this app? Their app sessions, app license, and app membership record will be removed, and a running subscription is canceled at the payment provider. Their global account will remain.`}
				confirmText="Remove User"
				variant="danger"
			/>
		</div>
	);
}
