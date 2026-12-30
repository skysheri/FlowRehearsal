# What a rehearsal means

A run estimates how one JSON event could travel through one exported workflow. A replay delivers that same event twice. Each delivery starts at the selected enabled trigger. When no trigger is recognized, an enabled root can serve as the entry point.

## Execution

* The importer reads one workflow per side from an object or an array of up to 1,000 workflows. Files are limited to 4 MiB. Each selected workflow supports up to 300 nodes and 1,200 main connections. Sticky notes are omitted.
* Main edges are processed in topological order. Cycles, missing nodes, duplicate names and duplicate nonempty IDs are rejected. The map uses this order independently of saved canvas positions.
* Each reachable step receives at most one visit per delivery. Multiple incoming paths collapse to one visit. A failed branch stops independently. A real execution can schedule or cancel other branches differently.
* Disabled nodes pass through their first output without a service call. Normal outputs use port 0. A configured error output uses port 1. Continue-on-fail can also forward on port 0.
* Retry on Fail uses the exported maximum number of tries, defaulting to three attempts when enabled. The retry budget is capped at four extra attempts. The sidebar or CLI can override it for one target.
* Transient rejection and lost acknowledgement affect the first attempt only. An outage fails all attempts. Regular service retries have no simulated delay. The journal uses explicit synthetic seconds for reconciliation. A failed attempt can still create an effect when the reply is lost.

## n8n export compatibility

We imported two inactive synthetic receipt workflows into a fresh local n8n CLI 2.50.20 database. We then used three export commands without running either workflow.

| n8n CLI mode | Observed JSON | FlowRehearsal behavior |
| --- | --- | --- |
| `export:workflow --all --separate` | One object per file | Opens directly |
| `export:workflow --id=…` | One-element array | Opens directly |
| `export:workflow --all` | Array of two workflows | Requires an explicit selection on each side |

The original exports produced matching CLI and offline Chromium reports for the same selected graph. [The sample backup](../examples/batch-backup.json) retains the exported nodes, connections and retry settings. We removed timestamps, sharing records, version IDs and version metadata. Automated tests compare this sample with both individual workflows, including a comparison using the same backup twice.

Every array entry must have a nodes array and a connections object. Only the selected graph is modeled. Positions start at 1 even if two workflows have the same name. The selector displays names locally. Selection does not execute workflow code or copy backup metadata into reports. Test event files still require a single JSON object.

This check covers the export envelopes and the modeled fields in these examples. It does not certify other n8n versions, archives of database entities, credentials, or the runtime behavior of a live node.

## Which operations count

| Exported step | Approximation |
| --- | --- |
| Webhook, Start, trigger types | Entry point |
| HTTP Request | GET, HEAD and OPTIONS are reads. POST, PUT, PATCH and DELETE are possible changes. Recognized Stripe payment endpoints have a separate payment category. |
| Stripe | Common charge and payment operations are payment effects. Other non-read operations are generic API changes. |
| Gmail, email send, Outlook, SendGrid, Mailgun, Postmark | Possible email operation |
| Slack, Discord, Telegram, Twilio, WhatsApp, Teams | Possible message |
| Postgres, MySQL, SQL Server, SQLite, MongoDB, Google Sheets, Airtable, Notion, Redis, Supabase, HubSpot, Salesforce | Possible data write. Raw SQL and aggregate steps remain unmodeled. |
| IF and Filter | Supported rules select a branch. Unresolved rules surface a warning. |
| Code, custom integrations, Merge, Wait and Set | Pass the original event through with a modeling note. No code, mapping, waiting or external lookup occurs. |

These categories are heuristics. Common read operation prefixes such as get, select, list and search are treated as reads. Check unfamiliar operations manually. A payment effect represents a potential change, not proof that funds moved. The engine does not model real accounts, balances, validations or provider behavior.

## Conditions and keys

The current IF / Filter condition format supports up to 20 rules with AND or OR. Supported operands are JSON scalar literals and simple paths such as `={{ $json.body.total }}`. Available operators include equality, inequality, numeric comparisons, boolean tests, existence and empty string checks. No type conversion occurs. Unknown tests include all possible outputs unless a known test already decides the group. Counts on mutually exclusive branches should be treated as an upper estimate.

