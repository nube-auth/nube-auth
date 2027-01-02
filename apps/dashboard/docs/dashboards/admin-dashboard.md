---
description: Guide to the Nube Auth Admin Dashboard
---

# Admin Dashboard

Open **[manage.nubeauth.com](https://manage.nubeauth.com)** and sign in with Google. The menu changes with where you are: everything, one project, or one app. Inside a project or an app, its name at the top of the menu opens the others.

## Projects

### Create a Project

1. Open **Projects** and click **New project**
2. Enter a name. The slug is filled in for you, and must not be in use yet
3. Add a description and choose an icon if you like
4. Click **Create project**

### Overview and Statistics

**Overview** shows the number of apps and users, the licenses in use, what was paid, and the project's apps and team. Each currency has its own amount.

**Statistics** shows the new users of each of the last 12 weeks, the licenses in use for each plan, and the users of each app.

### Project Settings

Change the name, slug and description, or delete the project. Only the owner can delete it.

::: warning
Nobody can sign in to the apps of a deleted project. Deleting a project or an app does not cancel subscriptions at Stripe or Dodo, so end those first.
:::

## Apps

An app's **Overview** shows its users, licenses, sessions and payments, the new users of each week, and what needs your attention, such as failed webhooks and overdue subscriptions.

### Create an App

Open **Apps** in a project and click **New app**. Enter a name, the redirect URI, and the providers people sign in with. Tick **This app has plans, free or paid** to start with a free plan that everyone gets. Everything else is in the app's settings.

### App Settings

| Tab | Settings |
|-----|----------|
| **General** | Name, slug, description and icon |
| **Sign-in** | Redirect URIs, CORS origins, allowed hosts and session length |
| **Licensing** | Licensing on or off, and several licenses per person |
| **Delete** | Delete the app |

See [Configuration](/getting-started/configuration#app-settings) for what the sign-in settings do.

### OAuth Config

Switch Google and GitHub on or off for the app. A provider that is off sends people back to your app with `?error=provider_not_enabled`. Sign-in by email is separate. The keys for these providers belong to the whole installation, so there is nothing to enter here.

## Users

**Users** in an app lists everyone who has signed in to it, with all their licenses. Search by name or email, or filter by status and plan.

Click a person to open their panel:

- **Change plan**, **Suspend** or **Make active again**, for each license
- **Give a license**
- **Remove from app** - ends their sessions in the app, removes their licenses and cancels running subscriptions. Their Nube Auth account stays

## Licenses & Plans

See [Plans & Tiers](/licensing/plans) for creating plans and prices.

The **Licenses** tab lists the app's licenses, which you can search, and filter by status and source. From there you can see a license's history or revoke it. Revoking also cancels its subscription. If the app has a plan with the slug `free`, the user moves to that plan.

**All licenses** in the main menu lists the licenses of all your apps.

### Give a License

1. Click **Give a license**, here or in a user's panel
2. Choose the person and the plan
3. Enter a number of days, or leave it empty for a license without an end

If people have one license each in your app, it replaces the one they have.

## Subscriptions

**Subscriptions** in an app lists them with their plan, price, status and next date.

- **End now** ends a subscription and its paid plan at once, also at the payment provider. Nothing is refunded
- **Keep it running** undoes a cancellation that has not taken effect yet

## Promotions

**Promotions** in an app is for discounts:

1. Click **Add a promotion**. Choose a percentage or a fixed amount, when it starts and ends, how often it can be used, which plans it is for, and whether only new customers may use it
2. Open **Codes** in the menu of the promotion and add a code, such as `SUMMER20`

Promotions are copied to your active payment providers. Pass the code as `promoCode` when you [create a checkout](/licensing/plans#sell-a-plan).

## API Keys

| Key | Use it for |
|-----|------------|
| **App ID** | Naming your app in every request. It is public |
| **Client Secret** | [Requests from your backend](/api/rest#your-backend) about your app's plans, users and licenses |
| **Service Token** | Adding users, and starting a checkout for someone who is not signed in |

```bash
curl https://api.nubeauth.com/v1/app/APP0.../plans \
  -H "Authorization: Bearer YOUR_CLIENT_SECRET"
```

Owners and admins can click **Show** to see the secret or the token, with a [two-factor code](#two-factor-codes). **Make a new one** replaces it, and the old one stops working at once.

::: warning
Never put the client secret or the service token in browser code or version control.
:::

## Webhooks to Your App

**Webhooks** in an app sends events to your server.

1. Click **Add an endpoint**, and enter an `https://` address and the events you want
2. Copy the signing secret. It is shown only once
3. Use **Send a test** in the endpoint's menu to send a sample event

Your endpoint has 10 seconds to answer with a 2xx status. Otherwise the event is sent again, up to five times in all. The deliveries show each attempt, and you can send an event again from there. An app can have up to 25 endpoints. Deleting one also deletes its deliveries.

These are the events:

| Group | Events |
|-------|--------|
| User | `user.registered`, `oauth.connected`, `session.created` - for sign-ins with Google and GitHub |
| License | `license.created`, `license.renewed`, `license.upgraded`, `license.downgraded`, `license.canceled`, `license.reactivated`, `license.expired`, `license.refunded` |
| Subscription | `subscription.created`, `subscription.renewed`, `subscription.canceled`, `subscription.resumed`, `subscription.payment_failed`, `subscription.refunded` |
| Plan | `plan.created`, `plan.updated`, `plan.deleted` |

See [how to check the signature](/licensing/overview#webhooks).

## Payment Providers

Payments are set up per project, by its owner, in **Payment providers**. Click **Add a provider**, choose **Test** or **Live**, and enter its keys. They are encrypted, and the dashboard does not show them again. To change one key later, enter them all again.

The provider marked **Takes payments** is the one your apps use. Change it with **Use for payments** in the menu of another provider, or in **Payment config** in an app. Both change it for the whole project.

### Stripe

1. Get your keys from the [Stripe Dashboard](https://dashboard.stripe.com)
2. Add them to Nube Auth:
   - **Publishable key**
   - **Secret key**
   - **Webhook signing secret**, from step 3
3. In Stripe, add the webhook address shown in the form. It ends in the ID of this provider:
   `https://api.nubeauth.com/v1/payment/webhooks/stripe/CFG0...`. Stripe then gives you the signing secret
4. Send it these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded` and `checkout.session.async_payment_failed`, for bank payments
   - `invoice.payment_succeeded` and `invoice.payment_failed`
   - `customer.subscription.deleted`
   - `charge.refunded`

### Dodo Payments

1. Copy the webhook address shown in the form, and add it as an endpoint in your Dodo dashboard
2. Enter the API key, and the signing secret that Dodo gave you

## Team

**Team** in a project lists the members and their [roles](/dashboards/overview#roles).

Owners and admins can click **Invite someone** and choose **Admin** or **Member**. They get an email, and have 7 days to sign in with that address and join. Someone who is signed in already finds the invitation on **Home**. An address can have one open invitation for a project, and you can send 50 a day.

Only the owner can change a role. The owner cannot be removed.

## Billing

**Billing** in the main menu covers all your projects. It shows what was paid and refunded, the running subscriptions, and every purchase and transaction, for the dates you choose. Search by customer.

Each currency has its own total. Payments through a provider in **Test** mode are marked as such and are not counted.

### Refunds

1. Find the purchase in **Billing**, and choose **Refund** in its menu
2. Enter the amount and the reason

A full refund ends the license once the payment provider confirms it. A partial refund leaves the license as it is. **Refunds** lists the refunds you made.

### Export

**Export** downloads your transactions as CSV or JSON. Filter by type, status, provider and date.

## Provider Events

**Provider events** in the main menu shows the events that Stripe and Dodo sent to Nube Auth. Filter by provider, status and date, and open an event to see its details. Its content is deleted after 90 days, and after that it cannot be tried again.

A failed event is tried again by itself a few times. You can also:

1. Click **Retry** on the failed event, or
2. Send the event again from Stripe or Dodo

An event with the status **Signature failed** was refused because the signing secret saved here is not the
one the provider uses. Correct the secret, then send the event again from the provider.

## Playground

**Playground** tries out a payment against your own project, app, user and plan with test keys. It is in the menu only where the installation has `ENABLE_PAYMENT_PLAYGROUND=true`.

## Next Steps

- [Integration Guide](/integration/quickstart)
- [Plans & Tiers](/licensing/plans)
- [REST API](/api/rest)

## Two-Factor Codes

The dashboard asks for a code from an authenticator app before it shows a secret, makes a refund, or changes a payment provider or redirect URI. You do not need a code to sign in.

1. Open **Profile** in your account menu, and click **Turn on**
2. Scan the QR code with an app such as Google Authenticator, 1Password or Apple Passwords, or type in the key below it
3. Enter the code the app shows
4. Save the recovery codes. Each one works once in place of a code, and you cannot see them again

To move to a new phone, turn the codes off and on again. That needs a code too. If you have lost both the phone and the recovery codes, whoever runs Nube Auth [can remove them](/self-hosting/environment#lost-two-factor-codes).
