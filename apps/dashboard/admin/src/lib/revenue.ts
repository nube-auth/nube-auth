import { formatMoney } from "@nube-auth/components";

/** One amount per currency, dollars first. Currencies are never added together. */
export function revenueAmounts(byCurrency: Record<string, number> = {}): string[] {
	const amounts = Object.entries(byCurrency)
		.filter(([, amount]) => amount !== 0)
		.sort(([a], [b]) => Number(b === "usd") - Number(a === "usd") || a.localeCompare(b))
		.map(([currency, amount]) => formatMoney(amount * 100, currency));
	return amounts.length ? amounts : [formatMoney(0, "usd")];
}

/** Says what was paid in test mode, or nothing if that is zero. */
export function testNote(byCurrency: Record<string, number> = {}): string {
	const paid = Object.values(byCurrency).some((amount) => amount !== 0);
	return paid ? `${revenueAmounts(byCurrency).join(" and ")} more in test mode.` : "";
}