An HTTP Request with enabled header parameters and an `Idempotency-Key` derived from a simple event path can suppress repeats at that step. This requires a nonempty string or finite number in the test input. The model assumes the service accepts the key, retains it for both attempts and sees the same payload. It cannot verify those conditions. Static keys and arbitrary expressions do not qualify. A duplicate means an additional completed effect at the same node for this event. Different nodes are never deduplicated against each other.

## Partial batch failure

This scenario isolates a single enabled effect. An ordinary walk with the test input establishes reachability. Unresolved upstream branches on the route must be resolved first. Only the chosen action contributes to the map, totals and log. No downstream deliveries, transformation, per-item branching or error routes are inferred.

The simulator supplies 2–200 numbered synthetic items directly at the action. The example exports describe the action and its retry configuration. They do not generate a real batch in n8n. Each fault list accepts one-based numbers and inclusive ranges. A given item can appear only once across all lists. Unlisted items complete, even after an earlier rejection. This models one possible partial failure. A real 503 alone does not establish that no write occurred.

The first pass distinguishes three kinds of problems.

- **Rejected** means a simulated 503 before any effect. A retry can fill the gap.
- **Lost reply** means the effect occurred. A simulated provider check confirms it at 10 seconds. A selective retry skips it.
- **Timeout** means the outcome is unknown. All timeout items share the selected provider result and decisive check in this rehearsal. A positive confirmation credits the original effect once. Confirmed absence creates a gap. Three unknown results require manual review.

With a positive retry budget, a permitted second pass succeeds. The whole-batch policy replays every item only after all outcomes are known. The selective policy retries only confirmed gaps. An unresolved item is never retried, even when keys are enabled. Neither the scope nor the batch size is inferred from an n8n version. With zero retries each confirmed gap stays missing. The final action counts as one failed step if any item is missing or unresolved.

For this scenario only, an enabled HTTP Request header `Idempotency-Key` with the simple path `={{ $json.itemId }}` represents a unique synthetic value per item, stable on retry. Suppression assumes the provider honors each value. Other paths receive no such protection. Routing uses the original test event.

- `batch.firstSucceeded` counts acknowledged successes on the first pass. Status checks appear separately in the log.
- `totals.attempts` counts individual item calls. `totals.retries` counts extra passes. `batch.retried` counts items on that pass.
- `totals.failures` counts the final failed action. A successful retry can still leave duplicates.
- `log[].item` and the sorted entries in `batch.failItems` start at 1. The original `batch.failItem` remains a number for one rejection and is `null` for several. `batch.counts[0]` is the number of effects for item 1.
- Rejections must be distinct and within the batch. With 50 items, `5,17,32-34` selects five. Retrying them in item order takes 55 total attempts. A full retry takes 100 attempts and can duplicate 45 effects.
- `batch.lostItems` and `batch.timeoutItems` list the other first-pass faults. A `null` in `batch.counts` means unknown. `batch.unresolved` counts these entries separately from `batch.missing`. The total counts known effects only.
- `--fail-on effects` requires exactly one confirmed effect per item. On comparison it checks the candidate. A missing item fails even when no duplicates exist.

## Provider checks and manual review

Each status check is a local observation. It consumes no attempt or retry budget. For batches the first check occurs at 10 simulated seconds. In **Unconfirmed action** the first check occurs at the selected elapsed time, provided the timeout has expired. Subsequent checks wait 20 and then 40 more seconds. A definitive answer ends the sequence immediately. No actual waiting or provider request takes place.

The `reconciliations` array records each step or item, times, results and a decision of `found`, `absent` or `manual`. A manual decision keeps the operation blocked. Reports include run-local placeholders such as `event-1` and `event-1/step-2/item-6`. They do not contain the real event ID or idempotency value. These references cannot be used to query a live provider. No ticket, notification or background job is created.

A real provider can show a stale record. Use `absent` only for authoritative confirmation that the action did not occur. An empty search result alone belongs in `unknown`.

## Step journals and replay checks

The journal is a what-if policy for one simulation. It exists in memory for two deliveries. The model never reads a real database, sends a request or infers whether a workflow has a working lock. Use a staging system to test those guarantees.

