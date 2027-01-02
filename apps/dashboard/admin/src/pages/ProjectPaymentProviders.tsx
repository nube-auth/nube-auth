import {
	Alert,
	Button,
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
	Field,
	FieldDescription,
	FieldLabel,
	formatDate,
	Icon,
	IconType,
	Input,
	Label,
	MenuItem,
	MenuSeparator,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
} from "@nube-auth/components";
import { id as nubeId } from "@nube-auth/shared";
import { type FormEvent, useState } from "react";
import { useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { CopyButton, LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { RowMenu } from "../components/RowMenu";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import config from "../config";
import {
	useCreatePaymentProvider,
	useDeletePaymentProvider,
	useProjectPaymentProviders,
	useProjectRole,
	useSelectDefaultProjectProvider,
	useUpdatePaymentProvider,
} from "../hooks/api";

/** The Stripe events the API acts on. */
const STRIPE_EVENTS = [
	"checkout.session.completed",
	"checkout.session.async_payment_succeeded",
	"checkout.session.async_payment_failed",
	"invoice.payment_succeeded",
	"invoice.payment_failed",
	"customer.subscription.deleted",
	"charge.refunded",
];

type ProviderType = "stripe" | "dodo";
type Environment = "test" | "production";

const PROVIDERS: Record<
	ProviderType,
	{ label: string; keys: { name: string; label: string; secret?: boolean; optional?: boolean }[] }
> = {
	stripe: {
		label: "Stripe",
		keys: [
			{ name: "publishableKey", label: "Publishable key" },
			{ name: "secretKey", label: "Secret key", secret: true },
		],
	},
	dodo: {
		label: "Dodo Payments",
		keys: [
			{ name: "apiKey", label: "API key", secret: true },
			{ name: "publicKey", label: "Public key", optional: true },
		],
	},
};

interface PaymentProvider {
	id: string;
	name?: string | null;
	provider: ProviderType;
	environment: Environment;
	isActive: boolean;
	isDefault: boolean;
	hasWebhookSecret?: boolean;
	createdAt: string;
}

const webhookUrl = (provider: string, id: string) =>
	`${config.gatewayUrl.replace(/\/$/, "")}/v1/payment/webhooks/${provider}/${id}`;
const nameOf = (provider: PaymentProvider) => provider.name || PROVIDERS[provider.provider].label;

export default function ProjectPaymentProvidersPage() {
	const { projectId = "" } = useParams<{ projectId: string }>();
	const { showToast } = useToast();
	const role = useProjectRole(projectId);
	const query = useProjectPaymentProviders(projectId);
	const providers = query.data as PaymentProvider[] | undefined;
	const update = useUpdatePaymentProvider();
	const remove = useDeletePaymentProvider();
	const makeDefault = useSelectDefaultProjectProvider(projectId);

	const [editing, setEditing] = useState<PaymentProvider | "new" | null>(null);
	const [deleting, setDeleting] = useState<PaymentProvider | null>(null);

	const failed = (error: unknown) => showToast(error instanceof Error ? error.message : "That did not work", "error");
	const add = (
		<Button onClick={() => setEditing("new")}>
			<Icon icon={IconType.Add} size={16} />
			Add a provider
		</Button>
	);

	return (
		<>
			<PageHeader title="Payment providers" actions={providers?.length ? add : undefined}>
				Your own Stripe or Dodo Payments accounts. Your users pay you directly.
			</PageHeader>

			{role && role !== "owner" ? (
				<Alert variant="info">Only the owner of this project can see and change its payment providers.</Alert>
			) : query.isPending ? (
				<PageLoader />
			) : !providers ? (
				<LoadFailed onRetry={query.refetch}>The payment providers did not load.</LoadFailed>
			) : (
				<DataTable
					isEmpty={providers.length === 0}
					emptyState={
						<EmptyState
							icon={IconType.CreditCard}
							title="No payment provider yet"
							description="Add one to sell plans in this project's apps."
							action={add}
						/>
					}
				>
					<TableHeader>
						<tr>
							<TableHead>Provider</TableHead>
							<TableHead className="max-sm:hidden">Mode</TableHead>
							<TableHead>Status</TableHead>
							<TableHead className="max-md:hidden">Added</TableHead>
							<TableHead>
								<span className="sr-only">Actions</span>
							</TableHead>
						</tr>
					</TableHeader>
					<TableBody>
						{providers.map((provider) => (
							<DataTableRow key={provider.id}>
								<TableCell className="w-full">
									<div className="flex flex-wrap items-center gap-2 font-medium">
										{nameOf(provider)}
										{provider.isDefault && (
											<Chip size="sm" variant="info">
												Takes payments
											</Chip>
										)}
									</div>
									<div className="text-sm text-muted">{PROVIDERS[provider.provider].label}</div>
								</TableCell>
								<TableCell className="max-sm:hidden">
									<Chip size="sm" variant="outline">
										{provider.environment === "production" ? "Live" : "Test"}
									</Chip>
								</TableCell>
								<TableCell>
									{!provider.isActive ? (
										<Chip size="sm">Off</Chip>
									) : provider.hasWebhookSecret === false ? (
										<Chip size="sm" variant="warning">
											Needs webhook secret
										</Chip>
									) : (
										<Chip size="sm" variant="success">
											On
										</Chip>
									)}
								</TableCell>
								<TableCell className="whitespace-nowrap text-muted max-md:hidden">
									{formatDate(provider.createdAt)}
								</TableCell>
								<TableCell className="text-right">
									<RowMenu label={`Actions for ${nameOf(provider)}`}>
										<MenuItem onClick={() => setEditing(provider)}>
											<Icon icon={IconType.Edit} />
											Keys and webhook
										</MenuItem>
										{!provider.isDefault && provider.isActive && (
											<MenuItem
												onClick={() =>
													makeDefault.mutate(provider.id, {
														onSuccess: () =>
															showToast(
																`${nameOf(provider)} now takes the payments`,
																"success",
															),
														onError: failed,
													})
												}
											>
												<Icon icon={IconType.CheckCircle} />
												Use for payments
											</MenuItem>
										)}
										{!provider.isDefault && (
											<MenuItem
												onClick={() =>
													update.mutate(
														{
															projectId,
															providerId: provider.id,
															data: { isActive: !provider.isActive },
														},
														{
															onSuccess: () =>
																showToast(
																	`${nameOf(provider)} is ${provider.isActive ? "off" : "on"}`,
																	"success",
																),
															onError: failed,
														},
													)
												}
											>
												<Icon icon={IconType.Flash} />
												{provider.isActive ? "Turn off" : "Turn on"}
											</MenuItem>
										)}
										<MenuSeparator />
										<MenuItem onClick={() => setDeleting(provider)}>
											<Icon icon={IconType.Delete} />
											Delete
										</MenuItem>
									</RowMenu>
								</TableCell>
							</DataTableRow>
						))}
					</TableBody>
				</DataTable>
			)}

			{editing && (
				<ProviderDialog
					projectId={projectId}
					provider={editing === "new" ? null : editing}
					onClose={() => setEditing(null)}
				/>
			)}

			<ConfirmModal
				isOpen={!!deleting}
				onClose={() => setDeleting(null)}
				onConfirm={async () => {
					if (!deleting) return;
					await remove
						.mutateAsync({ projectId, providerId: deleting.id })
						.then(() => showToast("Payment provider deleted", "success"), failed);
				}}
				title={`Delete ${deleting ? nameOf(deleting) : ""}?`}
				message="Its keys are deleted here. Nothing changes in your account at the provider. You cannot undo this."
				confirmText="Delete"
				variant="danger"
			/>
		</>
	);
}

function ProviderDialog({
	projectId,
	provider,
	onClose,
}: {
	projectId: string;
	provider: PaymentProvider | null;
	onClose: () => void;
}) {
	const { showToast } = useToast();
	const create = useCreatePaymentProvider();
	const update = useUpdatePaymentProvider();
	// The address holds the ID, so a new provider gets its ID before it is saved.
	const [id] = useState(() => provider?.id ?? nubeId.paymentConfig());
	const [type, setType] = useState<ProviderType>(provider?.provider ?? "stripe");
	const [environment, setEnvironment] = useState<Environment>(provider?.environment ?? "test");
	const [name, setName] = useState(provider?.name ?? "");
	const [keys, setKeys] = useState<Record<string, string>>({});
	const [webhookSecret, setWebhookSecret] = useState("");

	const credentials = Object.fromEntries(Object.entries(keys).filter(([, value]) => value.trim() !== ""));
	// Saved keys are replaced all together, so one new key needs the others too.
	const needsKeys = !provider || Object.keys(credentials).length > 0;
	const isPending = create.isPending || update.isPending;
	const error = create.error ?? update.error;

	const submit = (event: FormEvent) => {
		event.preventDefault();
		const onSuccess = () => {
			showToast("Payment provider saved", "success");
			onClose();
		};
		if (provider) {
			update.mutate(
				{
					projectId,
					providerId: provider.id,
					data: {
						name: name || null,
						credentials: needsKeys ? credentials : undefined,
						webhookSecret: webhookSecret || undefined,
					},
				},
				{ onSuccess },
			);
		} else {
			create.mutate(
				{
					projectId,
					data: {
						provider: type,
						environment,
						name: name || undefined,
						credentials,
						webhookSecret: webhookSecret || undefined,
						publicId: id,
					},
				},
				{ onSuccess },
			);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className="flex max-h-[calc(100dvh-2rem)] w-lg flex-col">
				<DialogHeader>
					<DialogTitle>{provider ? nameOf(provider) : "Add a payment provider"}</DialogTitle>
				</DialogHeader>
				<form onSubmit={submit} className="flex min-h-0 flex-col">
					<DialogBody className="min-h-0 space-y-5 overflow-y-auto">
						<div className="grid grid-cols-2 gap-4">
							<Field>
								<FieldLabel>Provider</FieldLabel>
								<Select
									value={type}
									onChange={(value) => {
										setType(value as ProviderType);
										setKeys({});
									}}
									disabled={!!provider}
									options={Object.entries(PROVIDERS).map(([value, { label }]) => ({ value, label }))}
									className="w-full"
								/>
							</Field>
							<Field>
								<FieldLabel>Mode</FieldLabel>
								<Select
									value={environment}
									onChange={(value) => setEnvironment(value as Environment)}
									disabled={!!provider}
									options={[
										{ value: "test", label: "Test" },
										{ value: "production", label: "Live" },
									]}
									className="w-full"
								/>
							</Field>
						</div>
						<Field>
							<Label htmlFor="provider-name">
								Name <span className="text-muted">(optional)</span>
							</Label>
							<Input
								id="provider-name"
								maxLength={100}
								value={name}
								onChange={(event) => setName(event.target.value)}
							/>
						</Field>
						{PROVIDERS[type].keys.map((key) => (
							<Field key={key.name}>
								<Label htmlFor={`provider-${key.name}`}>
									{key.label} {key.optional && <span className="text-muted">(optional)</span>}
								</Label>
								<Input
									id={`provider-${key.name}`}
									type={key.secret ? "password" : "text"}
									autoComplete="off"
									required={needsKeys && !key.optional}
									placeholder={provider ? "Saved. Leave empty to keep it" : undefined}
									value={keys[key.name] ?? ""}
									onChange={(event) => setKeys({ ...keys, [key.name]: event.target.value })}
								/>
							</Field>
						))}

						<div className="space-y-3 border-t border-border pt-5">
							<h3 className="font-semibold">Webhook</h3>
							<p className="text-sm text-muted">
								{PROVIDERS[type].label} tells Nube Auth about payments at this address. Add it in your{" "}
								{PROVIDERS[type].label} dashboard, then paste the signing secret you get there.
							</p>
							<code className="block rounded bg-(--surface-secondary) p-3 text-sm break-all">
								{webhookUrl(type, id)}
							</code>
							<CopyButton value={webhookUrl(type, id)} label="Copy address" />
							{type === "stripe" && (
								<details className="text-sm">
									<summary className="cursor-pointer font-medium">Events to choose in Stripe</summary>
									<ul className="mt-2 space-y-1 font-mono text-[13px] text-muted">
										{STRIPE_EVENTS.map((event) => (
											<li key={event}>{event}</li>
										))}
									</ul>
								</details>
							)}
						</div>
						<Field>
							<Label htmlFor="provider-webhook-secret">Webhook signing secret</Label>
							<Input
								id="provider-webhook-secret"
								type="password"
								autoComplete="off"
								aria-describedby="provider-webhook-help"
								placeholder={provider?.hasWebhookSecret ? "Saved. Leave empty to keep it" : undefined}
								value={webhookSecret}
								onChange={(event) => setWebhookSecret(event.target.value)}
							/>
							<FieldDescription id="provider-webhook-help">
								Without it, payments are not recorded. You can add it later.
							</FieldDescription>
						</Field>
						{error && (
							<Alert variant="danger" role="alert">
								{error.message}
							</Alert>
						)}
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>
							Cancel
						</Button>
						<Button type="submit" disabled={isPending}>
							{isPending ? "Saving…" : "Save"}
						</Button>
					</DialogFooter>
				</form>
			</DialogPopup>
		</Dialog>
	);
}
