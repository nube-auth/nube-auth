// Every email Nube Auth sends. `templateSlug` names a template in the Email API. The wording travels
// with it: `title`, `message` and `actionLabel` are the text, `actionUrl` is the button, and the other
// variables are listed below it or used in the template's subject.

import { serializeError } from "@nube-auth/shared";
import { env } from "./config/env.ts";
import { appQueries, type DbClient, planQueries, userQueries } from "./db/index.ts";
import { enqueueEmail } from "./platform/background.ts";
import { createLogger } from "./platform/logger.ts";

const log = createLogger("emails");

export interface Email {
	templateSlug: string;
	/** Set on emails sent for an app. The others are about the Nube Auth account itself. */
	sentFor?: string;
	variables: { name: string; appName: string; title: string; message: string } & Record<string, string>;
}

const day = (date: Date) => date.toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });

/** Amounts are kept in the currency's smallest unit: 900 is $9.00, and ¥900. */
export function money(amount: number, currency: string): string {
	const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
	return format.format(amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

// --- Sign-in and teams

export const signInCode = (
	to: { name: string; appName: string },
	code: string,
	url: string,
	expiresIn: string,
): Email => ({
	templateSlug: "email-verify",
	sentFor: to.appName,
	variables: {
		...to,
		title: `Sign in to ${to.appName}`,
		message: `Enter this code to sign in, or use the button. Both work once and last ${expiresIn}. If you did not ask for this, you can ignore this email.`,
		code,
		// verifyUrl is what other Email APIs already read.
		verifyUrl: url,
		actionUrl: url,
		actionLabel: "Sign in",
		expiresIn,
	},
});

export const accountWelcome = (name: string): Email => ({
	templateSlug: "welcome",
	variables: {
		name,
		appName: "Nube Auth",
		title: "Your Nube Auth account is ready",
		message: "You can see your profile, and the devices you are signed in on, in your account.",
		actionUrl: env.USER_DASHBOARD_URL,
		actionLabel: "Open your account",
	},
});

export const appWelcome = (name: string, appName: string): Email => ({
	templateSlug: "welcome",
	sentFor: appName,
	variables: {
		name,
		appName,
		title: `Welcome to ${appName}`,
		message: `You are all set with ${appName}. Next time, sign in the same way.`,
	},
});

export const teamInvite = (invite: { inviterName: string; teamName: string; role: string; id: string }): Email => ({
	templateSlug: "team-invite",
	variables: {
		name: "there",
		appName: "Nube Auth",
		title: `Join ${invite.teamName}`,
		message: `${invite.inviterName} invited you to join the project ${invite.teamName} on Nube Auth. Sign in with this email address to accept. If you don't know them, you can ignore this email.`,
		inviterName: invite.inviterName,
		teamName: invite.teamName,
		role: invite.role,
		expiresIn: "7 days",
		actionUrl: `${env.ADMIN_DASHBOARD_URL}/login?invite=${invite.id}`,
		actionLabel: "Accept the invitation",
	},
});

export const providerLinked = (name: string, providerName: string): Email => ({
	templateSlug: "oauth-linked",
	variables: {
		name,
		appName: "Nube Auth",
		title: `${providerName} can now sign in to your account`,
		message: `Someone signed in with a ${providerName} account that has your email address, so it now opens your Nube Auth account too. If this was not you, end your sessions and secure your ${providerName} account.`,
		providerName,
		linkedDate: day(new Date()),
		actionUrl: `${env.USER_DASHBOARD_URL}/sessions`,
		actionLabel: "Check your sessions",
	},
});

export const twoFactorChanged = (name: string, on: boolean): Email => ({
	templateSlug: "notification",
	variables: {
		name,
		appName: "Nube Auth",
		title: `Two-factor codes are ${on ? "on" : "off"} for your account`,
		message: on
			? "The admin dashboard now asks for a code from your authenticator app before it shows secrets, makes refunds or changes payment accounts. If this was not you, end your sessions at once."
			: "The admin dashboard no longer has an authenticator app for your account. If this was not you, end your sessions at once.",
		actionUrl: `${env.USER_DASHBOARD_URL}/sessions`,
		actionLabel: "Check your sessions",
	},
});

// --- Payments. These go to the customers of an app, in the app's name.

export interface Customer {
	name: string;
	appName: string;
	planName: string;
}

export const subscriptionStarted = (
	to: Customer,
	sub: { amount: number; currency: string; interval: string; next: Date | null; trialEnd: Date | null },
): Email => {
	const price = money(sub.amount, sub.currency);
	return {
		templateSlug: "subscription-started",
		sentFor: to.appName,
		variables: {
			...to,
			title: sub.trialEnd
				? `Your free trial of ${to.planName} has started`
				: `Your ${to.planName} plan is active`,
			message: sub.trialEnd
				? `Your trial runs until ${day(sub.trialEnd)}. After that it costs ${price} per ${sub.interval}, unless you cancel before.`
				: `Thank you for subscribing to ${to.appName}. Your plan renews by itself until you cancel it.`,
			amount: price,
			billingInterval: sub.interval,
			...(sub.next ? { nextBillingDate: day(sub.next) } : {}),
		},
	};
};

export const purchaseConfirmed = (to: Customer, order: { id: string; amount: number; currency: string }): Email => ({
	templateSlug: "order-confirm",
	sentFor: to.appName,
	variables: {
		...to,
		title: `Your ${to.planName} plan is active`,
		message: `Thank you for your purchase from ${to.appName}. This is a single payment, and nothing renews.`,
		orderId: order.id,
		orderDate: day(new Date()),
		total: money(order.amount, order.currency),
		itemsSummary: to.planName,
	},
});

export const paymentFailed = (
	to: Customer,
	payment: { amount: number; currency: string; accessUntil: Date },
): Email => ({
	templateSlug: "payment-failed",
	sentFor: to.appName,
	variables: {
		...to,
		title: "Your payment did not go through",
		message: `We could not take the payment for your ${to.planName} plan. It will be tried again. Please check that your card is valid and has enough money. Without a payment, your plan ends on ${day(payment.accessUntil)}.`,
		amount: money(payment.amount, payment.currency),
		gracePeriodEnd: day(payment.accessUntil),
	},
});

/** `accessUntil` is null when access has already ended. */
export const subscriptionCancelled = (to: Customer, accessUntil: Date | null): Email => ({
	templateSlug: "subscription-cancelled",
	sentFor: to.appName,
	variables: {
		...to,
		title: "Your subscription is canceled",
		message: accessUntil
			? `You will not be charged again. Your ${to.planName} plan works until ${day(accessUntil)}.`
			: `You will not be charged again. Your ${to.planName} plan has ended.`,
		endDate: day(accessUntil ?? new Date()),
	},
});

export const subscriptionResumed = (to: Customer, renews: Date | null): Email => ({
	templateSlug: "subscription-resumed",
	sentFor: to.appName,
	variables: {
		...to,
		title: "Your subscription goes on",
		message: `Your ${to.planName} plan is no longer canceled, and renews as before.`,
		...(renews ? { renewalDate: day(renews) } : {}),
	},
});

export const refundApproved = (to: Customer, refund: { amount: number; currency: string }): Email => ({
	templateSlug: "refund-approved",
	sentFor: to.appName,
	variables: {
		...to,
		title: "Your payment was refunded",
		message: `We refunded your payment for ${to.planName}, and the plan has ended. Your bank may need a few days to show the money.`,
		refundAmount: money(refund.amount, refund.currency),
		processedDate: day(new Date()),
	},
});

/**
 * Tells an app's customer about their plan. Never throws: the payment it is about has already been
 * handled, and must not be handled again because of an email. With a `key` it is sent once.
 */
export async function emailCustomer(
	db: DbClient,
	about: { userId: number; appId: number; planId: number | null | undefined; key?: string },
	write: (to: Customer) => Email,
): Promise<void> {
	try {
		const [user, app, plan] = await Promise.all([
			userQueries.findByInternalId_(db, about.userId),
			appQueries.findByInternalId_(db, about.appId),
			about.planId ? planQueries.findByInternalId_(db, about.planId) : undefined,
		]);
		if (!user?.primary_email || !app || !plan) return;
		const name = user.name || user.primary_email.split("@")[0] || "there";
		await enqueueEmail({
			to: user.primary_email,
			...write({ name, appName: app.name, planName: plan.name }),
			...(about.key ? { idempotencyKey: about.key } : {}),
		});
	} catch (error) {
		log.error({ err: serializeError(error as Error), appId: about.appId }, "Failed to queue a customer email");
	}
}
