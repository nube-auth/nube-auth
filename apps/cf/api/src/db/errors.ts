// D1 reports constraint failures only as message text, and Drizzle wraps the D1 error in a
// DrizzleQueryError whose own message is the failed SQL. These helpers look through the wrapper.

function messages(error: unknown): string[] {
	const out: string[] = [];
	let current: unknown = error;
	for (let depth = 0; current instanceof Error && depth < 5; depth++) {
		out.push(current.message);
		current = current.cause;
	}
	return out;
}

/** "UNIQUE constraint failed: <table>.<col>, ..." anywhere in the cause chain. With `table`, only for that table. */
export function isUniqueViolation(error: unknown, table?: string): boolean {
	return messages(error).some(
		(m) => m.includes("UNIQUE constraint failed") && (table === undefined || m.includes(` ${table}.`)),
	);
}

export function isForeignKeyViolation(error: unknown): boolean {
	return messages(error).some((m) => m.includes("FOREIGN KEY constraint failed"));
}
