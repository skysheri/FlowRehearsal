# FlowRehearsal

[![Checks](https://github.com/skysheri/FlowRehearsal/actions/workflows/check.yml/badge.svg)](https://github.com/skysheri/FlowRehearsal/actions/workflows/check.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-5348e8)](LICENSE)

**What happens when an n8n payment succeeds but the reply gets lost?** FlowRehearsal simulates retries, duplicate webhooks and outages in your browser. Compare two workflows without contacting live services.

**[Try the interactive demo](https://flowrehearsal.resourcefulbluebell33.chatgpt.site/)** · [Download the offline app](https://github.com/skysheri/FlowRehearsal/releases/download/v0.1.0/FlowRehearsal-offline.html) · [Examples](examples) · [По-русски](docs/ru.md)

[![Try the demo. Two simulated charges for a single $84 order appear on the workflow map.](docs/interactive-demo.jpg)](https://flowrehearsal.resourcefulbluebell33.chatgpt.site/)

## One order, two charges

1. Open the [live demo](https://flowrehearsal.resourcefulbluebell33.chatgpt.site/) and press **Play simulation**. The first $84 charge succeeds. The reply never arrives, so a retry brings the simulated total to **$168**.
2. Turn on **Use idempotency key**. A provider that honors the same key for both requests now charges **$84** once.
3. Switch to **Duplicate event**. The payment stays protected. Why do the receipt and team notification still go out twice?

[Walk through both failures](docs/n8n-retries.md) · [Model and limitations](docs/model.md) · [Suggest a scenario](https://github.com/skysheri/FlowRehearsal/issues)

The demo uses a sample order and needs no sign-in. Imported JSON stays in the current tab. The offline download opens directly in the simulator.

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

| Option | Meaning |
| --- | --- |
| `--start NAME` | Select a trigger by exact name. Defaults to the first enabled trigger. |
| `--target NAME` | Select the service affected by the fault. Defaults to the first modeled service. |
| `--retries 0..4` | Override extra attempts at the target. Otherwise each workflow supplies its own setting. |
| `--scenario` | `normal` (default), `replay`, `lost`, `transient` or `outage` |
| `--event FILE` | JSON object for conditions and keys. Defaults to an empty object. |
| `--compare FILE` | Evaluate a candidate against the first file. |
| `--format` | `text`, `markdown` or `json` |
| `--fail-on` | `duplicate`, `warning` (warning or high), or `regression` (comparison only) |

Exit code **0** means the run completed and any requested policy passed. **1** means invalid input. **2** means the policy failed. With two files, the duplicate and warning policies apply to the candidate.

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

The build produces `dist/FlowRehearsal-offline.html`. Set `CHROMIUM_PATH` to use an existing Chrome or Chromium executable. Browser checks open the artifact from disk with networking disabled. For environments that disallow file navigation, `INLINE_TEST=1` loads its exact contents into the test page.

The simulation engine and report writer live in [src](src), the visual workspace in [web](web) and the CLI in [bin](bin). The [checks workflow](.github/workflows/check.yml) tests the same standalone artifact it uploads.

## License

[MIT](LICENSE). The app bundles Inter under the SIL Open Font License and Lucide icons under their included licenses. Third-party notices are embedded in the HTML. Service marks identify modeled integrations. FlowRehearsal is an independent project with no affiliation to n8n or the depicted services.
