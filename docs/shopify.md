# Shopify

See a customer's orders next to the conversation, follow an order as it ships,
and send a ready-to-pay cart or a discount code from a reply. Optional, and off
until an admin installs it.

## Set it up

Shopify stopped issuing permanent access tokens for new custom apps in January
2026, so you connect with an app of your own from its Dev Dashboard:

1. Go to [dev.shopify.com](https://dev.shopify.com), signed in to the same
   organization as your store, and create an app.
2. Give it these scopes and release the version:

   | To                       | Scopes                                |
   | ------------------------ | ------------------------------------- |
   | See customers and orders | `read_customers`, `read_orders`       |
   | Create carts             | `read_products`, `write_draft_orders` |
   | Create discount codes    | `write_discounts`                     |

3. Install the app on your store.
4. Copy the **Client ID** and **Client secret** from the app's settings.
5. In Comms: **Settings → Admin → Apps → Shopify**. Enter your store domain
   (`acme.myshopify.com`), the ID and the secret, and click **Install**.

**Already have a custom app from before 2026?** Its Admin API access token
(`shpat_…`) keeps working. For order updates, also put its API secret key in
**Client secret**.

**Show new, shipped, cancelled and refunded orders in the conversation** is off
by default. It needs a public https address (**Settings → Admin → Config →
Public address**). Comms registers the webhooks itself, and the app's card says
whether they are working.

## Use it

In a reply, open **Apps**:

- **Create cart** makes a draft order and adds its checkout link to your reply.
  Search by product name or SKU. With a custom price, the item doesn't have to
  be in your store.
- **Create discount code** makes a code that works once, for a percentage
  (`10%`) or an amount (`15`).

Order updates go to the conversation the cart was sent from. Other orders are
matched by the customer's email or phone number, and ignored if nobody matches.
