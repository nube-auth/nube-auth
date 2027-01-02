import {
	Alert,
	Button,
	Checkbox,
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
	FieldLabel,
	formatDateTime,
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
import { type FormEvent, type ReactNode, useState } from "react";
import { useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { StatusChip } from "../components/List";
import { CopyButton, LoadFailed, PageHeader, StatCard } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { RowMenu } from "../components/RowMenu";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import {
	type AppWebhook,
	useApp,
	useAppWebhooks,
	useCreateWebhook,
	useDeleteWebhook,
	useOutboundWebhookLogs,
	useResendOutboundWebhook,
	useRotateWebhookSecret,
	useSendTestEvent,
	useUpdateWebhook,
	useWebhookHealth,
} from "../hooks/api";

const GROUP_NAMES: Record<string, string> = {
	user: "Users",
	oauth: "Connected accounts",
	session: "Sessions",
	license: "Licenses",
	subscription: "Subscriptions",
	plan: "Plans",
};

const DIALOG = "flex max-h-[calc(100dvh-2rem)] flex-col";

/** "*" stands for every event, also those added later. */
function eventSummary(events: string[], supported: string[]) {
	const sent = supported.filter((event) => events.includes(event)).length;
	if (events.includes("*") || (sent > 0 && sent === supported.length)) return "All events";
	return `${sent} ${sent === 1 ? "event" : "events"}`;
}

export function AppWebhooksPage() {
	const { projectId = "", appId = "" } = useParams<{ projectId: string; appId: string }>();
	const { showToast } = useToast();
	const { data: app } = useApp(projectId, appId);
	const query = useAppWebhooks(appId);
	const health = useWebhookHealth(appId).data?.health;
	const update = useUpdateWebhook(appId);
	const remove = useDeleteWebhook(appId);
	const rotate = useRotateWebhookSecret(appId);

	const [editing, setEditing] = useState<AppWebhook | "new" | null>(null);
	const [testing, setTesting] = useState<AppWebhook | null>(null);
	const [logs, setLogs] = useState<AppWebhook | null>(null);
	const [rotating, setRotating] = useState<AppWebhook | null>(null);
	const [deleting, setDeleting] = useState<AppWebhook | null>(null);
	const [secret, setSecret] = useState<string | null>(null);

	const webhooks = query.data?.webhooks;
	const supported = query.data?.supportedEvents ?? [];
	const failed = (error: unknown) => showToast(error instanceof Error ? error.message : "That did not work", "error");
	const add = (
		<Button onClick={() => setEditing("new")}>
			<Icon icon={IconType.Add} size={16} />
			Add an endpoint
		</Button>
	);

	return (
		<>
			<PageHeader title="Webhooks" actions={webhooks?.length ? add : undefined}>
				Nube Auth tells your server what happens in {app?.name ?? "this app"}.
			</PageHeader>

			{health && (
				<dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
					<StatCard label="Deliveries, 7 days" value={health.total} />
					<StatCard label="Delivered, 7 days" value={health.success} />
					<StatCard label="Failed, 7 days" value={health.failed} />
					<StatCard
						label="Success rate, 7 days"
						value={health.successRate != null ? `${health.successRate}%` : "None yet"}
					/>
				</dl>
			)}

			{query.isPending ? (
				<PageLoader />
			) : !webhooks ? (
				<LoadFailed onRetry={query.refetch}>The webhooks did not load.</LoadFailed>
			) : (
				<DataTable
					isEmpty={webhooks.length === 0}
					emptyState={
						<EmptyState
							icon={IconType.Flash}
							title="No endpoint yet"
							description="Add an address on your server to receive events."
							action={add}
						/>
					}
				>
					<TableHeader>
						<tr>
							<TableHead>Address</TableHead>
							<TableHead className="max-sm:hidden">Events</TableHead>
							<TableHead>Status</TableHead>
							<TableHead>
								<span className="sr-only">Actions</span>
							</TableHead>
						</tr>
					</TableHeader>
					<TableBody>
						{webhooks.map((webhook) => (
							<DataTableRow key={webhook.webhookId}>
								<TableCell className="w-full">
									<div className="font-mono text-sm break-all">{webhook.url}</div>
									{webhook.description && (
										<div className="text-sm text-muted">{webhook.description}</div>
									)}
									<div className="text-sm text-muted sm:hidden">
										{eventSummary(webhook.events, supported)}
									</div>
								</TableCell>
								<TableCell className="whitespace-nowrap text-muted max-sm:hidden">
									{eventSummary(webhook.events, supported)}
								</TableCell>
								<TableCell>
									<Chip size="sm" variant={webhook.isActive ? "success" : "default"}>
										{webhook.isActive ? "On" : "Off"}
									</Chip>
								</TableCell>
								<TableCell className="text-right">
									<RowMenu label={`Actions for ${webhook.url}`}>
										<MenuItem onClick={() => setEditing(webhook)}>
											<Icon icon={IconType.Edit} />
											Edit
										</MenuItem>
										<MenuItem
											onClick={() =>
												update.mutate(
													{ webhookId: webhook.webhookId, isActive: !webhook.isActive },
													{
														onSuccess: () =>
															showToast(
																`The endpoint is ${webhook.isActive ? "off" : "on"}`,
																"success",
															),
														onError: failed,
													},
												)
											}
										>
											<Icon icon={IconType.Flash} />
											{webhook.isActive ? "Turn off" : "Turn on"}
										</MenuItem>
										<MenuItem onClick={() => setTesting(webhook)}>
											<Icon icon={IconType.CheckCircle} />
											Send a test
										</MenuItem>
										<MenuItem onClick={() => setRotating(webhook)}>
											<Icon icon={IconType.Refresh} />
											New signing secret
										</MenuItem>
										<MenuItem onClick={() => setLogs(webhook)}>
											<Icon icon={IconType.ChartColumn} />
											See deliveries
										</MenuItem>
										<MenuSeparator />
										<MenuItem onClick={() => setDeleting(webhook)}>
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
				<EndpointDialog
					appId={appId}
					webhook={editing === "new" ? null : editing}
					supported={supported}
					onClose={() => setEditing(null)}
					onSecret={setSecret}
				/>
			)}
			{testing && (
				<TestDialog appId={appId} webhook={testing} supported={supported} onClose={() => setTesting(null)} />
			)}
			{logs && <DeliveriesDialog appId={appId} webhook={logs} onClose={() => setLogs(null)} />}
			{secret && <SecretDialog secret={secret} onClose={() => setSecret(null)} />}

			<ConfirmModal
				isOpen={!!rotating}
				onClose={() => setRotating(null)}
				onConfirm={async () => {
					if (!rotating) return;
					await rotate.mutateAsync(rotating.webhookId).then((result) => setSecret(result.secret), failed);
				}}
				title="Make a new signing secret?"
				message="The old secret stops working at once. Put the new one on your server right away."
				confirmText="Make a new secret"
				variant="warning"
			/>
			<ConfirmModal
				isOpen={!!deleting}
				onClose={() => setDeleting(null)}
				onConfirm={async () => {
					if (!deleting) return;
					await remove
						.mutateAsync(deleting.webhookId)
						.then(() => showToast("Deliveries stopped", "success"), failed);
				}}
				title="Delete this endpoint?"
				message={`Deliveries to ${deleting?.url} stop at once, and its delivery history is deleted too. To pause it instead, turn it off.`}
				confirmText="Delete"
				variant="danger"
			/>
		</>
	);
}

function EndpointDialog({
	appId,
	webhook,
	supported,
	onClose,
	onSecret,
}: {
	appId: string;
	webhook: AppWebhook | null;
	supported: string[];
	onClose: () => void;
	onSecret: (secret: string) => void;
}) {
	const { showToast } = useToast();
	const create = useCreateWebhook(appId);
	const update = useUpdateWebhook(appId);
	const [url, setUrl] = useState(webhook?.url ?? "");
	const [description, setDescription] = useState(webhook?.description ?? "");
	const [events, setEvents] = useState(webhook?.events ?? []);
	const [noEvents, setNoEvents] = useState(false);

	// An endpoint made before may hold an event that nothing sends anymore.
	const kept = events.filter((event) => event === "*" || supported.includes(event));
	const dropped = events.filter((event) => !kept.includes(event));
	const every = events.includes("*");
	const isOn = (event: string) => every || events.includes(event);
	const setOn = (list: string[], on: boolean) => {
		const rest = (every ? supported : events).filter((event) => !list.includes(event));
		setEvents(on ? [...rest, ...list] : rest);
	};
	const groups = Object.entries(
		supported.reduce<Record<string, string[]>>((all, event) => {
			const key = event.split(".")[0] ?? event;
			all[key] = [...(all[key] ?? []), event];
			return all;
		}, {}),
	);

	const isPending = create.isPending || update.isPending;
	const error = create.error ?? update.error;

	const submit = (event: FormEvent) => {
		event.preventDefault();
		setNoEvents(kept.length === 0);
		if (kept.length === 0) return;
		const done = () => {
			showToast("Endpoint saved", "success");
			onClose();
		};
		if (webhook) {
			update.mutate(
				{ webhookId: webhook.webhookId, url, events: kept, description: description || null },
				{ onSuccess: done },
			);
		} else {
			create.mutate(
				{ url, events: kept, description: description || undefined },
				{
					onSuccess: (created) => {
						if (created.secret) onSecret(created.secret);
						done();
					},
				},
			);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className={`${DIALOG} w-lg`}>
				<DialogHeader>
					<DialogTitle>{webhook ? "Edit the endpoint" : "Add an endpoint"}</DialogTitle>
				</DialogHeader>
				<form onSubmit={submit} className="flex min-h-0 flex-col">
					<DialogBody className="min-h-0 space-y-5 overflow-y-auto">
						<Field>
							<Label htmlFor="webhook-url">Address</Label>
							<Input
								id="webhook-url"
								type="url"
								required
								maxLength={2048}
								placeholder="https://example.com/webhooks/nube-auth"
								value={url}
								onChange={(event) => setUrl(event.target.value)}
							/>
						</Field>
						<Field>
							<Label htmlFor="webhook-description">
								Description <span className="text-muted">(optional)</span>
							</Label>
							<Input
								id="webhook-description"
								maxLength={255}
								value={description}
								onChange={(event) => setDescription(event.target.value)}
							/>
						</Field>
						<fieldset className="space-y-4">
							<legend className="font-semibold">Events</legend>
							<p className="text-sm text-muted">
								Sign-in events are sent for Google and GitHub sign-ins.
							</p>
							<EventBox
								label="All events"
								checked={every || supported.every((event) => events.includes(event))}
								onChange={(on) => setEvents(on ? supported : [])}
							/>
							{groups.map(([key, list]) => (
								<div key={key} className="space-y-2">
									<EventBox
										label={<span className="font-semibold">{GROUP_NAMES[key] ?? key}</span>}
										checked={list.every(isOn)}
										onChange={(on) => setOn(list, on)}
									/>
									<div className="grid gap-2 pl-6 sm:grid-cols-2">
										{list.map((event) => (
											<EventBox
												key={event}
												label={<span className="font-mono text-[13px] break-all">{event}</span>}
												checked={isOn(event)}
												onChange={(on) => setOn([event], on)}
											/>
										))}
									</div>
								</div>
							))}
						</fieldset>
						{dropped.length > 0 && (
							<Alert variant="info">
								No longer sent, and removed when you save: {dropped.join(", ")}.
							</Alert>
						)}
						{noEvents && kept.length === 0 && (
							<Alert variant="danger" role="alert">
								Choose at least one event.
							</Alert>
						)}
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

function EventBox({
	label,
	checked,
	onChange,
}: {
	label: ReactNode;
	checked: boolean;
	onChange: (checked: boolean) => void;
}) {
	return (
		<label className="flex cursor-pointer items-center gap-2 text-sm">
			<Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} />
			{label}
		</label>
	);
}

function TestDialog({
	appId,
	webhook,
	supported,
	onClose,
}: {
	appId: string;
	webhook: AppWebhook;
	supported: string[];
	onClose: () => void;
}) {
	const send = useSendTestEvent(appId);
	const [event, setEvent] = useState(supported.find((name) => webhook.events.includes(name)) ?? supported[0] ?? "");
	const result = send.data;

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className={`${DIALOG} w-md`}>
				<DialogHeader>
					<DialogTitle>Send a test</DialogTitle>
				</DialogHeader>
				<DialogBody className="min-h-0 space-y-4 overflow-y-auto">
					<p className="text-sm text-muted">
						Sends sample data now to <span className="break-all">{webhook.url}</span>.
					</p>
					<Field>
						<FieldLabel>Event</FieldLabel>
						<Select
							value={event}
							onChange={(value) => {
								setEvent(value);
								send.reset();
							}}
							options={supported.map((name) => ({ value: name, label: name }))}
							className="w-full"
						/>
					</Field>
					{result && (
						<p role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted">
							<StatusChip
								status={result.success ? "success" : "failed"}
								label={result.success ? "Delivered" : "Failed"}
							/>
							{result.responseStatus != null ? `HTTP ${result.responseStatus}` : "No answer"} after{" "}
							{result.durationMs} ms
						</p>
					)}
					{send.error && (
						<Alert variant="danger" role="alert">
							{send.error.message}
						</Alert>
					)}
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onClose}>
						Close
					</Button>
					<Button
						disabled={send.isPending || !event}
						onClick={() => send.mutate({ webhookId: webhook.webhookId, event })}
					>
						{send.isPending ? "Sending…" : "Send"}
					</Button>
				</DialogFooter>
			</DialogPopup>
		</Dialog>
	);
}

function DeliveriesDialog({ appId, webhook, onClose }: { appId: string; webhook: AppWebhook; onClose: () => void }) {
	const { showToast } = useToast();
	const query = useOutboundWebhookLogs(appId, webhook.webhookId);
	const resend = useResendOutboundWebhook(appId, webhook.webhookId);
	const logs = query.data?.logs;

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className={`${DIALOG} w-3xl`}>
				<DialogHeader>
					<DialogTitle>Deliveries</DialogTitle>
				</DialogHeader>
				<DialogBody className="min-h-0 space-y-3 overflow-y-auto">
					<p className="text-sm break-all text-muted">{webhook.url}</p>
					{!webhook.isActive && !!logs?.length && (
						<p className="text-sm text-muted">Turn the endpoint on to send one again.</p>
					)}
					{query.isPending ? (
						<PageLoader />
					) : !logs ? (
						<LoadFailed onRetry={query.refetch}>The deliveries did not load.</LoadFailed>
					) : (
						<DataTable
							isEmpty={logs.length === 0}
							emptyState={
								<EmptyState
									icon={IconType.Flash}
									title="No deliveries yet"
									description="They show up here after the first event or test."
								/>
							}
						>
							<TableHeader>
								<tr>
									<TableHead>Event</TableHead>
									<TableHead>Result</TableHead>
									<TableHead className="max-md:hidden">Try</TableHead>
								</tr>
							</TableHeader>
							<TableBody>
								{logs.map((log) => (
									<DataTableRow key={log.logId}>
										<TableCell className="w-full">
											<div className="font-mono text-[13px] break-all">{log.event}</div>
											<div className="text-sm text-muted">{formatDateTime(log.createdAt)}</div>
											{log.errorMessage && (
												<div className="text-sm break-words text-muted">{log.errorMessage}</div>
											)}
										</TableCell>
										<TableCell className="whitespace-nowrap">
											<StatusChip
												status={log.status}
												label={log.status === "success" ? "Delivered" : undefined}
											/>
											<div className="text-sm text-muted">
												{log.responseStatus != null && `HTTP ${log.responseStatus}`}
											</div>
											{log.durationMs != null && (
												<div className="text-sm text-muted max-sm:hidden">
													{log.durationMs} ms
												</div>
											)}
											{webhook.isActive && (
												<Button
													variant="outline"
													size="sm"
													className="mt-2 whitespace-nowrap"
													disabled={resend.isPending}
													onClick={() =>
														resend.mutate(log.logId, {
															onSuccess: () =>
																showToast("Queued to send again", "success"),
															onError: (error) => showToast(error.message, "error"),
														})
													}
												>
													Send again
												</Button>
											)}
										</TableCell>
										<TableCell className="text-muted max-md:hidden">
											{log.attempt || "Test"}
										</TableCell>
									</DataTableRow>
								))}
							</TableBody>
						</DataTable>
					)}
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onClose}>
						Close
					</Button>
				</DialogFooter>
			</DialogPopup>
		</Dialog>
	);
}

function SecretDialog({ secret, onClose }: { secret: string; onClose: () => void }) {
	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogPopup className={`${DIALOG} w-md`}>
				<DialogHeader>
					<DialogTitle>Signing secret</DialogTitle>
				</DialogHeader>
				<DialogBody className="min-h-0 space-y-4 overflow-y-auto">
					<Alert variant="warning">
						This secret is shown only once. Copy it now and keep it on your server.
					</Alert>
					<code className="block rounded bg-(--surface-secondary) p-3 text-sm break-all">{secret}</code>
					<CopyButton value={secret} label="Copy secret" />
					<p className="text-sm text-muted">Use it to check the X-Nube-Signature header of each request.</p>
				</DialogBody>
				<DialogFooter>
					<Button onClick={onClose}>Done</Button>
				</DialogFooter>
			</DialogPopup>
		</Dialog>
	);
}
