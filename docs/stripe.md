# Stripe

See a customer's subscriptions and payments next to the conversation, send a
payment link from a reply, and know when it is paid. Optional, and off until an
admin installs it.

## Set it up

1. In Stripe: **Developers → API keys → Create restricted key**.

   | To                               | Give the key                                            |
   | -------------------------------- | ------------------------------------------------------- |
   | See customers in the sidebar     | Read access to Customers, Subscriptions and Charges     |
   | Create payment links             | Also write access to Products, Prices and Payment Links |
   | Know when a payment link is paid | Also write access to Webhook Endpoints                  |

2. In Comms: **Settings → Admin → Apps → Stripe**. Paste the key (`rk_live_…`),
   pick a currency, and click **Install**.

**Say in the conversation when a payment link is paid** is off by default. It
needs a public https address (**Settings → Admin → Config → Public address**).
Comms registers the webhook itself, and the app's card says whether it is
working.

## Use it

In a reply, open **Apps → Create payment link**, and enter an amount and what
it is for. The link lands in your reply for you to check and send. It can be
paid once, unless you tick **Can be paid more than once**.

When the customer pays, a line appears in the conversation and the person it is
assigned to is notified. Bank debits take days to clear, so they show as
pending first. Only links made in Comms are reported, not your other sales.

Try it with a test key (`rk_test_…`) and card `4242 4242 4242 4242` first.
