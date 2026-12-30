# FlowRehearsal

[![Checks](https://github.com/skysheri/FlowRehearsal/actions/workflows/check.yml/badge.svg)](https://github.com/skysheri/FlowRehearsal/actions/workflows/check.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-5348e8)](LICENSE)

**What happens when an n8n payment succeeds but the reply gets lost?** FlowRehearsal simulates retries, duplicate webhooks and outages in your browser. Compare two workflows without contacting live services.

**[Try the interactive demo](https://skysheri.github.io/FlowRehearsal/)** · [Download the offline app](https://github.com/skysheri/FlowRehearsal/releases/latest/download/FlowRehearsal-offline.html) · [Examples](examples) · [По-русски](docs/ru.md)

[![Try the demo. Two simulated charges for a single $84 order appear on the workflow map.](docs/interactive-demo.jpg)](https://skysheri.github.io/FlowRehearsal/)

## One order, two charges

1. Open the [live demo](https://skysheri.github.io/FlowRehearsal/) and press **Play simulation**. The first $84 charge succeeds. The reply never arrives, so a retry brings the simulated total to **$168**.
2. Turn on **Use idempotency key**. A provider that honors the same key for both requests now charges **$84** once.
3. Switch to **Duplicate event**. The payment stays protected. Why do the receipt and team notification still go out twice?

[Walk through both failures](docs/n8n-retries.md) · [Model and limitations](docs/model.md) · [Suggest a scenario](https://github.com/skysheri/FlowRehearsal/issues)

The demo uses a sample order and needs no sign-in. Imported JSON stays in the current tab. The offline download opens directly in the simulator.

## Two successful replies, two bookings?

Open [Test a booking](https://skysheri.github.io/FlowRehearsal/#follow-up) in the demo or choose **Booking follow-up** in the offline workflow menu. One inquiry should send one follow-up, create one booking and update the CRM once.

| Delivery test | Replies | Follow-ups | Bookings | CRM updates |
| --- | --- | ---: | ---: | ---: |
| Sequential, check then insert | 200 + 200 | 1 | 1 | 1 |
| Concurrent, check then insert | 200 + 200 | 2 | 2 | 2 |
| Concurrent, **Try atomic claim** | 200 + 202 | 1 | 1 | 1 |

The **Incident previews** section shows two separate fault tests at the selected step. An outage that stops execution shows an alert-only Error Trigger preview. A lost reply with three inconclusive checks goes to manual review. Neither preview repeats the booking. Successful duplicates are visible in the counts alone.

```sh
node bin/flowrehearsal.js examples/follow-up.json --scenario acceptance --journal check --fail-on effects
node bin/flowrehearsal.js examples/follow-up.json --scenario acceptance --journal atomic --fail-on effects
```

The example exits **2** with separate checks and **0** with an atomic claim. Passing the lost-reply test means the action was held for review. Its outcome is still unknown. See [the four test cases](docs/model.md#effect-acceptance-test) for the scope of each check.

## When two webhooks arrive at once

Select **Test concurrent webhooks** in the demo. Two simulated workers both see an empty journal. Both requests return 200. The order, payment, receipt and team notification each happen twice.

Select **Try atomic claim**. One worker now reserves the event and step in a single write. The second gets 202 and stops. Check the four **1 / 1** results in the step journal. Use **Execution log** to see how the two deliveries interleave.

Try **Interrupted delivery** next. Leave **Stop after** set to **Save order** and run the rehearsal. Delivery two skips the payment and insert, then sends the missing receipt and notification.

## Which receipts should you retry?

Choose **Try mixed failures** in the [demo](https://skysheri.github.io/FlowRehearsal/). In the offline simulator, select **Batch receipts** from the workflow menu, then choose **Try mixed failures** in the results.

Eight receipts were attempted. Item **#2** was rejected before sending, so it can be retried. The reply for **#4** was lost, but a provider check confirms the receipt was sent. Item **#6** timed out. After three inconclusive checks the simulator holds it for manual review. **Seven effects are confirmed, one is unknown, and there are no known duplicates.** The effects check still fails.

| Simulated result for #6 | Items retried with Confirmed gaps only | Attempts | Known effects | Check |
| --- | --- | ---: | ---: | --- |
| Unknown after 10, 30 and 70 seconds | #2 | 9 | 7 | Review |
| Already applied on check 2 | #2 | 9 | 8 | Pass |
| Confirmed absent on check 2 | #2 and #6 | 10 | 8 | Pass |

Select **Try a late confirmation**. Then select **Try whole batch**. With the timeout resolved, a full retry produces **15 sends for 8 receipts**. Open **Compare** to see the result with honored per-item keys. A whole batch stays on hold while any item is unresolved.

The checks use simulated time. No provider is contacted. An unknown result appears as **?** and never counts as a confirmed gap.

## Why did 50 receipts turn into 99?

Open **Batch receipts** from the workflow menu in the offline simulator. The sample service rejects item #33 with a 503 before sending it. The other 49 receipts go through. Retrying the whole batch succeeds, but the grid now shows **×2** for every receipt except #33.

| Strategy | Item attempts | Receipts | Duplicates | Missing |
| --- | ---: | ---: | ---: | ---: |
| No retry | 50 | 49 | 0 | 1 |
| Whole batch | 100 | 99 | 49 | 0 |
| Rejected item only | 51 | 50 | 0 | 0 |
| Whole batch with honored per-item keys | 100 | 50 | 0 | 0 |

Open **Compare** to check the keyed candidate. Back in **Simulator**, select **Retry rejected item only**. In the **Execution log**, item #33 is the only one with a second attempt. Only retry known rejections this way. A lost response can mean the first action already took effect.

The scenario isolates a single action with synthetic items. Retry scope is a choice for the rehearsal. Verify how your node and provider handle partial failures before relying on either strategy.

## Five failures in the same batch

In the [demo](https://skysheri.github.io/FlowRehearsal/), choose **Test batch retries** and then **Try five rejections**. You can also type `5,17,32-34` in **Rejected items** and run the rehearsal. The outlined cells mark the first-pass rejections.

| Strategy for 50 receipts | Attempts | Receipts | Duplicates | Missing |
| --- | ---: | ---: | ---: | ---: |
| No retry | 50 | 45 | 0 | 5 |
| Whole batch | 100 | 95 | 45 | 0 |
| Rejected items only | 55 | 50 | 0 | 0 |
| Whole batch with honored item keys | 100 | 50 | 0 | 0 |

Select **Retry rejected items only** and open the execution log. Only items 5, 17, 32, 33 and 34 have a second attempt. Select **Retry whole batch** to restore the baseline before comparing it with a keyed candidate.

## Compare two workflows in an n8n backup

Open **Import workflow** and load [batch-backup.json](examples/batch-backup.json). Choose **#1 · Batch receipts**. Select **Partial batch failure**, enter `5,17,32-34` and run the rehearsal. In **Compare**, choose **Import candidate** and open the same file. Select **#2 · Batch receipts with item keys**. Duplicates should fall from **45 to 0** if the provider honors those keys.

The importer accepts an editor object, a one-workflow array or a multi-workflow array. Each file can contain up to 1,000 workflows within 4 MiB. Check the selection each time you export a new backup. File order can change. [Formats tested with n8n CLI 2.50.20](docs/model.md#n8n-export-compatibility)

## Run the offline simulator

1. Download **FlowRehearsal-offline.html** from [Releases](https://github.com/skysheri/FlowRehearsal/releases) and open it in a recent desktop browser. The app includes the fonts, icons, examples and simulation engine. No server, sign-in or installation is required.
2. In the **Order fulfillment** example, open **Execution log**. The first charge took effect but the reply was lost. The retry succeeded. The customer could be charged twice even though the workflow sent only one receipt.
3. Open **Compare**. The candidate sends an event-derived idempotency key. Under the assumption that the provider honors it, the two attempts now produce one charge.
4. Switch to **Duplicate event** and select **Run rehearsal**. A key on the payment request alone still leaves other operations exposed. Check **Findings** to see which ones.
5. Use **Import workflow** to open your own n8n export, then **Test input** to supply a synthetic JSON object. Select a step to inspect it or inject a failure. Export the last completed run as Markdown or JSON.

You can also select the workflow title and choose **Order approval**. Set `body.approved` to `false` in the test input to follow the review branch.

## How to read the results

| Scenario | What the model does |
| --- | --- |
| Effect acceptance test | Check sequential and concurrent counts, a stopped failure and a manual hold. |
| Concurrent webhooks | Interleave two deliveries at the journal claim. Compare atomic and separate writes. |
| Interrupted delivery | Stop after a completed step and resume unfinished work. |
| Unconfirmed action | Check the provider up to three times and hold unresolved actions for review. |
| Changed payload | Change the intended write under the same event and step. Block a conflict. |
| Partial batch failure | Mix rejections, lost replies and timeouts. Track missing, duplicated and unknown effects separately. |
| Normal run | Deliver one event with successful service responses. |
| Duplicate event | Deliver the same event twice. Count repeated effects at each step. |
| Lost response | Complete the first action, lose its response, then honor the retry budget. |
| Temporary failure | Fail before the first action. Allow a later attempt to succeed. |
| Service outage | Reject every attempt at the selected service. Follow its configured error behavior. |

**An attempt and an effect are different.** A lost response can leave a completed write behind. A rejected request creates no write. The run log distinguishes both cases.

This early release models a subset of n8n. It follows acyclic main connections and simple IF / Filter conditions. It never runs imported code, sends payments, contacts APIs or dispatches messages. Unknown steps, unresolved conditions and joins carry explicit assumptions. See the [model reference](docs/model.md) before interpreting a clean run.

## Command line

The CLI needs Node.js 22 or newer and has no runtime dependencies. From the repository root, run

```sh
node bin/flowrehearsal.js examples/order.json --scenario lost --target "Charge card"
```

Compare a proposed change using the same event and fail if duplicates or failed steps increase.

```sh
node bin/flowrehearsal.js examples/order.json \
  --compare examples/order-keyed.json \
  --scenario lost --event examples/event.json \
  --format json --fail-on regression
```

Check each expected effect and the second delivery response. The first command deliberately exits with code 2. The second passes with the same workflow and an atomic claim.

```sh
node bin/flowrehearsal.js examples/order.json --scenario concurrent --journal check --fail-on effects
node bin/flowrehearsal.js examples/order.json --scenario concurrent --journal atomic --fail-on effects
node bin/flowrehearsal.js examples/order.json --scenario resume --target "Save order" --format json
node bin/flowrehearsal.js examples/order.json --scenario unknown --lookup absent --age 60 --timeout 30 --retries 1
```

Check every item in a batch. The first command exits with code 2 for duplicates. The second exits with code 0. Use `--retries 0` to see the missing receipt fail the same check.

```sh
node bin/flowrehearsal.js examples/batch.json --scenario batch --fail-on effects
node bin/flowrehearsal.js examples/batch.json --scenario batch --retry-scope failed --fail-on effects
node bin/flowrehearsal.js examples/batch.json --scenario batch --compare examples/batch-keyed.json --format json
```

Check two entries from the same backup with a single command. The candidate must produce one effect per item.

```sh
node bin/flowrehearsal.js examples/batch-backup.json --workflow-index 1 \
  --compare examples/batch-backup.json --candidate-index 2 \
  --scenario batch --fail-items 5,17,32-34 --format json --fail-on effects
```

Reproduce the eight-receipt example. The first command returns code 2 because one item remains unresolved. The second returns code 0 after a late confirmation. The third models a payment that stays blocked after three status checks.

```sh
node bin/flowrehearsal.js examples/batch.json --scenario batch --items 8 --fail-item 2 --lost-items 4 --timeout-items 6 --retry-scope failed --fail-on effects
node bin/flowrehearsal.js examples/batch.json --scenario batch --items 8 --fail-item 2 --lost-items 4 --timeout-items 6 --retry-scope failed --lookup found --lookup-at 2 --fail-on effects
node bin/flowrehearsal.js examples/order.json --scenario unknown --lookup unknown --age 30 --timeout 30 --fail-on effects
```

| Option | Meaning |
| --- | --- |
| `--start NAME` | Select a trigger by exact name. Defaults to the first enabled trigger. |
| `--target NAME` | Select the service affected by the fault. Defaults to the first modeled service for faults or the first reachable action for a batch. |
| `--retries 0..4` | Override extra attempts at the target. Otherwise each workflow supplies its own setting. |
| `--scenario` | `normal` (default), `replay`, `lost`, `transient`, `outage`, `concurrent`, `resume`, `unknown`, `changed`, `batch` or `acceptance` |
| `--items` and `--fail-item` | Batch size (2–200, default 50) and one-based rejected item (default 33 or the last if smaller when no fault lists are supplied). |
| `--fail-items LIST` | Rejected item numbers and inclusive ranges such as `5,17,32-34`. Use once, without `--fail-item`. Overlaps and out-of-range numbers are rejected. |
| `--lost-items LIST` | Items that completed but lost their replies. The first check confirms them. |
| `--timeout-items LIST` | Items with unknown outcomes. Use separate numbers for each fault type. |
| `--retry-scope` | Retry `all` items (default, held while unresolved) or only confirmed gaps with `failed`. |
| `--workflow-index N` | One-based position in the first export. Required for multiple workflows. |
| `--candidate-index N` | One-based position in the `--compare` file. Required for multiple candidate workflows. |
| `--journal` | `atomic` (single conditional claim) or `check` (separate read and write). New replay scenarios default to atomic. Plain `replay` keeps the original unguarded behavior unless a journal is selected. |
| `--lookup` | Simulate `found`, `absent` or `unknown`. Defaults to `unknown` for batch timeouts and `found` for an unconfirmed action. |
| `--lookup-at N` | Check 1, 2 or 3 returns the decisive result. Earlier checks are inconclusive. Defaults to 2 for batch timeouts and 1 for an unconfirmed action. Omit for `unknown`. |
| `--age` and `--timeout` | Whole seconds since the first attempt and before reconciliation, respectively. Defaults are 60 and 30. |
| `--replay-payload FILE` | JSON object for the second intended write at the selected step in `changed`. Defaults to a synthetic revision. |
| `--event FILE` | JSON object for conditions and keys. Defaults to an empty object. |
| `--compare FILE` | Evaluate a candidate against the first file. |
| `--format` | `text`, `markdown` or `json` |
| `--fail-on` | `duplicate`, `warning` (warning or high), `regression` (comparison only), or `effects` (journal, acceptance or per-item batch checks) |

Exit code **0** means the run completed and any requested policy passed. **1** means invalid input. **2** means the policy failed. With two files, the duplicate, warning and effects policies apply to the candidate.

## Privacy

The app processes files in the current tab. The last 20 runs stay in memory until cleared or reloaded. It uses no remote scripts, analytics or persistent browser storage. The standalone document blocks network connections through its Content Security Policy. The CLI reads local files and writes to standard output.

Reports use numbered steps in place of names and omit input data, original identifiers, credentials, parameters and URLs. Operation types and counts can still reveal business details. Review reports and screenshots before sharing them. Use synthetic data when possible.

## Develop

```sh
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:ui
```

The build produces `dist/FlowRehearsal-offline.html` and the Pages entry `dist/index.html` from the same source. Set `CHROMIUM_PATH` to use an existing Chrome or Chromium executable. Browser checks open the artifact from disk with networking disabled. For environments that disallow file navigation, `INLINE_TEST=1` loads its exact contents into the test page.

The simulation engine and report writer live in [src](src), the visual workspace in [web](web) and the CLI in [bin](bin). The [checks workflow](.github/workflows/check.yml) tests the same standalone artifact it uploads.

## License

[MIT](LICENSE). The app bundles Inter under the SIL Open Font License and Lucide icons under their included licenses. Third-party notices are embedded in the HTML. Service marks identify modeled integrations. FlowRehearsal is an independent project with no affiliation to n8n or the depicted services.
