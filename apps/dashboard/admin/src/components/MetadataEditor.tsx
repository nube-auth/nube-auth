import { Button, Icon, IconType, Input, Text } from "@nube-auth/components";

export type MetadataValue = string | number | boolean | null;
export type Metadata = Record<string, MetadataValue>;
export interface MetadataRow {
	id: number;
	key: string;
	value: string;
}

let nextRowId = 1;
const newRow = (key = "", value = ""): MetadataRow => ({ id: nextRowId++, key, value });

export function rowsFromMetadata(metadata: Metadata | null | undefined): MetadataRow[] {
	return Object.entries(metadata ?? {}).map(([key, value]) => newRow(key, value === null ? "" : String(value)));
}

/** A typed value: whole and decimal numbers become numbers, true/false become booleans, the rest stays text. */
function parseValue(raw: string): MetadataValue {
	const value = raw.trim();
	if (value === "true") return true;
	if (value === "false") return false;
	if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
	return value;
}

/** Turn the rows into metadata, or explain what is wrong with them. Rows with no key are ignored. */
export function metadataFromRows(rows: MetadataRow[]): { metadata: Metadata } | { error: string } {
	const metadata: Metadata = {};
	for (const row of rows) {
		const key = row.key.trim();
		if (!key) continue;
		if (key in metadata) return { error: `The key "${key}" is used twice` };
		metadata[key] = parseValue(row.value);
	}
	return { metadata };
}

export function MetadataEditor({
	rows,
	onChange,
	hint,
}: {
	rows: MetadataRow[];
	onChange: (rows: MetadataRow[]) => void;
	hint?: string;
}) {
	const update = (id: number, field: "key" | "value", text: string) =>
		onChange(rows.map((row) => (row.id === id ? { ...row, [field]: text } : row)));

	return (
		<div className="space-y-2">
			{rows.map((row) => (
				<div key={row.id} className="flex gap-2">
					<Input
						className="flex-1"
						value={row.key}
						onChange={(e) => update(row.id, "key", e.target.value)}
						placeholder="key, e.g. macs"
						aria-label="Metadata key"
					/>
					<Input
						className="flex-1"
						value={row.value}
						onChange={(e) => update(row.id, "value", e.target.value)}
						placeholder="value, e.g. 2"
						aria-label="Metadata value"
					/>
					<Button
						type="button"
						variant="plain"
						size="sm"
						onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
						aria-label="Remove this entry"
					>
						<Icon icon={IconType.Cancel} size={16} className="text-danger" />
					</Button>
				</div>
			))}
			<Button type="button" variant="secondary" size="sm" onClick={() => onChange([...rows, newRow()])}>
				<Icon icon={IconType.Add} size={14} />
				Add entry
			</Button>
			{hint && <Text className="text-muted text-xs">{hint}</Text>}
		</div>
	);
}