Each reachable side effect gets its own expected count of one. The key combines the event ID (`eventId`, `body.eventId` or a fixed synthetic ID) and step name. The model hashes a canonical representation of the test input as a stand-in for the intended write. It also compares the canonical text exactly. In `changed`, the selected step uses a replacement object on replay while the original identity and routing stay fixed. A mismatch stops delivery with 409 for review. No raw key, payload or fingerprint appears in reports.

* **Concurrent webhooks** alternates two workers at a controlled scheduling point. With `check` both can read an empty journal. With `atomic` a conditional insert creates a unique `started` row before the second worker can read it. The loser returns 202 and stops. A provider key can still suppress a duplicate payment when other effects repeat.
* **Duplicate event** with a journal runs the workers sequentially. A completed step is skipped and a fully processed redelivery returns 200. Without a journal the original replay behavior remains available.
* **Interrupted delivery** cuts the first walk immediately after the chosen action reaches `done`. The next delivery skips completed steps and finishes missing ones. The default checkpoint is the first data write or the first modeled effect. A replay occurs 60 synthetic seconds later.
* **Unconfirmed action** leaves the chosen row `started`. The first call and any permitted retry share the event-and-step key. An unexpired row waits. At or after timeout a simulated provider lookup can confirm completion, confirm absence or leave the result unknown. Only confirmed absence with remaining budget permits a retry. The row records the new attempt time and spends one retry. The model assumes this retry succeeds. Three inconclusive checks or an exhausted budget after confirmed absence stop the run with a simulated 503. Counts for an unknown result cannot establish that nothing happened.

For journal scenarios with `--fail-on effects` the second response must be 2xx, every expected step must finish exactly once, and the two workers must avoid a conflicting claim. The check is per modeled step. Verify actual row counts, provider records, messages, key lifetimes and the sender’s response contract in staging. A real 202 response assumes the winning worker can durably finish or resume work.

## Effect acceptance test

The `acceptance` scenario fixes one expected effect for each enabled action on the normal route. Resolve uncertain IF conditions and ambiguous outputs first. Choose a reachable action with `--target`. The CLI prefers the first reachable API change and otherwise the first reachable effect. Each test uses fresh state and the same synthetic input.

| Test | What must happen |
| --- | --- |
| Sequential | Deliver twice in order. The journal acknowledges the replay and each action completes once. |
| Concurrent | Interleave two deliveries. Check counts and require an uncontested claim even when a provider key masks a race. |
| Outage | Reject the target once before any effect, with retries disabled. The failure must stop the branch. A continued error or a routed error output fails this alert check. |
| Lost reply | Allow one possible retry. After the 30-second timeout, simulate inconclusive checks at 30, 50 and 90 seconds. Require a 503 hold, manual review and one attempt with zero retries. |

The read-only observer summarizes the two fault runs. It assumes an Error Trigger is configured for a stopped production execution. It does not import an error workflow, infer the real alert configuration, notify a person or replay an action. Successful duplicates do not activate the observer. The manual review decision comes from the simulated provider checks. A passing hold check leaves the business outcome unknown. Use `--scenario unknown --lookup unknown --fail-on effects` to require actual completion in that case.

The map, top-level totals, log and comparison deltas describe concurrent delivery. The report's `acceptance` section holds the four checks and synthetic incident references. `reconciliations` describes the lost-reply probe. `--fail-on effects` requires all four checks. Comparison requires matching reachable actions of the same kinds in both versions. Use a normal comparison to examine route changes. A change from passing to failing acceptance also fails `--fail-on regression`.

## Comparison and reports

The same event, scenario and explicit retry override are used on both sides. Steps match by ID first and exact name second. If the selected entry or fault target disappears, comparison stops with an explanation. Select a shared entry or try a normal run. A lower effect count can mean a new failure, so read the failure column as well.

JSON uses zero-based node and edge indices, with nodes in export order after skipping sticky notes. Text and Markdown show one-based node numbers. Logs show the delivery, attempt, outcome and effect flags. A report contains no copy of the input workflow. Reproducing the result requires the original exports, input and settings.

## Before deployment

Run representative test events in a staging environment, check provider retry and idempotency contracts, and verify any item fan-out, joins, custom code, subworkflows, timeout behavior and credential-dependent calls separately. A rehearsal alone cannot establish production safety.
