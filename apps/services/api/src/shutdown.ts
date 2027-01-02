const GRACE_MS = 25_000;

/** Finishes what is under way when the container is told to stop, but not for ever. */
export function onShutdown(close: () => Promise<void>): void {
	let stopping = false;
	const stop = async (signal: string) => {
		if (stopping) return;
		stopping = true;
		console.log(JSON.stringify({ msg: "stopping", signal }));
		setTimeout(() => process.exit(1), GRACE_MS).unref();
		try {
			await close();
			process.exit(0);
		} catch (error) {
			console.error(JSON.stringify({ msg: "stop failed", error: String(error) }));
			process.exit(1);
		}
	};
	process.on("SIGTERM", () => void stop("SIGTERM"));
	process.on("SIGINT", () => void stop("SIGINT"));
}
