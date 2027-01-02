import {
	Button,
	DataTable,
	DataTableRow,
	EmptyState,
	Field,
	FieldLabel,
	formatDateTime,
	Icon,
	IconType,
	MenuItem,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
} from "@nube-auth/components";
import { type ReactNode, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DateRange, type Dates } from "../components/DateRange";
import { Pager, StatusChip } from "../components/List";
import { LoadFailed, PageHeader, Panel } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { RowMenu } from "../components/RowMenu";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { useRetryWebhook, useWebhookDetail, useWebhookLogs, type WebhookLog } from "../hooks/api";
import { providerLabel, providerOptions } from "../lib/providers";

/** The name in the filter, the word on the chip, and the chip's color. */
const EVENT_STATUSES: Record<WebhookLog["status"], [filter: string, chip: string, tone: string]> = {
	completed: ["Handled", "Handled", "completed"],
	failed: ["Failed", "Failed", "failed"],
	signature_failed: ["Bad signature", "Bad signature", "failed"],
	not_started: ["Waiting", "Waiting", "pending"],
	picked: ["Picked up", "Waiting", "pending"],
	processing: ["In progress", "Waiting", "pending"],
	skipped: ["Skipped", "Skipped", "skipped"],
};

const EventStatus = ({ status }: { status: WebhookLog["status"] }) => (
	<StatusChip status={EVENT_STATUSES[status]?.[2] ?? status} label={EVENT_STATUSES[status]?.[1]} />
);

function useRetry() {
	const { mutate, isPending, variables } = useRetryWebhook();
	const { showToast } = useToast();
	return {
		retrying: isPending ? variables : undefined,
		retry: (id: string) =>
			mutate(id, {
				onSuccess: () => showToast("Event queued again", "success"),
				onError: (error) => showToast(error.message, "error"),
			}),
	};
}

const LIMIT = 50;

export function WebhookMonitoringPage() {
	const [params, setParams] = useSearchParams();
	const [provider, setProvider] = useState("");
	const [dates, setDates] = useState<Dates>({ from: "", to: "" });
	const status = params.get("status") ?? "";
	const eventId = params.get("event");

	const withParam = (name: string, value: string) => {
		const next = new URLSearchParams(params);
		if (value) next.set(name, value);
		else next.delete(name);
		return next;
	};

	if (eventId) return <EventDetails id={eventId} back={`/webhooks?${withParam("event", "")}`} />;

	const filters = { provider, status, start_date: dates.from, end_date: dates.to };
	const filtered = Object.values(filters).some(Boolean);

	return (
		<>
			<PageHeader title="Provider events">What Stripe and Dodo told Nube Auth about payments.</PageHeader>

			<div className="flex flex-wrap items-end gap-3">
				<Field className="w-full sm:w-44">
					<FieldLabel>Status</FieldLabel>
					<Select
						value={status}
						onChange={(value) => setParams(withParam("status", value), { replace: true })}
						options={[
							{ value: "", label: "Any status" },
							...Object.entries(EVENT_STATUSES).map(([value, [label]]) => ({ value, label })),
						]}
						className="w-full"
					/>
				</Field>
				<Field className="w-full sm:w-44">
					<FieldLabel>Provider</FieldLabel>
					<Select
						value={provider}
						onChange={setProvider}
						options={[{ value: "", label: "Any provider" }, ...providerOptions]}
						className="w-full"
					/>
				</Field>
				<DateRange {...dates} onChange={setDates} />
				{filtered && (
					<Button
						variant="outline"
						onClick={() => {
							setProvider("");
							setDates({ from: "", to: "" });
							setParams({}, { replace: true });
						}}
					>
						Clear filters
					</Button>
				)}
			</div>

			{/* A new key starts the list at its first page again. */}
			<Events
				key={JSON.stringify(filters)}
				filters={filters}
				filtered={filtered}
				open={(id) => setParams(withParam("event", id))}
			/>
		</>
	);
}

