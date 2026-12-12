# What a rehearsal means

A run estimates how one JSON event could travel through one exported workflow. A replay delivers that same event twice. Each delivery starts at the selected enabled trigger. When no trigger is recognized, an enabled root can serve as the entry point.

## Execution

* The importer accepts a single n8n workflow object with named nodes and a connections object. Files are limited to 4 MiB, 300 nodes and 1,200 main connections. Sticky notes are omitted.
* Main edges are processed in topological order. Cycles, missing nodes, duplicate names and duplicate nonempty IDs are rejected. The map uses this order independently of saved canvas positions.
* Each reachable step receives at most one visit per delivery. Multiple incoming paths collapse to one visit. A failed branch stops independently. A real execution can schedule or cancel other branches differently.
* Disabled nodes pass through their first output without a service call. Normal outputs use port 0. A configured error output uses port 1. Continue-on-fail can also forward on port 0.
* Retry on Fail uses the exported maximum number of tries, defaulting to three attempts when enabled. The retry budget is capped at four extra attempts. The sidebar or CLI can override it for one target.
* Transient rejection and lost acknowledgement affect the first attempt only. An outage fails all attempts. There is no delay model. A failed attempt can still create an effect when the reply is lost.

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

## Comparison and reports

The same event, scenario and explicit retry override are used on both sides. Steps match by ID first and exact name second. If the selected entry or fault target disappears, comparison stops with an explanation. Select a shared entry or try a normal run. A lower effect count can mean a new failure, so read the failure column as well.

JSON uses zero-based node and edge indices, with nodes in export order after skipping sticky notes. Text and Markdown show one-based node numbers. Logs show the delivery, attempt, outcome and effect flags. A report contains no copy of the input workflow. Reproducing the result requires the original exports, input and settings.

## Before deployment

Run representative test events in a staging environment, check provider retry and idempotency contracts, and verify any item fan-out, joins, custom code, subworkflows, timeout behavior and credential-dependent calls separately. A rehearsal alone cannot establish production safety.
