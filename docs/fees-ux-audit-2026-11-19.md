# Fees & collections audit implementation — 19 November 2026

Status: local implementation and focused validation passed. Deployment, live migration, payment capture and actual message delivery are not run.

## Existing work considered

The current workspace contains unrelated, uncommitted certificate, export and navigation work. Those edits were preserved. The separate `../wt-finance` worktree contains the committed finance work through `8bcbdcf` and unfinished UX edits. Its source was inspected; that worktree was not modified.

The existing fee-demand, payment and reminder modules were brought into this workspace and connected to the redesigned page. The unfinished sibling builder submitted `items`, `classIds` and `notes` to a single-head backend that could not accept that body. Its numbering preview also added formatting absent from the real numbering policy. The implementation here replaces those gaps with a supported plan API and previews the actual saved convention.

## Audit coverage

| Requested behavior | Result |
| --- | --- |
| Progressive setup | Four actionable steps, real completion counts, available even when year-dependent operations fail. |
| Currency blocker | In-page settings modal; existing timezone/address retained, missing actual values requested; amount inputs have an actionable setup trigger. |
| Navigation | Invoices, fee structures, fee heads, payment links, reminders, settings & numbering. Existing tab URLs remain usable for the retained keys. |
| Creation above the table | Header and empty-state CTAs open drawers. Ordinary saves use direct labels. |
| Standard heads | Explicit checklist; opening it creates nothing. Unselected heads are not created. |
| Multi-head/class structures | Header, class multiselect and quick groups, section scoped to one class, fee-head repeater, integer minor amounts, optional flags, mandatory/optional totals, draft/active/archive states. |
| Reviewed assignment | Save & preview, actual matching students, new invoice count, total billing, first-invoice lock warning, explicit confirmation. |
| Numbering | Exact prefix + padded next number previews, placeholders and safe numeric defaults, confirmation, server-reported lock disables editing. Saving does not falsely claim to lock the policy. |
| Invoice operations | Server search and class/section/status/head/due-date filters; student/class/admission combined; currency in monetary headers; collection, cancellation, print/save PDF, fee demand and payment-link actions. |
| Opening balances | Moved to the workspace header. Existing audited per-student migration workflow retained; this is not advertised as a bulk CSV importer. |
| Gateway and links | Explicit Razorpay state, credentials drawer and connection test; link creation disabled until enabled; student-specific open invoice selection; real hosted checkout URL, copy/open/cancel actions. |
| Reminders | Consent setup above history, compact counters, disabled send when no open families or no recorded consent, dry-run review, channel/window selection, queue action and truthful provider statuses. |
| Empty exports and icons | Empty workspace export hidden; no internal export-source jargon; overdue uses a warning icon. |

## Finance protections

- Legacy invoices remain attached to their original structures. A new plan creates scoped child structures per class/head, so existing ledger and demand contracts still work. Optional heads are excluded unless selected in the assignment preview; the selection applies to all matching students in that confirmation.
- Assignment uses an ordered eligibility source and a snapshot of roster, structure versions/amounts, currency and numbering. Confirmation recomputes it, then guards the roster and policy inside the atomic batch. Concurrent or stale changes require another preview. Confirmations can safely replay the same idempotency key.
- The old unreviewed assignment endpoint now returns `ASSIGNMENT_PREVIEW_REQUIRED`; the portal uses the new preview/confirm endpoints.
- Plans retain their configured currency. A later school-currency change cannot silently convert a saved plan. Policy currency must match the current school currency before issuing invoices.
- Hosted payment links use the provider's URL and unique reference, with provider email/SMS notifications and provider reminders disabled. The standard signed `payment_link.paid` webhook verifies the link, reference, currency and captured amount before ledger writes. Numbering and processing leases are guarded in the transaction. Allocation references retain the real payment ID with the invoice ID suffix, avoiding duplicate-reference conflicts when one capture settles several invoices.
- Replacing gateway credentials requires open links to be settled/cancelled and disables the gateway until another connection test. Hosted cancellation is attempted at the provider before marking a link cancelled locally.
- Historical reminders without a verified delivery source migrate to skipped/unverified and are not dispatched. Sender-specific guardian consent, opt-outs, active student/school, recipient and invoice version are checked before dispatch. Sent means provider acceptance, not recipient delivery.
- Reminder recipient queries are chunked to fit D1 parameter limits. A link accepts up to 40 invoices; assignment previews reject more than 5,000 fee-head invoices; reminder selections reject more than 500 invoices instead of silently dropping the remainder. Dispatch claims five reminders per pass.
- Demand printing escapes saved text and uses the currency's decimal precision. No fallback currency is invented for missing school configuration.

## Schema and release notes

This workspace now includes the finance branch's predecessor migrations `0037_record_exports`, `0038_fee_reminders_live` and `0039_fee_payment_links`, followed by `0040_fee_plan_builder`. Migrations were exercised against an empty in-memory schema, with no business records seeded.

The sibling's uncommitted `0040_multi_head_fee_structures.sql` is a different unfinished schema proposal. It was not applied or copied. Do not apply both as interchangeable versions of migration 0040; deployment must establish the actual target database's migration history first. Existing populated-ledger migration and reversal reconciliation still require an authorized genuine snapshot.

No gateway credentials, school settings, domain verification or provider approvals were invented. Activation needs the school's actual merchant credentials, primary hostname, provider webhook subscription and a test capture. WhatsApp delivery additionally needs the approved fee template, provider token/number ID, an explicitly configured supported WHATSAPP_GRAPH_API_URL, and `WHATSAPP_FEE_SENDER_PHONE` matching the recorded school sender. Email uses the existing `EMAIL` binding and its existing delivery flag; sender-domain onboarding was not verified or changed. SMS has no provider and is disabled.

## Verification

- `npm --workspace=workers/api run typecheck` — passed.
- `npm --prefix apps/portal/source run build` — passed. Existing certificate dependencies still produce externalized Node-module/large-bundle warnings.
- Eight focused Vitest files — 61 checks passed. Coverage includes empty-state interactions, no-write setup previews, numbering previews/locks, input boundaries, empty migrated schemas, SQL compilation/binding checks, stale assignment rejection, signed webhook/replay/balance/currency boundaries, empty reminder dispatch and safe demand printing. Tests use pure boundary values, mocked I/O and empty in-memory schemas; no persistent business fixtures or real provider calls.
- `git diff --check` — passed.
- Authenticated browser/device journeys, populated genuine-ledger reconciliation, actual provider capture/delivery, production Free CPU/quota behavior, remote migrations and deployment — not run.

API details were checked against [D1 batches](https://developers.cloudflare.com/d1/worker-api/d1-database/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [Email Sending Workers API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/) and Razorpay's official [payment-link creation](https://github.com/razorpay/markdown-docs/blob/master/api/payments/payment-links/create-standard.md) and [webhook payloads](https://github.com/razorpay/markdown-docs/blob/master/webhooks/payment-links.md).