function Events({
	filters,
	filtered,
	open,
}: {
	filters: Parameters<typeof useWebhookLogs>[0];
	filtered: boolean;
	open: (id: string) => void;
}) {
	const [offset, setOffset] = useState(0);
	const { data, isPending, refetch } = useWebhookLogs({ ...filters, limit: LIMIT, offset });
	const { retry, retrying } = useRetry();
	if (isPending) return <PageLoader />;
	if (!data) return <LoadFailed onRetry={refetch}>The events did not load.</LoadFailed>;

	return (
		<div className="space-y-3">
			<DataTable
				isEmpty={data.webhooks.length === 0}
				emptyState={
					<EmptyState
						icon={IconType.Webhook}
						title="No events"
						description={
							filtered
								? "No event matches these filters."
								: "Events show up here when a payment provider sends them."
						}
					/>
				}
			>
				<TableHeader>
					<tr>
						<TableHead>Event</TableHead>
						<TableHead className="max-md:hidden">Provider</TableHead>
						<TableHead>Status</TableHead>
						<TableHead className="max-sm:hidden">Received</TableHead>
						<TableHead>
							<span className="sr-only">Actions</span>
						</TableHead>
					</tr>
				</TableHeader>
				<TableBody>
					{data.webhooks.map((event) => (
						<DataTableRow key={event.id}>
							<TableCell className="w-full max-w-0">
								<button
									type="button"
									onClick={() => open(event.id)}
									className="block max-w-full cursor-pointer truncate text-left font-mono text-sm underline-offset-4 outline-primary hover:underline focus-visible:outline-2"
								>
									{event.event_type}
								</button>
							</TableCell>
							<TableCell className="max-md:hidden">{providerLabel(event.provider)}</TableCell>
							<TableCell className="whitespace-nowrap">
								<EventStatus status={event.status} />
							</TableCell>
							<TableCell className="whitespace-nowrap text-muted max-sm:hidden">
								{formatDateTime(event.received_at)}
							</TableCell>
							<TableCell className="text-right">
								<RowMenu label={`Actions for ${event.event_type}`}>
									<MenuItem onClick={() => open(event.id)}>
										<Icon icon={IconType.Eye} />
										View details
									</MenuItem>
									{event.status === "failed" && (
										<MenuItem disabled={retrying === event.id} onClick={() => retry(event.id)}>
											<Icon icon={IconType.Refresh} />
											Retry
										</MenuItem>
									)}
								</RowMenu>
							</TableCell>
						</DataTableRow>
					))}
				</TableBody>
			</DataTable>
			<Pager offset={offset} limit={LIMIT} total={data.pagination.total} onChange={setOffset} />
		</div>
	);
}

const Facts = ({ rows }: { rows: [label: string, value: ReactNode][] }) => (
	<dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
		{rows.map(([label, value]) => (
			<div key={label} className="contents">
				<dt className="text-muted max-sm:mt-2">{label}</dt>
				<dd className="min-w-0 break-words">{value}</dd>
			</div>
		))}
	</dl>
);

const Code = ({ children }: { children: ReactNode }) => (
	<pre className="mt-2 whitespace-pre-wrap break-all rounded bg-(--surface-secondary) p-3 font-mono text-xs">
		{children}
	</pre>
);

function EventDetails({ id, back }: { id: string; back: string }) {
	const { data: event, isPending, refetch } = useWebhookDetail(id);
	const { retry, retrying } = useRetry();
	const when = (date: string | undefined, none = "—") => (date ? formatDateTime(date) : none);
	const backLink = (
		<Link to={back} className="self-start text-sm underline underline-offset-4">
			Back to provider events
		</Link>
	);

	if (!event) {
		return (
			<>
				{backLink}
				<PageHeader title="Provider event" />
				{isPending ? <PageLoader /> : <LoadFailed onRetry={refetch}>The event did not load.</LoadFailed>}
			</>
		);
	}

	const failure = event.status === "failed" || event.status === "signature_failed" ? event.error_message : undefined;

	return (
		<>
			{backLink}
			<PageHeader
				title={<span className="break-all">{event.event_type}</span>}
				actions={
					event.status === "failed" &&
					event.content === "shown" && (
						<Button disabled={retrying === event.id} onClick={() => retry(event.id)}>
							{retrying === event.id ? "Retrying…" : "Retry event"}
						</Button>
					)
				}
			>
				An event from {providerLabel(event.provider)}.
			</PageHeader>

			<Panel title="What happened">
				<Facts
					rows={[
						["Status", <EventStatus key="status" status={event.status} />],
						["Received", formatDateTime(event.received_at)],
						["Started", when(event.processing_started_at)],
						["Finished", when(event.processing_completed_at)],
						["Duration", event.processing_duration_ms ? `${event.processing_duration_ms} ms` : "—"],
						["Retries", event.retry_count],
						["Last retry", when(event.last_retry_at, "Never")],
						["IP address", event.ip_address || "Unknown"],
						["Provider event ID", event.event_id || "—"],
						["Nube Auth ID", event.id],
					]}
				/>
			</Panel>

			{(failure || event.error_stack) && (
				<Panel title="Error">
					{failure && <p className="mt-2 break-words">{failure}</p>}
					{event.error_stack && <Code>{event.error_stack}</Code>}
				</Panel>
			)}

			{event.content === "shown" ? (
				<>
					<Panel title="Body">
						<Code>{JSON.stringify(event.request_body, null, 2)}</Code>
					</Panel>

					<Panel title="Headers">
						<Code>
							{Object.entries(event.request_headers ?? {})
								.map(([name, value]) => `${name}: ${value}`)
								.join("\n") || "None"}
						</Code>
						<h3 className="mt-4 font-medium">Signature</h3>
						<Code>{event.signature || "None"}</Code>
					</Panel>
				</>
			) : (
				<Panel title="Content">
					<p className="text-muted">
						{event.content === "hidden"
							? "It can name customers, so only owners and admins of the project see it."
							: "Cleared, because it can name customers and the event is more than 90 days old."}
					</p>
				</Panel>
			)}
		</>
	);
}

export default WebhookMonitoringPage;
