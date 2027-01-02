// Stands in for the pino logger of @nube-auth/shared, which cannot run in a Worker (its pretty
// transport needs worker threads). Same call shapes: log.info(msg), log.info(fields, msg),
// log.child(fields). Each entry is one JSON line on the console, which Workers Logs indexes.

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";

type Fields = Record<string, unknown>;
type LogFn = {
	(msg: string): void;
	(fields: Fields | Error | unknown, msg?: string): void;
};

export interface Logger {
	trace: LogFn;
	debug: LogFn;
	info: LogFn;
	warn: LogFn;
	error: LogFn;
	fatal: LogFn;
	child(fields: Fields): Logger;
}

const ORDER: Record<LogLevel, number> = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 };

/** LOG_LEVEL var if set, else "info". Read on each call so tests can change it. */
function threshold(): number {
	const configured = (globalThis.process?.env?.["LOG_LEVEL"] ?? "info") as LogLevel;
	return ORDER[configured] ?? ORDER.info;
}

function toJson(value: unknown): unknown {
	if (value instanceof Error) {
		return { type: value.name, message: value.message, stack: value.stack };
	}
	return value;
}

function emit(level: LogLevel, base: Fields, first: unknown, msg?: string) {
	if (ORDER[level] < threshold()) return;
	let fields: Fields = {};
	let message = msg;
	if (typeof first === "string") message = first;
	else if (first instanceof Error) fields = { err: toJson(first) };
	else if (first && typeof first === "object")
		fields = Object.fromEntries(Object.entries(first).map(([k, v]) => [k, toJson(v)]));
	const line = JSON.stringify({ level, time: new Date().toISOString(), ...base, ...fields, msg: message });
	if (ORDER[level] >= ORDER.error) console.error(line);
	else if (level === "warn") console.warn(line);
	else console.log(line);
}

function build(base: Fields): Logger {
	const at =
		(level: LogLevel): LogFn =>
		(first: unknown, msg?: string) =>
			emit(level, base, first, msg);
	return {
		trace: at("trace"),
		debug: at("debug"),
		info: at("info"),
		warn: at("warn"),
		error: at("error"),
		fatal: at("fatal"),
		child: (fields) => build({ ...base, ...fields }),
	};
}

export function createLogger(name: string): Logger {
	return build({ name });
}
