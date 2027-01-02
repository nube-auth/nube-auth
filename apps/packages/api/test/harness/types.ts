export interface QueuedJob {
	type: string;
	payload: Record<string, unknown>;
	status: "pending" | "running" | "done" | "dead";
	attempts: number;
}
