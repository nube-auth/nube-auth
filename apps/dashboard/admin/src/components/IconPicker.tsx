import { Popover } from "@base-ui/react/popover";
import { Button, Icon, IconType, Input, Label } from "@nube-auth/components";
import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useRef, useState } from "react";
import { ENTITY_ICON_PATH, iconLabel } from "../lib/entity-icons";
import { EntityIcon } from "./EntityIcon";

const PAGE_SIZE = 24;

async function loadCatalog(signal: AbortSignal) {
	const response = await fetch(`${ENTITY_ICON_PATH}/index.json`, { signal });
	if (!response.ok) throw new Error("Unable to load the icon catalog");
	return (await response.json()) as string[];
}

interface IconPickerProps {
	selectedIconId: string;
	/** Shown when the saved icon is not in the set. */
	fallbackId?: string;
	onSelect: (iconId: string) => void;
	label?: string;
}

export function IconPicker({ selectedIconId, fallbackId, onSelect, label = "Icon" }: IconPickerProps) {
	const triggerId = useId();
	const searchInput = useRef<HTMLInputElement>(null);
	const [open, setOpen] = useState(false);
	const [search, setSearch] = useState("");
	const [page, setPage] = useState(0);
	const catalog = useQuery({
		queryKey: ["entity-icon-catalog", ENTITY_ICON_PATH],
		queryFn: ({ signal }) => loadCatalog(signal),
		enabled: open,
		staleTime: Infinity,
		retry: false,
	});

	const query = search
		.toLowerCase()
		.trim()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
	const matches = useMemo(() => {
		if (!open || !catalog.data) return [];
		if (!query) return catalog.data;

		const terms = query.split("-");
		const exact: string[] = [];
		const prefixes: string[] = [];
		const other: string[] = [];

		for (const id of catalog.data) {
			if (id === query) exact.push(id);
			else if (id.startsWith(query)) prefixes.push(id);
			else if (terms.every((term) => id.includes(term))) other.push(id);
		}
		return [...exact, ...prefixes, ...other];
	}, [catalog.data, open, query]);

	function changeOpen(next: boolean) {
		setOpen(next);
		if (!next) {
			setSearch("");
			setPage(0);
		}
	}

	const visibleIcons = matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

	return (
		<div className="space-y-1.5">
			<Label htmlFor={triggerId}>{label}</Label>
			<Popover.Root open={open} onOpenChange={changeOpen}>
				<Popover.Trigger
					id={triggerId}
					className="flex w-full items-center gap-3 rounded-md border border-card-border bg-card-bg px-3.5 py-2 text-[13px] text-text-primary transition-colors hover:border-card-hover-border focus-visible:outline-2 focus-visible:outline-primary"
				>
					<span className="flex size-9 items-center justify-center rounded-md bg-(--surface-secondary)">
						<EntityIcon id={selectedIconId} fallbackId={fallbackId} size={20} className="text-primary" />
					</span>
					<span className="flex-1 text-left">{iconLabel(selectedIconId)}</span>
					<span
						className={`text-muted transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
					>
						<Icon icon={IconType.ArrowDown} size={16} />
					</span>
				</Popover.Trigger>
				<Popover.Portal>
					<Popover.Positioner sideOffset={8} collisionPadding={12} className="z-50">
						<Popover.Popup
							initialFocus={searchInput}
							className="flex max-h-[var(--available-height)] w-[min(26rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-lg border border-card-border bg-card-bg text-text-primary shadow-xl outline-none"
						>
							<Popover.Title className="sr-only">Choose an icon</Popover.Title>
							<div className="border-b border-card-border p-3">
								<div className="relative">
									<Icon
										icon={IconType.Search}
										size={16}
										className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
									/>
									<Input
										ref={searchInput}
										aria-label="Search icons"
										placeholder="Search icons"
										value={search}
										onChange={(event) => {
											setSearch(event.target.value);
											setPage(0);
										}}
										className="w-full pl-9"
									/>
								</div>
							</div>
							<div key={page} className="min-h-0 overflow-y-auto p-3">
								{catalog.isPending ? (
									<p role="status" className="px-2 py-6 text-center text-[13px] text-muted">
										Loading icons…
									</p>
								) : catalog.isError ? (
									<div className="flex flex-col items-center gap-2 py-6">
										<p role="status" className="text-[13px] text-muted">
											Couldn’t load icons.
										</p>
										<Button
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => catalog.refetch()}
										>
											Retry
										</Button>
									</div>
								) : visibleIcons.length ? (
									<div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
										{visibleIcons.map((id) => {
											const label = iconLabel(id);
											const selected = id === selectedIconId;
											return (
												<button
													key={id}
													type="button"
													title={label}
													aria-pressed={selected}
													onClick={() => {
														onSelect(id);
														changeOpen(false);
													}}
													className={`flex min-w-0 flex-col items-center gap-1.5 rounded-md border p-1.5 text-center focus-visible:outline-2 focus-visible:outline-primary ${selected ? "border-primary bg-(--surface-secondary) text-primary" : "border-transparent text-muted hover:bg-(--surface-hover) hover:text-text-primary"}`}
												>
													<EntityIcon id={id} size={22} />
													<span className="line-clamp-2 text-[11px] leading-tight [overflow-wrap:anywhere]">
														{label}
													</span>
												</button>
											);
										})}
									</div>
								) : (
									<p role="status" className="px-2 py-6 text-center text-[13px] text-muted">
										No icons match your search.
									</p>
								)}
							</div>
							{matches.length > 0 && (
								<div className="flex flex-wrap items-center justify-between gap-2 border-t border-card-border px-3 py-2">
									<p role="status" className="text-[11px] text-muted">
										{page * PAGE_SIZE + 1}–{page * PAGE_SIZE + visibleIcons.length} of{" "}
										{matches.length.toLocaleString()}
									</p>
									<div className="flex gap-1">
										<Button
											type="button"
											variant="plain"
											size="sm"
											disabled={page === 0}
											onClick={() => setPage(page - 1)}
										>
											Previous
										</Button>
										<Button
											type="button"
											variant="plain"
											size="sm"
											disabled={(page + 1) * PAGE_SIZE >= matches.length}
											onClick={() => setPage(page + 1)}
										>
											Next
										</Button>
									</div>
								</div>
							)}
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
		</div>
	);
}
