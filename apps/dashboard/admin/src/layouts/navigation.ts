import { IconType, type IconTypeName } from "@nube-auth/components";

export interface NavItem {
	to: string;
	label: string;
	icon: IconTypeName;
}

export interface NavGroup {
	title: string;
	items: NavItem[];
}

/** The menu for where you are: everything, one project, or one app. */
export function navigationFor({
	projectId,
	appId,
	paymentPlayground,
}: {
	projectId?: string;
	appId?: string;
	paymentPlayground?: boolean;
}): NavGroup[] {
	const project = `/projects/${projectId}`;
	const app = `${project}/apps/${appId}`;
	const back: NavGroup = {
		title: "Everything",
		items: [
			{ to: "/projects", label: "All projects", icon: IconType.Folder },
			{ to: "/billing", label: "Billing", icon: IconType.CreditCard },
		],
	};

	if (projectId && appId) {
		return [
			{
				title: "App",
				items: [
					{ to: app, label: "Overview", icon: IconType.Dashboard },
					{ to: `${app}/users`, label: "Users", icon: IconType.UserMultiple },
					{ to: `${app}/settings`, label: "App settings", icon: IconType.Settings },
				],
			},
			{
				title: "Sell",
				items: [
					{ to: `${app}/licenses`, label: "Licenses & plans", icon: IconType.Package },
					{ to: `${app}/subscriptions`, label: "Subscriptions", icon: IconType.Repeat },
					{ to: `${app}/promotions`, label: "Promotions", icon: IconType.Ticket },
					{ to: `${app}/payment`, label: "Payment config", icon: IconType.CreditCard },
				],
			},
			{
				title: "Connect",
				items: [
					{ to: `${app}/developers`, label: "Integration guide", icon: IconType.Code },
					{ to: `${app}/api-keys`, label: "API keys", icon: IconType.Key },
					{ to: `${app}/oauth`, label: "OAuth config", icon: IconType.ShieldKey },
					{ to: `${app}/webhooks`, label: "Webhooks", icon: IconType.Webhook },
				],
			},
			back,
		];
	}

	if (projectId) {
		return [
			{
				title: "Project",
				items: [
					{ to: project, label: "Overview", icon: IconType.Dashboard },
					{ to: `${project}/stats`, label: "Statistics", icon: IconType.ChartColumn },
					{ to: `${project}/apps`, label: "Apps", icon: IconType.LayoutGrid },
					{ to: `${project}/team`, label: "Team", icon: IconType.UserGroup },
					{ to: `${project}/payment-providers`, label: "Payment providers", icon: IconType.CreditCard },
					{ to: `${project}/settings`, label: "Project settings", icon: IconType.Settings },
				],
			},
			back,
		];
	}

	return [
		{
			title: "Everything",
			items: [
				{ to: "/home", label: "Home", icon: IconType.Home },
				{ to: "/projects", label: "Projects", icon: IconType.Folder },
				{ to: "/licenses", label: "All licenses", icon: IconType.License },
			],
		},
		{
			title: "Payments",
			items: [
				{ to: "/billing", label: "Billing", icon: IconType.CreditCard },
				{ to: "/refunds", label: "Refunds", icon: IconType.ReturnRequest },
				{ to: "/webhooks", label: "Provider events", icon: IconType.Webhook },
				{ to: "/export", label: "Export", icon: IconType.FileExport },
				...(paymentPlayground
					? [{ to: "/playground/payments", label: "Playground", icon: IconType.TestTube }]
					: []),
			],
		},
	];
}

/** The item for this address: the longest one it starts with, so an overview does not match its subpages. */
export function activeItem(groups: NavGroup[], pathname: string): NavItem | undefined {
	return groups
		.flatMap((group) => group.items)
		.filter((item) => pathname === item.to || pathname.startsWith(`${item.to}/`))
		.sort((a, b) => b.to.length - a.to.length)[0];
}
