# Fees & Collections — target flow, UX architecture and agentic execution plan

Prepared 19 November 2026 against the working tree of `/Volumes/Cricial 500/education-platforms/cloudflare` (branch `feature/pdfme-certificate-designer`, HEAD `3b4bf49`, uncommitted fee work present). This is a plan, not evidence of implementation. Every task below must record real results in `cloudflare-migration-plan/execution/` per the root `AGENTS.md`.

Inputs: the "UX Audit, Flow Architecture & Improvement Specification: Fees & Collections Module" (the **spec**), `docs/fees-ux-audit-2026-11-19.md` (today's implementation note), `feature/student-fee-counter:docs/fee-collection-ux-review-2026-11-08.md` (the **counter review**), and direct reading of the code listed in §1.

---

## 0. Governing constraints (apply to every task)

| Rule | What it means for Fees |
|---|---|
| No dummy data | No demo schools, students, invoices, payments, fee heads or plans in any persistent environment. Tests use pure boundary values, mocked I/O or empty in-memory schemas. A browser journey that needs records is **blocked** until an authorized genuine snapshot or a real empty school with a real admin exists. |
| No invented configuration | Fee heads, amounts, numbering, currency, academic year are entered or explicitly selected by the school. Suggestions may be shown; nothing is pre-selected or saved on the school's behalf. |
| Workers Free | Prefer one `db.batch` over many requests; no paid SMS/email/AI; cron stays `*/5`; reminder drain stays bounded. Record budget impact in `free-budget.md`. |
| Finance integrity | Ledger stays append-only. Corrections are reversal + replacement. Every write keeps `Idempotency-Key` + `version`. No silent re-billing, no silent currency conversion. |
| Contracts | Installed apps call `/api/portal/student-fees`, `/api/portal/fee-demand/:id`, `/api/portal/fee-pay-links`. Their response shapes must not change (additive fields only). |
| Honesty | "Sent" = provider accepted. "Connected" = self-test passed. A blocked/unrun check is never reported as passed. |

---

## 1. Ground truth (verified 19 Nov 2026)

### 1.1 Three overlapping implementation streams

| Stream | Where | State | Unique value |
|---|---|---|---|
| **A — Working tree** | this checkout, uncommitted, on the *certificate* branch | Newest. Most of the spec implemented. 7/7 page tests pass, `tsc` clean. Untracked: `components/fees/*`, `FeeDemandDrawer.tsx`, `fee-plan-management.ts`, `fee-payments.ts`, `fee-reminders.ts`, `fee-demand.ts`, migrations `0037`–`0040_fee_plan_builder`. | Multi-head plan builder + snapshot-hashed preview/confirm, setup checklist, currency modal, numbering live preview, gateway card, consent-first reminders, invoice filters. |
| **B — `feature/finance-p0`** | `../wt-finance` @ `8bcbdcf`, pushed, **not in `origin/main`**, plus uncommitted edits and an untracked `0040_multi_head_fee_structures.sql` | Committed predecessors of A's reminders, payment links, fee demand. Its uncommitted builder posts a body the backend can't accept (per today's audit). | Committed history for `0037`–`0039`. |
| **C — `feature/student-fee-counter`** | pushed, not merged | Student-first "Collect fees" counter, remote student search, receipt view, `pages/fees/*` decomposition, `i18n/fees.ts`, and a *different* version of the receipt-adjust SQL. | The daily cashier flow; module structure; i18n start. |

Also: local `main` (`fee9363`) is behind `origin/main` (`ab8008d`, PR #12). Stream A duplicates B's committed migrations as untracked files — merging B later will produce add/add conflicts.

### 1.2 Spec coverage in Stream A

| Spec item | Status | Evidence |
|---|---|---|
| 4-step setup banner | **Done, but incomplete model** — missing "academic year exists" step, which the backend requires (`workflowYear`, `workflow-common.ts:4-8`) | `FeeLedgerPage.tsx:115-119` |
| Currency quick modal | **Done, heavy** — also demands timezone + address because `PUT /school/configuration` needs all three (`school-management.ts:7`) | `FeeSetupPanels.tsx:11-25` |
| Inline "Set currency now →" in amount fields | Done | `UX.tsx` (`MoneyInput`, `onSetupCurrency`) |
| Tab reorder (Option A) | Done | `FeeLedgerPage.tsx:122-132` |
| Drawers + empty-state CTAs, no "v +" accordions | Done | `FeeLedgerPage.tsx:114,123,127-128,133` |
| Multi-head builder, class multiselect, quick groups, live total | Done (create only; no line editing) | `FeeSetupPanels.tsx:52-85`, `fee-plan-management.ts:73` |
| Save & preview assignment with counts/total | Done (snapshot hash, `policyWillLock`) | `FeeLedgerPage.tsx:105-106,141-151`, `fee-plan-management.ts:91-117` |
| Numbering live preview + confirm | Done | `FeeSetupPanels.tsx:34-51` |
| Standard heads checklist | Done, but **5 heads pre-checked** (conflicts with "no invented configuration") | `FeeSetupPanels.tsx:27` |
| Invoice table: no currency column, combined student cell, actions, filters | Done (server filters) | `FeeLedgerPage.tsx:113,124` |
| Opening balances moved to header | Done (still one-student-at-a-time) | `FeeLedgerPage.tsx:117` |
| Gateway card / disabled link creation | Done — **Razorpay only** exists in code and schema (`0039:18`) | `FeeOperationsPanels.tsx:19-26` |
| Reminders: inline counters, consent banner on top, disabled send | Done (client-side guard only) | `FeeOperationsPanels.tsx:49-54` |
| Direct button labels, warning icon for overdue | Done | `FeeLedgerPage.tsx:68,121` |
| i18n of all new strings | **Missing** — no `useLanguage`/`interfaceText` in any fee file | grep |
| Student-first daily collection | **Missing in A** (exists in C) | — |

### 1.3 Spec statements this plan deliberately overrides

| Spec says | Plan does instead | Why |
|---|---|---|
| List Razorpay, PayU, Cashfree, Stripe | Show only Razorpay | Only Razorpay is implemented; a schema CHECK enforces it. Listing others is a fake option. |
| "Reduces setup time by ~60%" etc. | Define measurable targets in §6, measured in real sessions | No measurement exists; numbers must not be invented. |
| Pre-fill `Next number: 1` | Leave next numbers empty and ask "Continuing an existing sequence?" | A school migrating mid-year would collide with its real receipts. The counter review makes the same point. |
| Pre-check common heads | Nothing pre-checked; show suggestions | Root `AGENTS.md`: no invented school configuration. |
| Send via WhatsApp/SMS/Email | WhatsApp + Email only; SMS shown disabled with reason | No SMS provider; paid SMS is out of Free scope. |
| Grey skeleton bars on gateway | Already gone; the real bug is an **infinite spinner on load error** | `FeeOperationsPanels.tsx:12,20` |

### 1.4 Verified defects (fix before any UX polish)

| ID | Sev | Defect | Evidence | Impact |
|---|---|---|---|---|
| **F-01** | P0 | Receipt adjustment INSERT lists 16 columns, SELECT supplies 15 (`school_id` missing). Present in HEAD and `origin/main`. No test covers adjust. | `fee-parity-management.ts:124` | Every "Adjust receipt" fails with an SQL error in production code. |
| **F-02** | P0 | Opening balance creates an **active**, class+section-scoped, plan-less structure. It is listed under Fee structures with an enabled "Preview assignment"; confirming bills every classmate that student's arrears. It also marks setup step 4 "done". | `fee-parity-management.ts:98-103`, `FeeLedgerPage.tsx:92,112,115`, eligibility `fee-plan-management.ts:29` | Mass mis-billing one click after a reviewed-looking preview. |
| **F-03** | P1 | `manual-balance` lacks `workflowYearGuard` and a future-date check; its cash entry is dated `dueDate`. | `fee-parity-management.ts:98` | Future-dated "collections" in the ledger. |
| **F-04** | P1 | Gateway panel spins forever if either GET fails (`Promise.all`, error alert above a permanent spinner). | `FeeOperationsPanels.tsx:12,20` | Looks stuck; no retry path in the card. |
| **F-05** | P1 | Gateway `merchant_key`/`webhook_secret` stored plaintext in D1. | `0039_fee_payment_links.sql:14` | Secret exposure via any DB export/backup. |
| **F-06** | P1 | Student pickers use `form-options` capped at 100 with no remote search. | `FeeLedgerPage.tsx:108-109`, `FeeOperationsPanels.tsx:38` | Students 101+ cannot be invoiced, given balances or links. |
| **F-07** | P2 | Server writes up to 500 `skipped` reminder rows when nothing is eligible. | `fee-reminders.ts:234` | Wastes Free write quota; clutters history. |
| **F-08** | P2 | "Overdue" uses UTC `date('now')`, not school timezone. | `fee-parity-management.ts:130` | IST evenings miscount overdue. |
| **F-09** | P2 | Drawer marks dirty on any click (`onClickCapture`), so "Leave without saving?" appears with no edits. | `FeeLedgerPage.tsx:133` | Nagging guard trains users to ignore it. |
| **F-10** | P2 | Page fans out to 7 GETs + 3 panel GETs; one failure shows a generic error while other data may be stale. | `FeeLedgerPage.tsx:89-95` | Free request budget; ambiguous failure states. |
| **F-11** | P3 | `currencyAmount` duplicates `money()`; currency list duplicated client-side. | `FeeLedgerPage.tsx:19-24`, `ux/format.ts:26`, `FeeSetupPanels.tsx:19` | Drift risk. |

---

## 2. Target experience — the best flow

### 2.1 Principles

1. **Two modes, one page.** *Setup mode* until the year is ready; *Operate mode* afterwards. Never show four `—` KPI cards and an empty table to someone who cannot bill yet.
2. **Frequency decides placement.** Daily (collect, find a student) is first and fastest. Termly (plans, assignment) is one click away. Yearly (currency, numbering, fee types) lives in Setup.
3. **One next action.** Every blocked state names the blocker and offers the fix in place.
4. **Preview before money moves.** Bulk billing, numbering lock, reminders and links always show exact counts and totals before confirm.
5. **Failure ≠ empty ≠ zero.** Each panel loads and fails independently and says which.
6. **Server is the authority.** Readiness, eligibility and limits come from the API; the client only renders them.

### 2.2 Information architecture

```
Fees · Rajesh school · AY 2026-27 · INR                    [Fee setup ⚙] [Receipts] [⋯ Export / Opening balances]
┌───────────────────────────────────────────────────────────────────────────────────────────┐
│ SETUP MODE (readiness incomplete)            │ OPERATE MODE (readiness complete)          │
│  Setup guide (5 steps, one expanded)         │  KPI strip: Billed · Collected · Due · Overdue│
│  tabs visible but non-ready ones explain why │  Tabs: Collect | Invoices | Fee plans |     │
│                                              │        Payment links | Reminders            │
└───────────────────────────────────────────────────────────────────────────────────────────┘
Fee setup ⚙ (drawer with sections): School & year · Numbering · Fee types · Opening balances
```

- **Collect** (default in Operate mode): Stream C's student-first counter.
- **Invoices**: Stream A's filtered table (keeps `?tab=invoices`).
- **Fee plans**: Stream A's plans/structures table; "Fee types" link opens the Fee setup section. Keep `?tab=structures` and `?tab=groups` as aliases (redirect) for bookmarks.
- **Payment links**, **Reminders**: Stream A panels.
- Numbering moves from a tab into **Fee setup ⚙**; `?tab=policy` opens that drawer section.

Decision **D2** (owner): confirm Collect as the Operate-mode default. Fallback if declined: keep Stream A's Option A tabs and add Collect as tab 1.

### 2.3 Readiness model (drives Setup mode)

| # | Step | Done when (server) | Blocked by | Fix action |
|---|---|---|---|---|
| 1 | School & currency | `configuration_verified_at` set and `currency` present | — | Currency modal (pre-filled timezone/address from `/admin/setup`; only missing fields shown) |
| 2 | Academic year | current `academic_years` row exists | — | Link to `/academics` (no year is created here) |
| 3 | Numbering | `finance_policy` for current year, currency matches | 1, 2 | Fee setup → Numbering |
| 4 | Fee types | ≥1 non-archived `fee_groups` row | 1 | Fee setup → Fee types (suggestion checklist, none pre-checked) |
| 5 | First fee plan | ≥1 active plan, **excluding opening-balance structures** | 3, 4 | Fee plan builder |

Optional (Operate-mode badges, not blockers): gateway connected, WhatsApp sender draft present, ≥1 fee-reminder consent.

API (new): `GET /api/admin/fees/readiness` → one `db.batch` of COUNT/EXISTS reads, `Cache-Control: no-store`:
```json
{ "data": {
  "academicYear": {"id": "…", "label": "2026-27"} | null,
  "currency": "INR" | null,
  "steps": [{"key":"currency","status":"done|todo|blocked","blockedBy":[],"count":null}, …],
  "optional": {"gateway":"not_connected|test_required|connected","whatsappSender":true,"consentGrants":0},
  "policyLocked": false
}}
```
No values of secrets or env vars — booleans only.

### 2.4 Journeys (screen-by-screen)

**J1 — First setup (empty Rajesh school; the empty-state acceptance journey)**
1. Land on Fees → Setup guide, step 1 expanded. KPI strip hidden.
2. "Set currency" → modal shows only missing fields (timezone/address pre-filled if saved) → save → step 1 ✓, step 3/4 unblock, toast "Currency saved. Next: numbering."
3. Step 2 already ✓ if a year exists; otherwise "Create the academic year in Academics →" (no auto-create).
4. Numbering → "Are you continuing an existing invoice/receipt sequence?" Yes → enter next unused numbers (required). No → next numbers default 1 shown explicitly. Live preview `INV/26-27/00001`. Confirm modal repeats samples; note it locks at first invoice.
5. Fee types → suggestions list (Tuition, Admission, Exam, Transport, Hostel, Annual, Library, Laboratory, Extracurricular, Miscellaneous), **none checked**, plus "Add a custom fee type".
6. First fee plan → builder drawer: Who (explicit "All classes" toggle vs class chips / quick groups) → What (head + amount rows, optional flag) → When (start, due) → live total → **Save & preview assignment**.
7. Assignment drawer: "142 students · 568 fee-head invoices · ₹21,30,000" (real values only), first-invoice lock warning with sample number, student list, **Confirm & generate**.
8. Readiness complete → page switches to Operate mode, Collect tab.

**J2 — Daily collection (cashier, parent waiting)** — Stream C's flow
Find student (remote search: name / admission no / parent mobile; never auto-select) → identity strip → open dues → amount received (default = selected balance, editable) → method + reference when non-cash → review "Record ₹2,000 and create receipt" → receipt (print / PDF / next student). Timeout: "Payment status is not confirmed yet. Check status" — reconcile by idempotency key before retry.

**J3 — Corrections**: Receipts → row → Reverse / Adjust → original vs replacement side by side → reason → confirm. Requires F-01 fixed.

**J4 — Payment link from an invoice**: invoice row "Send link" opens the link drawer **in place** (no tab switch), pre-selected invoice; if gateway not connected, the drawer explains and links to configure.

**J5 — Reminders**: consent coverage card first → "Review reminders" drawer → server dry-run (eligible/skipped by reason) → confirm only if eligible > 0 (server enforces too, F-07).

**J6 — New academic year**: readiness resets steps 3 and 5 for the new year. "Copy last year's plans as drafts" (new, optional, explicit selection, amounts editable, nothing activated automatically).

**J7 — Mid-year migration**: Fee setup → Opening balances. One student at a time now; later a CSV preview→confirm importer (bounded batch, row-level errors). Opening balances never appear as assignable plans (F-02).

### 2.5 Page states contract (every panel)

| State | Render |
|---|---|
| loading (first) | skeleton in that panel only |
| failed | "Could not load {panel}." + Retry; other panels unaffected; never ₹0 |
| empty + not ready | blocker text + fix CTA |
| empty + ready | empty illustration + primary create CTA |
| populated | data; stale data keeps "Last refreshed hh:mm" after a failed refresh |

### 2.6 Copy, language, accessibility

- Centralize strings in `src/i18n/fees.ts` (Stream C started it); Hindi, Tamil, Urdu entries; no string concatenation for sentences with amounts.
- RTL: directional icons mirror under `html[dir='rtl']`.
- Money right-aligned, `Intl` with `en-IN` grouping; currency in headers.
- Status never color-only; keyboard path through J2 with visible focus; drawers trap focus and return it.

---

## 3. Architecture changes

### 3.1 Backend (`workers/api`)

| ID | Change | Files | Notes |
|---|---|---|---|
| B-1 | Fix adjust INSERT (add `school_id`) + regression test | `fee-parity-management.ts:124`, new spec | Compare with Stream C's version first; take whichever is correct and tested. |
| B-2 | Mark opening-balance structures (`kind='opening_balance'`, additive migration, default `'standard'`) ; exclude from `GET structures`, readiness, assignment preview/confirm (422 `OPENING_BALANCE_NOT_ASSIGNABLE`) | new migration `0041_fee_structure_kind.sql`, `fee-parity-management.ts`, `fee-plan-management.ts` | Backfill: rows whose group is `Migration & Arrears` and `plan_id IS NULL`. Verify against a genuine snapshot before remote apply. |
| B-3 | `manual-balance`: add `workflowYearGuard`, reject future `paidOn`, separate `paidOn` from `dueDate` | `fee-parity-management.ts:98` | Contract: add optional `paidOn`; default = school-local today, never `dueDate`. |
| B-4 | `GET /api/admin/fees/readiness` (§2.3) | new `fee-readiness.ts`, `index.ts` | ~9 reads in one batch; replaces 4–5 first-paint GETs. |
| B-5 | `PATCH /api/admin/school/currency` `{currency, version?}` reusing the existing cross-module currency guard | `school-management.ts` | Lets the quick modal send currency alone. Alternative: keep PUT and pre-fill. |
| B-6 | Server-side reminder guard: if dry-run eligible = 0 → 409 `NO_ELIGIBLE_REMINDERS`, no rows written | `fee-reminders.ts:234` | F-07 |
| B-7 | School-timezone "today" helper for overdue, summary, payment date checks | `fee-parity-management.ts:130`, `fee-management.ts` | Use `school_configuration.timezone`. |
| B-8 | Encrypt gateway secrets (AES-GCM, key from Worker secret `FEE_SECRET_KEY`); migrate on next credential save; refuse self-test if key missing | `fee-payments.ts`, `context.ts` | Free (WebCrypto). Needs owner to create the secret (D6). |
| B-9 | Student search endpoint for pickers (`GET /api/admin/fees/students?q=&page=`), or reuse Stream C's counter search | `fee-management.ts` / `fee-counter.ts` (C) | F-06 |
| B-10 | Fee type edit/archive (`PUT/DELETE /fees/groups/:id`, version) — archive blocked if used by an active plan | `fee-management.ts` | `archived_at` column exists. |
| B-11 | Plan line editing while **no invoice exists** for the plan; otherwise "Duplicate as new plan" | `fee-plan-management.ts` | Never rewrites issued invoices. |
| B-12 | Assignment preview `summaryOnly=1` + paginated students | `fee-plan-management.ts:91` | Avoid returning 5,000 rows to the drawer. |
| B-13 | (Later) multi-invoice payment allocation with one receipt | new command, migration | Gated by owner decisions on allocation policy (D7). |

### 3.2 Frontend (`apps/portal/source`)

Target module layout (aligns with Stream C):
```
src/pages/FeeLedgerPage.tsx            → thin shell: header, mode switch, tabs (≤150 lines)
src/pages/fees/useFeeReadiness.ts      → readiness hook (B-4)
src/pages/fees/useFeeData.ts           → per-panel loaders with isolated state {data,error,loading,refreshedAt}
src/pages/fees/SetupGuide.tsx          → §2.3 steps
src/pages/fees/FeeSetupDrawer.tsx      → School&year · Numbering · Fee types · Opening balances
src/pages/fees/FeeCounter.tsx          → from Stream C
src/pages/fees/InvoicesPanel.tsx       → from FeeLedgerPage.tsx:113,123-126
src/pages/fees/PlansPanel.tsx          → from FeeLedgerPage.tsx:111-112,127 + assignment drawer :141-151
src/pages/fees/ReceiptsDrawer.tsx      → from :152-154
src/components/fees/*                  → keep Stream A panels; fix F-04, F-09
src/i18n/fees.ts                       → all fee strings
```
Rules: reuse `money()`/`currencyDigits()` from `ux/format.ts` (delete `currencyAmount`); currency options come from the server or one shared constant; dirty state set by form `onValuesChange`, not click capture.

---

## 4. Agentic execution plan

### 4.1 Operating model

- **Sequential by default** (root `AGENTS.md`). One work package (WP) at a time; each ends with its checks green and an entry in `cloudflare-migration-plan/execution/STATUS.md` + `verification.md`.
- Optional parallelism only where marked ∥ and file-disjoint, each in its own git worktree; never two writers on the same file.
- Every WP prompt to a sub-agent must include: the WP block below verbatim, §0 constraints, the files to read first, and "do not touch files outside this list; report blockers instead of working around them".
- An agent **stops and reports** when: a human decision gate is unresolved, a test needs persistent records, a remote mutation (deploy, `wrangler d1 migrations apply --remote`, DNS, provider call) would be needed, or a contract shape would change.

### 4.2 Dependency graph

```
P0 Consolidate ──► P1 Finance fixes ──► P2 Readiness ──► P3 Shell & IA ──► P4 Collect ──► P7 i18n/a11y ──► P8 Validate
                         │                    │               └──► P5 Plans & types ∥ P6 Links & reminders ──┘
                         └─ hotfix of B-1 to main may ship independently (owner approval)
```

### 4.3 Phase 0 — Consolidate and checkpoint (gating, human decisions)

**WP-0.1 Inventory & checkpoint** — *agent: general-purpose, read-only + local git*
- Steps: `git fetch`; record `git status`, `git worktree list`, diffs of Streams A/B/C into `execution/fees-stream-inventory.md` (file lists, not contents of secrets). Stash nothing; create **no** commits without owner approval.
- Accept: inventory lists every fee file per stream and every overlapping path (incl. migrations 0037–0040).

**WP-0.2 Decision gate (owner)** — record answers in `decisions.md`:
- **D1 Base stream**: recommended — new branch `feature/fees-ux-consolidation` from `origin/main`; bring Stream B commits (merge `feature/finance-p0`), then Stream A's working-tree fee files on top (resolving the duplicate 0037–0039 as B's committed versions), then cherry-pick Stream C's counter. Retire B's untracked `0040_multi_head_fee_structures.sql`.
- **D2** Collect as default tab (§2.2).
- **D3** Migration numbering: keep `0040_fee_plan_builder`; confirm the remote D1 migration history before any apply.
- **D4** Fee-type suggestions unchecked; **D5** numbering "continuing sequence?" question (§1.3).
- **D6** Create Worker secret `FEE_SECRET_KEY` (owner action) for B-8.
- **D7** Payment allocation, concessions approval, cheque acceptance, installment practice — needed only for P4 later slice and B-13.
- **D8** Whether the certificate-designer work stays on its own branch (recommended: yes; move fee files off it).

**WP-0.3 Build the consolidation branch** — *agent: general-purpose, local git only*
- Pre: D1, D8 answered.
- Steps: create branch; merge B; port A's fee files (checking each against B for the same path); port C's `pages/fees/*`, `fee-counter.ts`, tests; resolve `FeeLedgerPage.tsx` by taking A as base and wiring C's Collect tab; leave certificate files out.
- Verify: `npm --workspace=workers/api run typecheck`; `npm --prefix apps/portal/source run build`; `npx vitest run` for all fee specs (A: 61 checks reported; C: counter specs).
- Accept: one branch, all fee tests green, no duplicate migration numbers (`ls migrations | cut -c1-4 | uniq -d` empty), certificate files untouched.

### 4.4 Phase 1 — Finance correctness (before UX)

**WP-1.1 F-01 adjust INSERT** — *backend agent*
- Read: `fee-parity-management.ts:96-128`, Stream C's version, `fee-parity.spec.ts`.
- Do: B-1; add spec that compiles the batch against the empty in-memory schema and asserts 16 values, reversal + replacement rows, receipt numbers +2, invoice status recompute.
- Accept: new spec fails on old SQL, passes on fixed. Optional hotfix PR to `main` (owner approval).

**WP-1.2 F-02 opening-balance isolation** — *backend agent*
- Do: B-2 migration (additive column + backfill), exclusions in list/readiness/preview/confirm, error code, spec using empty schema with pure values.
- UI: `PlansPanel` hides them; Opening balances section lists them separately (read-only).
- Accept: preview/confirm on an opening-balance structure → 422; structures list excludes it; setup step 5 unaffected by it.
- Record in `data-map.csv`: backfill rule and reconciliation query for genuine data.

**WP-1.3 F-03 manual-balance guards** — B-3 + spec (future date rejected, year guard).

**WP-1.4 F-07, F-08** — B-6, B-7 + specs.

**WP-1.5 F-05 secrets** — B-8. Blocked until D6. Spec: stored value ≠ plaintext; self-test decrypts; missing key → explicit 503 `FEE_SECRET_KEY_MISSING`.

### 4.5 Phase 2 — Readiness

**WP-2.1 Readiness endpoint** — B-4. Spec over empty schema: every step `todo`/`blocked` with correct `blockedBy`; flips per inserted prerequisite (inserted inside the in-memory test only). Record reads/request in `free-budget.md`.

**WP-2.2 Currency-only write** — B-5 (or decision to keep PUT with prefill). Spec: blocked when invoices exist in another currency.

**WP-2.3 `useFeeReadiness` + `SetupGuide`** — *frontend agent*
- Do: hook, 5-step guide, mode switch (Setup ↔ Operate), toasts naming the next step, steps reflect server only.
- Tests (jsdom, mocked API): each step's blocked/todo/done rendering; no write on open; mode switch when all done.

### 4.6 Phase 3 — Shell & IA

**WP-3.1 Decompose `FeeLedgerPage.tsx`** into §3.2 modules — pure refactor, no behavior change; existing 7 page tests stay green before any new behavior.
**WP-3.2 Isolated panel loading** (F-10): `useFeeData` per panel; failed/empty/stale states (§2.5); remove the global 7-GET `Promise.allSettled`.
**WP-3.3 Fee setup drawer** with deep links `?setup=numbering|types|year|opening`; `?tab=policy|groups|structures` aliases.
**WP-3.4 Fixes**: F-04 (gateway card shows error + Retry), F-09 (dirty via `onValuesChange`), F-11 (reuse `money`).
- Accept: build passes; old URLs land on the right place; no panel shows ₹0 on failure (test with mocked 500).

### 4.7 Phase 4 — Collect (daily flow)

**WP-4.1** Integrate Stream C counter as the Collect tab; remote search (B-9) also used by invoice, opening-balance and link pickers (F-06).
**WP-4.2** Review/receipt/next-student; timeout reconciliation by idempotency key.
**WP-4.3** (Gated by D7) multi-invoice allocation B-13 — separate PR, additive migration, atomicity + concurrency specs.
- Accept: keyboard-only J2 path in jsdom; no auto-selected student; retry never double-posts (spec replays the same key).

### 4.8 Phase 5 — Fee plans & types ∥ Phase 6

**WP-5.1** Builder "Who pays?" explicit **All classes** toggle (empty selection is not "all"); keep quick groups; warn on overlapping plan periods for the same head.
**WP-5.2** B-10 fee type edit/archive UI. **WP-5.3** B-11 edit lines (no invoices) / duplicate plan. **WP-5.4** B-12 summary preview + paginated list. **WP-5.5** J6 "copy last year's plans as drafts" (explicit selection, drafts only).

### 4.9 Phase 6 — Payment links & reminders ∥ Phase 5

**WP-6.1** "Send link" opens the link drawer in place (J4).
**WP-6.2** Reminders drawer uses server dry-run as the only gate; disabled-reason tooltips name the exact missing piece (sender draft / consent / open dues / provider).
**WP-6.3** Gateway card states: Not connected → Credentials saved, test required → Connected; webhook URL shows "needs primary domain" when null.

### 4.10 Phase 7 — Language, accessibility, responsive

**WP-7.1** Move every fee string to `i18n/fees.ts`; hi/ta/ur translations reviewed by a speaker (record reviewer in `verification.md`; machine translation is not a pass).
**WP-7.2** RTL mirroring for directional icons; Hindi label-expansion check at 375 px.
**WP-7.3** a11y: focus order in drawers, labelled filters, non-color statuses, `aria-live` for save results. Run axe in jsdom for each panel.

### 4.11 Phase 8 — Validation & release

| Check | Command / method | Pass requires |
|---|---|---|
| Types | `npm --workspace=workers/api run typecheck`; `npx tsc --noEmit -p apps/portal/source` | 0 errors |
| Unit/integration | `npx vitest run` (all fee specs) | all green, counts recorded |
| Build | `npm --prefix apps/portal/source run build` | passes; fee chunk sizes recorded |
| Migrations | apply 0001→latest to empty local D1 | clean; no seed rows |
| J1 empty-state (Rajesh) | browser, real empty school + real admin | **blocked** until owner supplies admin identity and authorizes |
| J2–J7 with records | browser on authorized genuine snapshot | **blocked** until snapshot authorized |
| Contract | portal endpoints for apps unchanged | diff of response keys = additive only |
| Free budget | requests per first paint, D1 reads/writes per action | recorded in `free-budget.md` |
| Remote apply / deploy | owner-run, after D3 history check | never by an agent without explicit approval |

---

## 5. Sub-agent prompt template

```
You are executing WP-<id> of docs/fees-ux-agentic-plan-2026-11-19.md.
Read first: /Volumes/Cricial 500/education-platforms/AGENTS.md, the plan §0, §1.4, and the WP block.
Files you may change: <list>. Do not edit other files.
Do: <steps from WP>.
Tests: pure boundary values, mocked I/O or empty in-memory schema only. No persistent records.
Stop and report if: a decision gate is open, a remote mutation would be needed, a contract shape would change,
or a test needs genuine records.
Report: files changed, commands run with results, anything blocked and why. Do not mark blocked work as passed.
```

---

## 6. Success measures (to be measured, not assumed)

| Measure | Target | How |
|---|---|---|
| First setup on an empty school | completed without leaving the Fees page except to create an academic year | observed session, J1 |
| Practiced single-student cash collection | ≤ 45 s excluding cash exchange (counter review target, to be validated) | observed sessions |
| Wrong-student / wrong-amount errors | 0 uncorrected | session review |
| Duplicate collections after retry | 0 | replay specs + session |
| First-paint requests on Fees | ≤ 4 (from ~10) | network log |
| Failed panel showing ₹0 | never | mocked-500 tests |

---

## 7. Risk register

| Risk | Mitigation |
|---|---|
| Three streams diverge further | P0 first; freeze fee edits in B and C until consolidation lands |
| Duplicate migration 0040 applied remotely | D3 history check; agents never run remote apply |
| F-02 backfill misclassifies a real structure | Backfill rule reviewed against genuine snapshot; reversible (column only) |
| Currency change after invoices | Existing cross-module guard; quick modal surfaces its 409 message |
| Reminder quota burn | B-6 server guard; drain limit unchanged |
| Translation quality | human reviewer gate in WP-7.1 |

---

## 8. Not in scope until decided

Multi-invoice receipts (B-13), concession approval workflow, cheque clearing lifecycle, refunds/advances, cashier role, bulk WhatsApp consent import, CSV opening-balance importer, additional payment providers, installments generator in the builder. Each needs an owner decision (D7) and its own WP before implementation.
