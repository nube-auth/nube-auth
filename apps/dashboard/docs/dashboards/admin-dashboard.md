---
title: Admin Dashboard
description: Guide to the Nube Auth Admin Dashboard
---

Open **[manage.nubeauth.com](https://manage.nubeauth.com)** and sign in with Google. The sidebar changes with where you are: all projects, one project, or one app.

## Projects

### Create a Project

1. Open **Projects** and click **New Project**
2. Enter a name. The slug is filled in for you, and must not be in use yet
3. Choose an icon and add a description if you like
4. Click **Create Project**

### Overview and Statistics

Both show the number of apps and users, the active licenses and the total revenue. The overview also lists the project's apps and team.

### Settings

Change the name, slug and description, or delete the project. Only the owner can delete it.

::: warning
Nobody can sign in to the apps of a deleted project. Deleting a project or an app does not cancel subscriptions at Stripe or Dodo, so end those first.
:::

## Apps

### Create an App

Open **Apps** in a project and click **New App**. There are four steps:

1. **Basics** - name, slug, icon and description
2. **Sign-in** - Google, GitHub, redirect URIs and allowed hosts
3. **Session length** - in days
4. **Licensing** - whether the app uses licenses, and the plan new users get

### App Settings

| Tab | Settings |
|-----|----------|
| **General** | Name, slug, description and icon |
| **Authentication** | Session length, redirect URIs, allowed hosts and CORS origins |
| **Licensing** | Licensing on or off, and several licenses per user |
| **Danger Zone** | Delete the app |

See [Configuration](/getting-started/configuration#app-settings) for what the authentication settings do.

### OAuth Config

Choose whether the app uses Google, GitHub or both. The keys for these providers belong to the whole installation, so there is nothing to enter here.

## Users

**App → Users** lists everyone who has signed in to the app, with their plan, license status, the day they joined and when the license ends. Search by name or email, or filter by status.

The menu on each user has:

- **Suspend** or **Activate** - stops or restores the license
- **Edit license** - changes the plan or status
- **Remove from app** - ends their sessions in the app, removes their licenses and cancels a running subscription. Their Nube Auth account stays

## Licenses & Plans

See [Plans & Tiers](/licensing/plans) for creating plans and prices.

The **Licenses** tab lists the app's licenses, which you can filter by status and source. From there you can see a license's history or revoke it. Revoking also cancels its subscription. If the app has a plan with the slug `free`, the user moves to that plan.

### Grant a License

1. Click **Grant License**
2. Enter the user's ID, which starts with `USR0`
3. Choose a plan, and add a note if you like

The license has no end date. If users have one license each in your app, it replaces the one they have.

## Subscriptions

**App → Subscriptions** lists subscriptions with their plan, price, status and current period.

- **End now** cancels a subscription at once, also at the payment provider
- **Resume** undoes a cancellation that has not taken effect yet

## Promotions

**App → Promotions** is for discounts:

1. Click **Create Promotion**. Choose a percentage or a fixed amount, when it starts and ends, how often it can be used, which plans it is for, and whether only new customers may use it
2. Open **Codes** on the promotion and add a code, such as `SUMMER20`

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

Owners and admins can click **Reveal** to see the secret and the token. Create the first service token with **Regenerate Token**. Regenerating either one makes the old one stop working at once.

::: warning
Never put the client secret or the service token in browser code or version control.
:::

## Webhooks to Your App

**App → Webhooks** sends events to your server.

1. Click **Add Endpoint**, and enter an `https://` address and the events you want
2. Copy the signing secret. It is shown only once
3. Use **Send Test** to send a sample event

Your endpoint has 10 seconds to answer with a 2xx status. Otherwise the event is sent again, up to five times in all. The delivery logs show each attempt, and you can send an event again from there. An app can have up to 25 endpoints.

These events are sent today:

| Group | Events |
|-------|--------|
| User | `user.registered`, `oauth.connected`, `session.created` - for sign-ins with Google and GitHub |
| License | `license.created`, `license.renewed`, `license.upgraded`, `license.downgraded`, `license.canceled`, `license.reactivated`, `license.expired`, `license.refunded` |
| Subscription | `subscription.created`, `subscription.renewed`, `subscription.canceled`, `subscription.resumed`, `subscription.payment_failed`, `subscription.refunded` |
| Plan | `plan.created`, `plan.updated`, `plan.deleted` |

The list in the dashboard has more names, which are not sent yet. See [how to check the signature](/licensing/overview#webhooks).

## Payment Providers

Payments are set up per project, by its owner, in **Project → Payment Providers**. Add a provider, choose **Test** or **Production**, and enter its keys. They are encrypted, and the dashboard does not show them again.

The **default** provider takes the payments. You can change it here, or in **App → Payment Config**. Both change it for the whole project.

### Stripe

1. Get your keys from the [Stripe Dashboard](https://dashboard.stripe.com)
2. Add them to Nube Auth:
   - **Publishable Key**
   - **Secret Key**
   - **Webhook Secret**
3. In Stripe, add the webhook endpoint shown on the provider's page in the dashboard. It ends in this
   configuration's ID: `https://api.nubeauth.com/v1/payment/webhooks/stripe/CFG0...`
4. Send it these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded` and `checkout.session.async_payment_failed`, for bank payments
   - `invoice.payment_succeeded` and `invoice.payment_failed`
   - `customer.subscription.deleted`
   - `charge.refunded`

### Dodo Payments

1. Copy the webhook URL shown in the form, and add it as an endpoint in your Dodo dashboard
2. Enter the API key, and the webhook secret that Dodo gave you

## Team

**Project → Team** lists the members and their [roles](/dashboards/overview#roles).

Owners and admins can click **Invite Member** and choose **Admin** or **Member**. Someone who already has a Nube Auth account is added at once. Anyone else gets an email, and joins when they sign in with that address within 7 days.

Only the owner can change a role. The owner cannot be removed.

## Billing

**Billing** in the main menu covers all your projects. It shows revenue, refunds, active subscriptions and the latest purchases and transactions, for the dates you choose.

### Export

**Export** downloads transactions as CSV or JSON. Filter by type, status, provider and date. One file holds the latest 100 that match, so use the dates to split a longer list.

### Refunds

1. Open **Refunds** and click **Create Refund**
2. Choose the purchase, the amount and the reason

A full refund ends the license once the payment provider confirms it. A partial refund leaves the license as it is.

## Payment Webhooks

**Webhooks** in the main menu shows the events that Stripe and Dodo sent to Nube Auth. Filter by provider, status and date, and open an event to see its details.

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
