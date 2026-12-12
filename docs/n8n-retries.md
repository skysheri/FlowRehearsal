# One n8n order, two charges, one receipt

An order for $84 arrives. The payment provider accepts the charge, but its response gets lost. The HTTP Request node tries again. The second request succeeds, and the customer gets one receipt.

The workflow can look healthy even when the customer sees two charges. [Play the example in FlowRehearsal](https://flowrehearsal.resourcefulbluebell33.chatgpt.site/) to follow the two attempts. You can try it without an n8n account, credentials or a live payment.

## Which step ran twice?

In the sample, **Charge card** has **Retry On Fail** enabled and allows two total attempts. Choose **Lost response**, press **Play simulation**, then open **Log**. Only the payment request repeats. The steps that save the order and send the receipt each run once.

Turn on **Use idempotency key** and play again. The [second workflow](../examples/order-keyed.json) sets the `Idempotency-Key` header to `={{ $json.body.orderId }}`. Both attempts carry the [same order ID](../examples/event.json), `DEMO-1042`. The model assumes the provider recognizes this key and returns the original payment result.

In a real integration, check the provider's rules for key lifetime, scope and request matching. Use one stable key per intended payment. An order with several valid payments needs a way to distinguish them.

## What if the webhook arrives twice?

Keep the key enabled and choose **Duplicate event**. Now the trigger receives the same order twice. The payment service recognizes the repeated request, but the database, mail and messaging steps each receive two calls.

| Simulated scenario | Charges | Total | Order inserts | Receipts | Team messages |
| --- | ---: | ---: | ---: | ---: | ---: |
| Lost response | 2 | $168 | 1 | 1 | 1 |
| Lost response with key | 1 | $84 | 1 | 1 | 1 |
| Duplicate event | 2 | $168 | 2 | 2 | 2 |
| Duplicate event with key | 1 | $84 | 2 | 2 | 2 |

For redelivery, check whether you can record the event ID atomically, enforce a unique order reference, and track which notifications have already been sent. Decide how to resume incomplete work if the first delivery stopped halfway.

## Reproduce the comparison offline

From a checkout with Node.js 22 or newer, run

```sh
node bin/flowrehearsal.js examples/order.json --compare examples/order-keyed.json --event examples/event.json --scenario lost
node bin/flowrehearsal.js examples/order.json --compare examples/order-keyed.json --event examples/event.json --scenario replay
```

These counts are estimates for the included examples. FlowRehearsal models a [subset of n8n behavior](model.md). Verify your workflow with a test provider before enabling real payments.

[Try the demo](https://flowrehearsal.resourcefulbluebell33.chatgpt.site/) · [Suggest a failure case on GitHub](https://github.com/skysheri/FlowRehearsal/issues)

For public feedback, describe the trigger, the step that retried and the expected outcome using invented data. Keep real workflow exports, customer details and credentials private.
