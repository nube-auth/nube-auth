import { describe, expect, it } from "vite-plus/test";
import * as emails from "../src/emails.ts";

const to = { name: "Ada", appName: "Acme", planName: "Pro" };
const date = new Date("2027-03-04T12:00:00Z");

/** The subjects of the templates in the Email API (emailflare). A new email needs its template here. */
const SUBJECTS: Record<string, string> = {
	"email-verify": "Verify your email address for {{appName}}",
	welcome: "Welcome to {{appName}}, {{name}}!",
	"team-invite": "{{inviterName}} invited you to join {{teamName}}",
	"oauth-linked": "Security alert: new sign-in provider linked",
	"subscription-started": "Welcome to {{planName}} — your subscription is active",
	"order-confirm": "Order #{{orderId}} confirmed",
	"payment-failed": "Payment failed for your {{appName}} subscription",
	"subscription-cancelled": "Your {{appName}} subscription has been cancelled",
	"subscription-resumed": "Your {{appName}} subscription is active again",
	"refund-approved": "Your refund from {{appName}} has been processed",
};

const subscription = { amount: 900, currency: "usd", interval: "month", next: date, trialEnd: null };
const all: emails.Email[] = [
	emails.signInCode(to, "123456", "https://api.test/magic", "10 minutes"),
	emails.accountWelcome("Ada"),
	emails.appWelcome("Ada", "Acme"),
	emails.teamInvite({ inviterName: "Bob", teamName: "Rocket", role: "admin", id: "INV0abc" }),
	emails.providerLinked("Ada", "GitHub"),
	emails.subscriptionStarted(to, subscription),
	emails.subscriptionStarted(to, { ...subscription, trialEnd: date }),
	emails.purchaseConfirmed(to, { id: "PUR0abc", amount: 900, currency: "usd" }),
	emails.paymentFailed(to, { amount: 900, currency: "usd", accessUntil: date }),
	emails.subscriptionCancelled(to, date),
	emails.subscriptionCancelled(to, null),
	emails.subscriptionResumed(to, date),
	emails.refundApproved(to, { amount: 900, currency: "usd" }),
];

describe("the emails", () => {
	it.each(all.map((email) => [email.variables.title, email] as const))("%s", (_title, email) => {
		const subject = SUBJECTS[email.templateSlug];
		expect(subject, `template ${email.templateSlug}`).toBeDefined();
		for (const [, name] of subject!.matchAll(/{{(\w+)}}/g)) expect(email.variables[name!]).toBeTruthy();
		// Without a message the Email API sends "this is a preview of the template".
		expect(email.variables.message).toBeTruthy();
		expect(Object.values(email.variables).join(" ")).not.toMatch(/undefined|null|NaN|Invalid Date/);
		expect(Boolean(email.variables["actionUrl"])).toBe(Boolean(email.variables["actionLabel"]));
	});

	it("names the app as the sender only when it is sent for one", () => {
		const own = all.filter((email) => !email.sentFor).map((email) => email.templateSlug);
		expect(own).toEqual(["welcome", "team-invite", "oauth-linked"]);
		for (const email of all) if (email.sentFor) expect(email.sentFor).toBe("Acme");
	});

	it("uses every template it lists", () => {
		expect([...new Set(all.map((email) => email.templateSlug))].sort()).toEqual(Object.keys(SUBJECTS).sort());
	});

	it("writes amounts in the currency's own unit", () => {
		expect(emails.money(900, "usd")).toBe("$9.00");
		expect(emails.money(900, "JPY")).toBe("¥900");
	});
});
