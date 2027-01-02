export const formatDate = (date: string | number | Date) =>
	new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export const formatMoney = (cents: number, currency: string) =>
	new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);

export const initialsOf = (name: string) =>
	name
		.split(" ")
		.map((word) => word[0] ?? "")
		.join("")
		.slice(0, 2)
		.toUpperCase();

export const formatDateTime = (date: string | number | Date) =>
	`${formatDate(date)}, ${new Date(date).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;

/** When a license ends. One-time purchases are stored with a date at the end of 2099. */
export const formatValidUntil = (date: string | number | Date | null | undefined) =>
	!date || new Date(date).getUTCFullYear() >= 2099 ? "Lifetime" : formatDate(date);

/** "$12.00 a month", "$120.00 a year", "$249.00 once". */
export const formatPrice = (cents: number, currency: string, interval?: string | null, every: number | null = 1) =>
	`${formatMoney(cents, currency)} ${!interval ? "once" : every && every > 1 ? `every ${every} ${interval}s` : `a ${interval}`}`;
