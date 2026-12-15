# Dodo Payments setup and API key permissions

NubeAuth creates a Dodo product for each synced price and stores the Dodo product ID as the external price reference. At purchase time, NubeAuth creates a hosted checkout session for that product and redirects the buyer to Dodo. Dodo sends signed webhook events back to NubeAuth, which updates its billing and access records.

## API key permissions

In Dodo, open **Developer → API Keys → Create New Key** in the mode you intend to use. For a provider that uses all the features below, set **Write** on these five resources. Dodo's Write access includes Read. Set other resources to **None**. [Dodo API key documentation](https://docs.dodopayments.com/api-reference/introduction#authentication)

| Dodo resource | Access | NubeAuth feature | Dodo SDK calls |
| --- | --- | --- | --- |
| Checkout Sessions | Write (`checkout_sessions:write`) | Create a hosted checkout for a one-time purchase or subscription | `checkoutSessions.create` |
| Products | Write (`products:write`) | Sync NubeAuth prices to Dodo products | `products.create` |
| Subscriptions | Write (`subscriptions:write`) | Cancel immediately, schedule cancellation, or undo a scheduled cancellation | `subscriptions.update` |
| Discounts | Write (`discounts:write`, includes `discounts:read`) | Create a discount for a NubeAuth promotion, then look up its ID by code and delete it when the promotion is removed | `discounts.create`, `discounts.list`, `discounts.delete` |
| Refunds | Write (`refunds:write`) | Issue a refund from NubeAuth using the payment ID stored with the purchase | `refunds.create` |

Checkout Sessions is the only resource needed for the checkout API call itself when the Dodo product already exists and is mapped in NubeAuth. Enable the remaining rows for the associated features. The adapter also implements `subscriptions.retrieve` with `subscriptions:read`, which is included in Subscriptions Write. The reviewed NubeAuth routes and jobs have no caller for that method.

The reviewed integration makes no direct requests to the Dodo Payments or Customers API resources. It passes customer information in the Checkout Sessions request and uses its stored transaction ID for refunds. NubeAuth verifies incoming webhooks locally with the endpoint signing secret, so its API key can leave **Webhooks** at **None**.

## Connect the provider

1. Create a separate Dodo key for each environment. Match NubeAuth **Test** with Dodo **Test mode**, and NubeAuth **Production** with Dodo **Live mode**. [Dodo environment and key documentation](https://docs.dodopayments.com/api-reference/introduction#environment-urls)
2. In the NubeAuth project's **Payment Providers** page, add **Dodo Payments**, select the environment, and enter the key in **API Key**. NubeAuth stores this credential server-side for the provider configuration. **Public Key** is optional for hosted checkout.
3. Copy the webhook URL shown by NubeAuth. Register it as an endpoint in the matching Dodo mode, then enter the Dodo endpoint's signing secret in NubeAuth's **Webhook Secret** field. NubeAuth uses the provider-specific URL `/v1/payment/webhooks/dodo/<provider-config-id>`. [Dodo webhook setup](https://docs.dodopayments.com/developer-resources/webhooks)
4. Use an app configured to route payments through that provider. In Test mode, sync a price and complete a hosted checkout. Confirm the signed event reaches NubeAuth and that the purchase or subscription updates. Test promotions, subscription changes, and refunds if the key enables those features.

A Dodo response with `403 INSUFFICIENT_PERMISSION` identifies a missing permission for the attempted operation. Check the resource in the table and edit the key's permissions in Dodo. This matrix was derived from the [Cloudflare adapter](../apps/cf/api/src/billing/adapters/dodo.ts), the [shared service adapter](../apps/packages/billing/src/adapters/dodo.ts), and their call sites. A test-mode smoke test with a newly scoped key is pending.
