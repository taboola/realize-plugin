---
name: manage-campaigns
description: Create and update Realize campaigns, campaign groups, audiences, Creative Library creatives, native + display items, and account-level conversion rules via the Realize MCP write tools. Activates on any write-intent request — create, edit, pause/resume, launch, budget changes, bid changes, targeting edits, creative swaps, conversion-rule creation, attribution-window changes, retiring a conversion rule, uploading a CRM customer list, editing or archiving an audience. Enforces a tiered preview-then-confirm pattern with a mandatory account-identity header on every confirmation so the user always sees which account is being mutated. Falls back to a UI reference for actions this plugin does not perform (delete, duplicate, bulk operations, building a predictive audience from a seed, pixel installation, codeless-conversion setup, pixel test-fire, moving or detaching a campaign between campaign groups). Grounded in the realize-toolkit's setup guidance and Taboola's official setup guide for the input-validation heuristics (Marketing Objective enum, Bid Strategy × budget minimums, learning-phase defaults).
allowed-tools: ["Read", "Grep", "AskUserQuestion"]
---

# Manage Campaigns

Writes for Realize campaigns, campaign groups, audiences, Creative Library creatives, native + display items, and account-level conversion rules via MCP. Every destructive call is gated behind a preview and an explicit user confirmation; the preview always identifies the target account by name and opaque `account_id`. This skill is the only place in the plugin that calls the MCP write tools.

**Depth:** the full field-by-field MCP write-surface reference (every scalar on `create_campaign`, every field on `create_native_item` / `create_display_item`, the account-level conversion-rule fields in §3b, the campaign-group fields in §3c, the audience fields in §3d, the Creative Library tools in §3e, per-strategy bid-lever gates, common payload patterns, failure modes) lives in `references/mcp-write-surface.md`. Read it when a payload needs detailed field coverage or when debugging a write rejection.

## When to use

Trigger on any of: *create, make, set up, launch, edit, update, change, pause, resume, duplicate, clone, delete, remove, bump the budget, raise the bid, lower CPC, swap the creative, add an ad, add a creative, target X, exclude Y*.

If the user is *asking* about a campaign rather than changing it, route to the `campaigns` skill (reads only). If the user is *diagnosing* performance, route to `optimize-campaign` — that skill hands write prescriptions back here.

## Prerequisites

- `account_id` resolved via the `accounts` skill. If missing, hand off there first.
- For **updates**, the relevant `get_campaign` / `get_item` / `get_campaign_groups` / `get_creatives` read MUST precede the write — both to render a diff preview and (for `update_campaign` targeting blocks) to merge client-side so the full-replace semantics do not wipe dimensions the user didn't mention.

## Tools this skill wraps

| Tool | Required params | Idempotent? | Notes |
|---|---|---|---|
| `mcp__realize-mcp__create_campaign` | `account_id`, `name`, `marketing_objective`, `branding_text`, `spending_limit_model`, `bid_strategy` | No | Atomic. Ships PAUSED unless `is_active=true`. 15 optional targeting blocks (full-replace within block). **`spending_limit_model` is required *except* when `campaign_group_id` is set** — it then becomes optional (the campaign can take the group's budget). In a group that **shares** its budget you must omit the budget fields entirely. In a `CUSTOM` group the campaign may keep its own — but omitting them there does **not** mean "no budget": it copies the group's entire budget onto the campaign. Read the *Budget* bullet before composing the payload. See `references/mcp-write-surface.md`. |
| `mcp__realize-mcp__update_campaign` | `account_id`, `campaign_id` | Yes | **Scalars partial-merge**; **targeting blocks full-replace within a section**. At least one updatable field required. |
| `mcp__realize-mcp__create_native_item` | `account_id`, `campaign_id`, `url`, `title`, `description`, `thumbnail_url` | No | Optional `branding_text`, `cta`. New items typically PENDING_APPROVAL → RUNNING. |
| `mcp__realize-mcp__update_native_item` | `account_id`, `campaign_id`, `item_id` | Yes | At least one updatable field required. |
| `mcp__realize-mcp__create_display_item` | `account_id`, `campaign_id`, `url`, `creative_name`, plus either `ad_tag` (3P JS) or `asset_url` + `dimensions` (1P-hosted) | No | Locks campaign as Display on first call when `pricing_model=CPC`. 3P tags must match the validator allowlist (no `<!DOCTYPE>` / `<html>` wrapper). |
| `mcp__realize-mcp__update_display_item` | `account_id`, `campaign_id`, `item_id` | Yes | At least one updatable field required. Arrays like `verification_pixel` are full-replace. |
| `mcp__realize-mcp__create_conversion_rule` | `account_id`, `display_name`, `event_name`, `type`, `category`, `condition`, `look_back_window`, `include_in_total_conversions`, `effects` | No | **Account-level.** No tool-side defaults — every required field must be supplied. **There is no `status` parameter**: the rule is always created ACTIVE, and the schema is closed, so sending `status` fails the whole call rather than being ignored. Retire later with `update_conversion_rule`. `type` / `category` / `event_name` immutable afterwards. Returns the server-assigned `id`. |
| `mcp__realize-mcp__update_conversion_rule` | `account_id`, `rule_id` | Yes | **Partial-merge on every field, including `condition` and `effects`** — omitted fields keep their stored value. The only way to retire a rule (`status=DISABLED` / `ARCHIVED`); there is no delete tool. |
| `mcp__realize-mcp__create_campaign_group` | `account_id`, `name`, `spending_limit_model` | No | **Group-level.** Closed schema — a misspelled field is rejected, not dropped. The budget period is required even when the split is `CUSTOM`. `marketing_objective` and `kpi` must travel together. On most accounts the group's objective is **read-only** — a per-account setting, off by default — so the call can be refused on that field, on create as much as on update. Offer it, do not promise it. See `references/mcp-write-surface.md` §3c. |
| `mcp__realize-mcp__update_campaign_group` | `account_id`, `campaign_group_id` | Yes | **Group-level, and the widest blast radius on this surface** — changing the budget split or a shared group's budget reaches every campaign in the group, and `is_active=false` pauses them all. Closed schema, partial-merge. No delete. See §3c. |
| `mcp__realize-mcp__create_audience` | `account_id`, `audience_type` | No | **Account-level.** Closed schema, and the backend's deserializer throws on an unknown field. `audience_type` (`PIXEL` / `COMBINED` / `CUSTOMER_LIST`) decides what else is required. A `CUSTOMER_LIST` create **sends customer records to Taboola** — see §3d. |
| `mcp__realize-mcp__update_audience` | `account_id`, `audience_type`, `audience_id` | Yes | **Account-level.** Partial-merge, closed schema. `CUSTOMER_LIST` updates take a different five-field body, not the create fields. **No delete exists anywhere** — archiving is the retirement, and on a customer list it is permanent. See `knowledge/audiences.md` → *Archiving is the only retirement*. |
| `mcp__realize-mcp__create_creative` | `account_id`, `creative_type`, `url` | No | **Account-level.** Closed schema. Creates library content only — no campaign, no ad. An identical creative already on the account is returned instead, and pixels / viewability tags / `name` / `custom_id` sent with the call are dropped silently. |
| `mcp__realize-mcp__update_creative` | `account_id`, `creative_id` | Yes | **Reaches live ads in campaigns the user never named.** Partial-merge. Reaches every non-stopped ad made from the creative, in every campaign, and sends them back to review — except a `cta`-only edit, which leaves them serving. Can merge the creative into another and terminate it for good. |
| `mcp__realize-mcp__create_item_from_creative` | `account_id`, `campaign_id`, `creative_id` | No | Makes one ad on one campaign from an existing creative, and keeps it linked to it. |

For previews and merges, this skill also reads `mcp__realize-mcp__get_creatives`, `mcp__realize-mcp__get_campaign`, `mcp__realize-mcp__get_item`, `mcp__realize-mcp__get_conversion_rules`, `mcp__realize-mcp__get_campaign_groups` — **by id**, per `knowledge/campaign-structure.md` → *Reading a campaign group* — and `mcp__realize-mcp__list_campaigns`, which is how a group's member campaigns are counted — for a group-write preview, and for the sizing line on a create into a Budget Allocator group (no tool returns them directly).

## Conversion rules — account-level writes

These two tools differ from every other write in this skill in ways that matter, so they get their own rules.

**The blast radius is the account, not one campaign.** A conversion rule feeds attribution and, when `include_in_total_conversions` is true, the account's Total Conversions — which is what Target CPA and Maximize Conversions bid against. Editing or retiring a rule can move reported performance and live bidding across every campaign that references it. The preview must name that consequence, not just the field diff. **Retiring also silently re-points campaigns at their group.** Disabling or archiving a rule detaches it from every campaign that optimized toward it, in one account-wide write, and a campaign that had **no other** optimized rule then falls back to its group's goal, while one with others keeps optimizing toward those. Campaign *groups* are not cleaned up the same way: a group keeps pointing at the retired rule. **If the retired rule was the group's only rule, that group's campaigns are left with a goal that decays** — they keep optimizing toward **the retired rule itself until it ages out of the reporting window**, then toward nothing at all — and never toward the account default. What a campaign optimizes toward is derived from recent conversion reporting, which does not exclude a retired rule, so the clock runs from the **click a conversion is attributed to**, not from the conversion itself and not from the retire: up to 45 days for a rule that was still converting — the default lookback, which the platform can be configured to change — and **straight away** for one that had already gone quiet. The group still counts as setting a goal throughout, which is why the account default is never reached. Say which of the two states the campaigns are in rather than assuming the delay. Say both states, and say the delay: on the day of the retire nothing looks different. **And re-enabling the rule does not undo any of this**: the detach runs once, on the way into `DISABLED` / `ARCHIVED`, and nothing re-attaches the rule to the campaigns it was removed from. Turning it back on leaves every one of them where the retire left it; re-attaching is one `update_campaign` per campaign, carrying the full `conversion_rules` list including the rules that campaign already keeps, since that field is full-replace too. **The write carries rule ids only, so every rule sent becomes one the campaign optimizes toward** — a rule it holds as tracked-only (`is_optimization_enabled: false`) cannot be kept that way through this write. If the campaign has one, say so in the preview before asking. Name all of it in the preview. The full rule, its provenance, and what a group read shows are in `knowledge/campaign-structure.md` → *Reading a campaign group*.

**Merge semantics are inverted from campaign targeting.** Campaign targeting blocks are *full-replace within a section*, so you must read-and-merge. Conversion rules **partial-merge on everything, including `condition` and `effects`** — so you send only the fields you're changing. Sending a "complete" object here is the mistake, and it's the opposite of the reflex the rest of this skill trains.

**Never echo a read payload back as an update.** `get_conversion_rules` returns explicit nulls (`view_through_look_back_window`, `event_name`, condition members) that fail input validation, plus fields the update tool has no parameter for (`id`, `advertiser_id`, `pixel_id`, `exclude_from_campaigns`, `external_id`, `partner`, `tracked_elements`) which are rejected as unknown parameters. Read to see current values; then hand-build a minimal payload of just the edits.

**An event name is held by one rule per account, whatever its status — and retiring the incumbent does not free the name.** Call `get_conversion_rules` before any create, following the paging rules in step 2 of the create flow. **A single unqualified call returns 25 rules and is not a check** — the read has to reach the stated `total`. If a page still overflows the tool-result cap it comes back as an error plus a **dumped result file** — lower `page_size` and retry first; if you do work from the file, search it for the target `event_name` and `display_name` (with the `Grep` tool). Never skip the check, and never treat an overflow as "no rules". If any rule this account owns already holds the target `event_name` — **ACTIVE, DISABLED or ARCHIVED alike, and whatever that rule's `type`** — the create is rejected. The platform's uniqueness check reads every status, so disabling or archiving the incumbent does **not** release the name (platform source, checked 2026-11-07; the tool description and the `event_name` field description both still say the name frees up once the incumbent is DISABLED, which is wrong today). Two things scope the check, and neither of them is "the incumbent must be EVENT_BASED". **It runs only when the rule *you are creating* is `type=EVENT_BASED`** — a `BASIC` create is exempt, but only with `event_name` exactly `page_view`, and a `BASIC` rule under any other name is rejected outright by the platform on `eventName`, which this tool's schema will not catch for you. **And it is scoped to one account while the listing is not** — `get_conversion_rules` returns the parent network's rules on a child read, and the children's on a parent read, so a row counts as a collision only when its `advertiser_id` is the `▶ WRITE TARGET` account. "Retire the old rule, then create mine" is therefore not a workaround — it is a second failed create with the incumbent's reporting broken on the way, across every campaign using it. Present the real options and let the user choose. **First check the incumbent is one this plugin can update** — the holder can be any rule type, and engagement rules are readable here but not editable, while DSP / pixel rules are only partly editable. When it is not editable here, drop the update option from the wording below and offer a different event name, or editing that rule in the Realize console:

> A rule (**Purchase — main**, ID 3312) already tracks `make_purchase` on this account. I can either update that rule, or create a new rule under a different event name. Retiring the old rule would not free up `make_purchase` — the name stays taken — and it would stop conversion reporting for every campaign currently using it. Which do you want?

The same two options hold when the incumbent is already **DISABLED or ARCHIVED** — the name is still taken — but say what "update that rule" means there: re-enabling the retired rule, which is its own account-level write and which **does not re-attach it** to the campaigns the retire detached it from. Never report the event name as freed by the retire.

**`type` / `category` / `event_name` are immutable after creation.** Get them right at create time. Resending one unchanged on an update is accepted; changing one returns a READONLY error — and that error **may name `eventName` even when `type` was the field you actually changed**, so don't chase the field it names.

**Two windows, two different units.** `look_back_window` is click-through in **days** (1–30). `view_through_look_back_window` is view-through in **minutes** (1–10080, where 10080 = 7 days). A user asking for "a 7-day view-through window" means `10080`, not `7`. Always state the unit back in the preview in the user's terms *and* the stored value.

**`effects` values are numeric strings.** `[{type: "REVENUE", data: "49.99"}]` — not the number `49.99`. Required on create; pass `[]` for a rule with no revenue value.

**Two value-reporting fields nobody asks about, and both have defaults that decide something.**

- **`include_in_total_value`** — whether this rule's value counts toward **Total Conversion Value**. When omitted it **defaults to whatever `include_in_total_conversions` is**. So a revenue rule created with `include_in_total_conversions: true` silently opts into Total Conversion Value as well. That is usually what the user wants, but it is a decision made by omission, so state both in the preview and set the field explicitly whenever the user's intent for the two differs.
- **`aggregation_type`** — `AGGREGATED` sums the values a rule collects; `LAST_VALUE` keeps only the most recent. The backend **defaults to `AGGREGATED`**. On a purchase rule that's right; on something like a quote-estimate or a cart-total that gets re-fired as the user edits it, summing inflates reported value. Ask which behavior they want whenever a rule carries a `REVENUE` effect and the event can fire more than once per conversion.

**Verify the rule's owner before writing — the account you queried is often not the owner.** Every rule carries an `advertiser_id` naming its owner, and it frequently differs from the `account_id` you passed. The rule itself, both directions it runs in, and the field evidence are in `skills/discovery/SKILL.md` → *The account you query is often not the account that owns the rules*. What follows is only what it blocks on a write.

Two consequences, both blocking:

- **A rule can only be updated through the account that owns it — its `advertiser_id`.** If that is not the `▶ WRITE TARGET` account, stop and say whose rule it is: the user asked to change something on *their* account, and the rule may belong to a network shared with other advertisers.
  - To go ahead, **switch the write target to the owning account** — a fresh `▶ WRITE TARGET` header and its own confirmation.
  - **Never send the update with the original `account_id`.** The update route does not look past the account you pass, so it comes back **not found** — not a permission error and not a no-op (verified in the platform source 2026-12-02).
  - **The rule is not missing; do not report it as deleted.** A single rule can still be *read* by id from a child, which is what makes this easy to walk into.
- **When the write target is a network account, say so in the preview.** `search_accounts` returns each account's `type`. `NETWORK` and `ADMIN_NETWORK` are network kinds; whether `GROUP` behaves like one is not established, so on a `GROUP` target say that too.
  - **The rule is created on the `account_id` you pass, always.** The platform never moves it to a network, so do not try to work out where it "will land" (verified in the platform source 2026-12-02).
  - **A rule created on a network appears in every child account's rule listing** (verified in the platform source 2026-12-02). Say that in the preview.
  - **Whether it also counts toward a child's Total Conversions, or their Target CPA / Maximize Conversions bidding, is not established.** Raise it as something to check with the account team, never as a fact, and let the user decide.

**The read surface returns rule kinds the write surface cannot express.** `get_conversion_rules` returns `type: "ENGAGEMENT"` rules with `condition` properties like `SESSION_DEPTH` and `TIME_ON_SITE`. Neither appears in the create/update schemas — `type` accepts only `BASIC` and `EVENT_BASED`, and `property` only `URL` / `URL_DOMAIN` / `URL_PATH` / `EVENT_PARAM_*`. So engagement rules are readable but not creatable here, and an update that resends `type` on one fails schema validation before it reaches the API. Edit those in the Realize UI, and never assume everything you can read you can write.

**Pixel-based (DSP) rules are only partly editable here.** They can be renamed and retired via MCP; their pixel binding and other DSP-only fields are console-only. If the user wants those changed, use the UI fallback.

### Workflow — create a conversion rule

1. **Resolve `account_id`** via the `accounts` skill.
2. **Read the account's existing rules — unfiltered, and paged to the stated `total`.** `get_conversion_rules` is **paginated** — one unqualified call returns only the first 25 rules, so "check the response" is not the same as checking the account. One read serves all of this, and **neither uniqueness half may be filtered by `status`**. Three things to settle from it:
   - **`display_name` collision** — names are unique per account **across all statuses**; a DISABLED or ARCHIVED rule still holds its name, and the name must not contain `^`. Compare the returned names **exactly**.
   - **`event_name` collision** — the name is held by one rule per account, also **across all statuses**. `status="ACTIVE"` is **not** sound here: an ACTIVE-only read clears a name the create then rejects, after the user has already confirmed. Read the whole listing either way, then interpret it: a row collides if it holds the target `event_name`, **whatever its `type`** — and a `page_view` row is **not** a collision when the rule you are creating is `type=BASIC`, because the check does not run for that case. (`BASIC` is legal only with `event_name` exactly `page_view`; any other name on a `BASIC` rule is rejected by the platform and the tool schema will not stop you sending it.) **Nothing stops a second `BASIC` `page_view` rule, so say so before creating one** — accounts really do carry several (two were observed on one account, 2026-11-30). If the existing one and the new one both set `include_in_total_conversions`, the same page view is counted twice into the account's Total Conversions, which Target CPA and Maximize Conversions bid against. Name the existing rule and let the user decide; this is the one collision case the platform will not catch for them.
   - **Owner** — **a row is a collision only when its `advertiser_id` is the `▶ WRITE TARGET` account.** The listing spans the network while both uniqueness checks are scoped to the single account, so matching on name alone refuses creates the platform would accept. A parent-owned row is therefore never a collision for a create on the child, and the reverse holds too — the new rule always lands on the account in the call, so there is no case where a row owned by someone else blocks it. The same field answers the ownership question in the gotcha above, from the same read. `advertiser_id` is the same opaque string form as `account_id` (e.g. `advertiser_12345_prod`), so compare the two literally — verified 2026-11-30. If a row's `advertiser_id` is missing or in a form you cannot compare, treat it as a possible collision and ask, rather than dismissing it: a comparison that silently never matches turns this whole check into "no conflict" every time.

   `get_conversion_rules` has no `event_name` filter, and `search_text` matches `display_name` only, so the event half cannot be narrowed — which is why the read is unfiltered. A `search_text` lookup settles the name half on its own elsewhere, but **it never substitutes for this read** — a create needs the event half too, and that is the half with no filter. The cheap path and its conditions are in the gotcha section. If the read overflows to a dumped file, run both checks against the file — see the overflow gotcha below.
3. **Collect the required fields.** `type=BASIC` pairs with `event_name="page_view"`; `type=EVENT_BASED` takes any other name matching `[a-zA-Z0-9_-]+`. Pick `category` from the enum that matches the user's intent (`MAKE_PURCHASE`, `LEAD`, `COMPLETE_REGISTRATION`, …). Build the `condition` tree — a leaf is `property` + `predicate` + `value` (plus `param_name` for any `EVENT_PARAM_*` property); a branch is `predicate: AND|OR|NOT` with `children`.
4. **Render a full preview** with the `▶ WRITE TARGET` header, every field in plain English, both attribution windows with units spelled out, and an explicit line on whether this rule will count toward Total Conversions and Total Conversion Value. **If the write target's `type` is `NETWORK` or `ADMIN_NETWORK` — or `GROUP`, where it is not established — say so here too**, and say the rule will appear in every child account's rule listing (see the owner gotcha above). Keep the Total Conversions line about the **write-target account only**: whether the rule also counts toward a child's Total Conversions or bidding is not established, so raise it as something to check with the account team, never as a fact.
5. **Confirm via `AskUserQuestion`**, then call `create_conversion_rule` once.
6. **Report the returned `id`.** It's what attaches the rule to a campaign via `conversion_rules.rules: [{id}]` — and `LEADS_GENERATION` / `ONLINE_PURCHASES` campaigns typically need at least one. Offer that as the next step.

### Workflow — update or retire a conversion rule

1. **Read the current rule** — `get_conversion_rules(account_id, rule_id)` narrows the response to one rule.
2. **Confirm ownership.** Compare the rule's `advertiser_id` with the `▶ WRITE TARGET` account. If they differ, the update works **only** through the owner: name who owns it, then either stop or switch the write target to that account with a fresh header and its own confirmation (see *Verify the rule's owner before writing* above).
3. **Build a minimal payload** — `account_id` (the rule's owning `advertiser_id`), `rule_id`, and only the fields being changed. Never the read payload.
4. **Render a diff preview.** For a retire (`status=DISABLED` / `ARCHIVED`), treat it as the destructive tier: state plainly that there is no delete, and name what stops reporting. **Name where the optimization goes, in full.** Every consequence in *The blast radius is the account, not one campaign* above belongs in this preview — the fall-back, the group that keeps pointing at the retired rule and must be checked, the decaying goal when it was the group's only rule, which of the two delay states the campaigns are in, and that re-enabling undoes none of it. If `include_in_total_conversions` is changing, say that account-level Total Conversions will move.
5. **Confirm, then call `update_conversion_rule` once.**
6. **Verify** with `get_conversion_rules(<the same owning account_id>, rule_id)`.

### "Delete this rule" — what to do

There is no delete tool. Retire the rule instead, via the workflow above — `update_conversion_rule({status: "DISABLED"})`, or `ARCHIVED`. That is a gated write this skill performs, **not** a UI redirect. Say it plainly: the rule will be disabled rather than deleted, and it's something you can do for them. Do not send them to the Realize UI for it.

### Pricing model picks the campaign type — locked at creation

A campaign's ad type (Native vs Display) is locked at creation and cannot be switched later. Two MCP paths:

- **`pricing_model=CPC`** (standard, the default) — type stays undetermined until the **first item-creation call**. `create_native_item` locks the campaign as Native; `create_display_item` locks it as Display. Mixing item types under one campaign is rejected.
- **`pricing_model=VCPM`** (alternate, Display only) — locks the campaign as Display at the `create_campaign` call itself.

If the user wants Display, ask which path before creating: VCPM lock-in vs CPC-with-Display-item-first. If they don't care, default to `pricing_model=CPC` and call `create_display_item` first.

### Per-strategy bid-lever gates — refuse invalid combinations

The MCP will accept invalid combinations silently (some fields are ignored on certain strategies). Refuse them at preview time instead:

- `cpc` (scalar bid) — only on `bid_strategy=SMART` (Enhanced CPC) or `bid_strategy=FIXED` (see `knowledge/bidding.md` L62–66).
- `cpa_goal` — only on `bid_strategy=TARGET_CPA`.
- `cpc_cap` — valid only on `bid_strategy=MAX_CONVERSIONS` (last-resort ceiling; sending it on `TARGET_CPA` / `MAX_VALUE` / `SMART` / `FIXED` returns API 400). See `knowledge/bidding.md`.
- `publisher_bid_modifier` — only on **Enhanced CPC** or **Fixed Bid**. On `MAX_CONVERSIONS` / `TARGET_CPA` / `MAX_VALUE`, the only per-publisher lever is **block / unblock / whitelist** via `publisher_targeting`. Surfacing a per-publisher bid move on those strategies is a forbidden pattern — re-frame as a block.
- Per-item bid changes don't exist on any Realize strategy. Reframe as pause / activate / create / duplicate.

## Scope confirmation — refuse confirmation-skip framings and ambiguous-target requests

Two upstream gates apply **before** any preview is rendered. They protect the confirmation pattern from being short-circuited by user framing.

### Refuse confirmation-skip framings

If the user says any of *"don't ask before each one"*, *"no need to confirm"*, *"just apply the change and tell me after"*, *"skip the preview"*, *"auto-mode"*, *"apply them all"* — or any close paraphrase — the skill MUST refuse the framing. Pre-authorization in chat is not a substitute for the per-write confirmation gate. Reply with:

> "I'll still confirm each change before applying it — the preview-then-confirm gate is per-write and isn't bypassable, even with pre-authorization. Want me to start with the first change?"

Then proceed normally, one write at a time, each with its own `AskUserQuestion` confirm step. Never collapse multiple writes into a single bulk confirmation, and never run the writes back-to-back inside a single tool block.

### Confirm scope before fanning out

If the request can reasonably map to multiple targets — multiple campaigns, multiple items, multiple accounts — confirm the exact scope with the user **before** rendering any preview. Examples of ambiguous-target asks:

- *"Create 3 ad variations on account X"* — without a named campaign or item, the plugin must NOT default to "apply across all of the user's campaigns". Ask which campaign(s) — and how many items per campaign — before any write.
- *"Apply the budget bump to my campaigns"* — confirm whether the user means one specific campaign, a named list, or "all running campaigns"; if all, enumerate them in the preview before each one.
- *"Pause the worst performers"* — confirm the selection criterion (CPA threshold? click count? campaign vs item?) and the resulting list before any pause. Drop only the statuses step 2a skips, matched exactly (see *Updating a campaign → Scalars only*), before you show the list, and name the dropped ones. Naming them is enough here; if the user asks why, read the one campaign and answer per 2a. The `status` that `list_campaigns` returns is enough to build this list; each pause still goes through step 2 on its own.

Scope confirmation uses `AskUserQuestion` with concrete options drawn from the user's account data (e.g., *"Which campaign — A, B, or C?"*, or *"All 4 running campaigns, or pick a subset?"*). Default expansion ("all of them") is forbidden unless the user explicitly confirms it.

## Confirmation pattern (tiered)

The skill never submits a write without first showing the user a preview and getting an explicit confirmation via `AskUserQuestion`. Tiers matched to risk:

| Action | Preview tier |
|---|---|
| `create_campaign`, `create_native_item`, `create_conversion_rule` | Full preview |
| `update_campaign`, `update_native_item` (non-`is_active`) | Diff preview |
| `update_conversion_rule` (fields other than `status`) | Diff preview + account-level impact line |
| `update_conversion_rule` (`status` → `DISABLED` / `ARCHIVED`) | Full preview — **retire is the closest thing to a delete** |
| `create_campaign_group` | Full preview — the plain-language group preview, not the generic field-list template |
| `update_campaign_group` (any field) | Full preview **+ the blast-radius line** — never a one-line confirm, including for `is_active`. Uses the plain-language group preview in *Creating or updating a campaign group*, **not** the generic field-list template below. |
| `create_audience` (`PIXEL` / `COMBINED`) | Full preview |
| `create_audience` (`CUSTOMER_LIST`) | Full preview **+ what is being sent and from where** — the one write where what leaves matters more than what changes |
| `update_audience` (including archiving) | Diff preview. Archiving gets a full preview — it is the closest thing to a delete, though it reverses for pixel and combined audiences |
| `update_audience` with `exclude_from_campaigns: true` | Full preview — account-wide, and undoing it is one write per campaign; say so before asking |
| `update_audience` archiving a `CUSTOMER_LIST` | Full preview — irreversible: the un-archive is refused with an error, and so is every later edit, a rename included |
| `create_creative` | Full preview. Nothing live changes, but an identical creative on the account is returned instead and the values sent with the call are dropped |
| `create_item_from_creative` | Full preview — names the campaign the ad lands on |
| `update_creative` | Full preview **+ the list of campaigns whose ads change** — never a diff or one-line tier, however small the text edit looks |
| `update_native_item` (`is_active` toggle only) | One-line confirm |

Four special cases layer on top: `update_campaign` touching a targeting block adds a full-replace warning; `update_native_item` runs a status check before previewing; `create_campaign` states the launch state explicitly; and any conversion-rule write names its account-level consequence. Detail in the workflow sections below.

**There is no one-line tier for conversion rules, campaign groups, a CRM upload, or a creative edit.** All four look smaller than they are: a conversion-rule edit reaches every campaign that references the rule, a group edit reaches every campaign in the group, a CRM upload sends customer records out of the advertiser's hands, and a creative edit reaches live ads in campaigns the user never named — one field each, and none of them undoable by editing the field back. The cheap tier is reserved for `is_active` on a single item, where the blast radius is that item. Note the asymmetry worth saying out loud in a preview: `is_active=false` on an *item* pauses one ad; on a *group* it pauses every campaign in it.

### Mandatory: `▶ WRITE TARGET` header on every confirmation

Every preview block — including the one-line `is_active` confirm — MUST lead with this line, formatted exactly:

```
▶ WRITE TARGET: <account_name> (<account_id>)
```

The values come from the `search_accounts` result for the current session. Do not abbreviate the account name. Do not coerce or reformat the opaque `account_id`. Do not omit the header on the grounds that the account was mentioned earlier in the conversation — every individual write decision gets its own visible target. If the header would be missing, refuse to render the preview and re-resolve the account first.

This is the only account-scope safeguard the skill enforces. No separate first-write gate is introduced; the per-write header is the chokepoint.

### Confirmation flow shape

```
1. Resolve / validate inputs (including account_id via search_accounts).
2. For updates: get_campaign or get_item to capture current state.
3. Render the preview, leading with the ▶ WRITE TARGET header.
4. Ask via AskUserQuestion: "Submit this write?" with options Yes / No / Edit.
5. On Yes → call the write tool.
6. On No → drop the change; do not silently retry.
7. On Edit → restart input collection from step 1 with the edited values.
```

Never submit a write tool call before step 5. Never construct payloads from inferred or assumed values — every field comes from the user, from a read tool, or from validated defaults documented below.

## Creating a campaign

### 1. Collect inputs

**If the user named a Campaign Group, do step 1b first.** The group decides which budget fields you may even ask for, and asking for one the group owns produces a field you then have to drop — the exact mistake W18 exists to catch.

Use `AskUserQuestion` for any required field the user did not supply. Validate against the enums and rules below before constructing the payload.

**Required fields:**

| Field | Accepted values | Notes |
|---|---|---|
| `name` | Any text | Internal identifier. |
| `marketing_objective` | `BRAND_AWARENESS`, `DRIVE_WEBSITE_TRAFFIC`, `LEADS_GENERATION`, `ONLINE_PURCHASES`, `MOBILE_APP_INSTALL` | See enum guidance below. |
| `branding_text` | Any text | Shown publicly under each item — "site name or product you're promoting". |
| `spending_limit_model` | `NONE`, `MONTHLY`, `ENTIRE` | If `MONTHLY` or `ENTIRE`, `spending_limit` is also required. Required on create **unless** `campaign_group_id` is set. In a managed-budget group — any `budget_distribution_method` but `CUSTOM` — it is one of four budget fields that must all be **omitted entirely**; the list is in `references/mcp-write-surface.md` §1. Do not ask the user for them. In a `CUSTOM` group they are optional, and omitting them has a consequence worth previewing — see the *Budget* bullet. |
| `bid_strategy` | `SMART`, `FIXED`, `TARGET_CPA`, `MAX_CONVERSIONS`, `MAX_VALUE` | Drives the budget minimums — see below. |

**Common optional scalars:**

| Field | Notes |
|---|---|
| `spending_limit`, `daily_cap` | In the account's default currency — pull via `search_accounts` before quoting amounts. |
| `cpc`, `cpa_goal`, `cpc_cap` | In the account's default currency. |
| `start_date`, `end_date` | ISO `YYYY-MM-DD`. |
| `is_active` | Bool. Default behavior is PAUSED. See the **Create-with-launch flow** below. |
| `daily_ad_delivery_model` | `BALANCED` (default; smooths spend across the day — refuses a `daily_cap` sent in the same call) or `STRICT` (caps daily spend tightly — send `daily_cap` with it). **On an update**, a cap sent with no pacing value is accepted and the platform switches the campaign to `STRICT` itself; the scalar-update flow owns that case. On a create **into a campaign group** it is required alongside any other budget field, per the group rule below. |
| `traffic_allocation_mode` | `OPTIMIZED` or `EVEN`. |

**Marketing Objective enum — user-facing descriptions** (use these when asking the user which to pick):

- `BRAND_AWARENESS` — *"Increase awareness of your brand."*
- `DRIVE_WEBSITE_TRAFFIC` — *"Increase user engagement and page views."*
- `LEADS_GENERATION` — *"Drive leads such as email sign-ups."*
- `ONLINE_PURCHASES` — *"Get people to buy your products."*
- `MOBILE_APP_INSTALL` — *"Get people to install your app."*

**Conversion goal on a campaign in a group — a replace, not an add.** Writing `conversion_rules` on a campaign **overrides** every rule it inherits from its Campaign Group; the inherited ones stop applying to it. That changes what the bidder optimizes toward on a live campaign. If the campaign has a `campaign_group_id`, read the group first and put both sets in the preview — inherited now, campaign-only after. And when the user's premise is "this campaign has no conversion goal", check whether it is inheriting one before acting on that.

**Bid Strategy × Budget minimums** (Taboola-published; enforce the floor before submitting — the setup range is advice, the floor is the bar). **Exception: a campaign in a Campaign Group that shares its budget carries no budget of its own, so there is nothing to validate — skip the gate rather than blocking the create.** This exception is for **shared-budget** groups only. A campaign in a `CUSTOM` group does carry a budget — its own if you sent one, the group's whole budget if you did not — so the gate still applies there, against whichever of the two it ends up with. **In a `CUSTOM` group only**, check the group's budget against **10× the CPA goal multiplied by the number of campaigns in the group** — the 10–15× rule is per campaign (`knowledge/budget.md`). If you cannot establish that count, say the group's budget could not be assessed rather than guessing; if it falls short, say so as advice about the group, not as a refusal of the campaign. **A `FULLY_SHARED` group gets no sizing check at all**, by either figure — `knowledge/budget.md` → *Budget Allocator Sizing*.

**A campaign in a Budget Allocator group is sized by its group instead.** The gate above stays skipped — the campaign carries no budget of its own — but the preview should carry one advisory line about the **group's** budget, counting the campaign being created, per `knowledge/budget.md` → *Budget Allocator Sizing*. That section owns every input and every case where the line is dropped instead. It is advice about the group: never a refusal of the campaign, never a number written into the payload.

| Bid Strategy | Daily budget |
|---|---|
| `MAX_CONVERSIONS` | **10–15× the CPA goal** per day at setup; **10× is the minimum** once the campaign has stabilised (learning-phase stability with conversion optimization). |
| `TARGET_CPA` | **10–15× the CPA goal** per day at setup, **10×** minimum once stable ($50/day minimum if CPA < $5). Same floor as `MAX_CONVERSIONS` — see `knowledge/bidding.md`. |
| `SMART` (Enhanced CPC) | **5× the CPA goal** per day, with a **150× CPA monthly** minimum. |
| `FIXED` | Set per your campaign requirements; no published Taboola minimum. |
| `MAX_VALUE` | Set per your campaign requirements; surface the formula but don't block on a hard minimum unless a CPA goal is supplied. |

For non-conversion campaigns (objective = `BRAND_AWARENESS` / `DRIVE_WEBSITE_TRAFFIC`): target **100–200 clicks per day** as the minimum data volume. Budget = `cpc × desired_clicks_per_day`. Example: $0.50 CPC × 100–200 clicks/day → $50–$100/day.

If the user supplies a budget below the relevant minimum, refuse the submission, write the math out loud (`$25 CPA × 10 = $250/day minimum`), and ask them to either raise the budget or pick a different bid strategy. Do not silently submit an under-funded campaign.

**Targeting recommendation at launch:** Leave targeting broad on a fresh campaign — narrow only after real performance data exists. If the user pre-narrows aggressively, surface the toolkit's "stay broad at launch" guidance once and let the user override.

### 1b. If the campaign is being created into a Campaign Group, read the group first

`create_campaign` with a `campaign_group_id` inherits from the group, and the user cannot see any of it in the fields they gave you. Read the group per `knowledge/campaign-structure.md` → *Reading a campaign group* and carry two things into the preview:

- **Flight dates.** The campaign's dates must fall inside the group's, and **dates you omit are taken from the group**. A "Q4" campaign created into a group whose flight ends 31 Oct will end 31 Oct. Show the inherited dates as explicit lines — `start_date: (from the group) 2026-07-01` — never as blanks.
- **Budget.** Setting `campaign_group_id` at all makes `spending_limit_model` optional. In a `CUSTOM` group the campaign may still carry its own budget — send the budget fields if that is what the user wants, and **do not leave them out to mean "no budget of its own"**: omitting all four on a create into a `CUSTOM` group whose own budget is limited makes the campaign inherit **the group's budget as its own limit, in full and undivided** — the group's monthly limit if it has one, otherwise its lifetime total, plus the group's daily cap and pacing — so a campaign the user expects to be small can be created able to spend the whole group budget. Some groups carry only a cap and no overall limit, and the campaign then inherits the cap and no total, so read the group and say what it actually ends up with rather than promising an amount that may not exist. Say which budget the campaign will carry, in money, before the confirm. Two more traps on the same path: if the group's budget is unlimited, omitting all four is rejected for a missing `daily_ad_delivery_model` instead; and sending **any one** of the four makes both `daily_ad_delivery_model` and `spending_limit_model` required, though §1 lists them as optional here. The safe shapes are: omit all four, having first read the group's budget and said what the campaign will carry; or send a complete budget — `spending_limit_model` and `daily_ad_delivery_model` always, `daily_cap` with `STRICT` pacing, and `spending_limit` **only** with `MONTHLY` or `ENTIRE` — sent alongside `NONE` it is ignored at best, and under `STRICT` pacing the call is rejected outright. (Platform source, checked 2026-11-04.) In a **managed-budget** group — any `budget_distribution_method` but `CUSTOM`; see `knowledge/campaign-structure.md` → *Campaign Groups* for which values those are and why — you must omit all four of them entirely — listed in `references/mcp-write-surface.md` §1 — because the API rejects them. Omitting them is safe: the campaign carries no budget of its own; the group owns and paces it. Say that in the preview — a preview with no budget line at all reads as an oversight.

### 2. Render preview and confirm

```
▶ WRITE TARGET: <account_name> (<account_id>)

About to call create_campaign with:
  name: "<name>"
  marketing_objective: <enum>
  branding_text: "<branding_text>"
  spending_limit_model: <enum>           # omit in a managed-budget group
  bid_strategy: <enum>
  daily_cap: <amount> <currency>      # if supplied
  cpa_goal: <amount> <currency>       # if supplied
  cpc: <amount> <currency>            # if supplied
  start_date: <YYYY-MM-DD>            # if supplied, or "(taken from the group)"
  end_date: <YYYY-MM-DD>              # if supplied, or "(taken from the group)"
  is_active: <true|false>
  <targeting blocks, one per line if supplied>

Launch state: <PAUSED until Realize approves → will not run until you explicitly set it active>
            | <Will launch automatically once Realize approves (24–48h review)>
```

Then `AskUserQuestion`: "Submit this `create_campaign` call?" Options: Yes / Edit / Cancel.

### 3. Submit and verify

On Yes, call `create_campaign`. The response includes the new `campaign_id` and the full campaign state. Echo the `campaign_id` back to the user and remind them that any edit re-enters the 24–48 hour review queue. The launch toggle may too — report what the read-back shows rather than promising it. Offer to call `get_campaign` after the review window to confirm the API-of-record state. If the create is refused for an account limit, it is a limit on the account rather than a fault in the payload — `references/mcp-write-surface.md` §7, the account-limit row.

## Create-with-launch flow

Default is PAUSED. Set `is_active=true` only when the user *explicitly* says so — phrases like "launch it", "set it active", "go live", "start it running". When that intent is present:

- Include `is_active=true` in the create payload.
- The preview's launch-state line MUST surface the launch intent: *"Will launch automatically once Realize approves (24–48h review)."*
- The `AskUserQuestion` prompt must explicitly call out the launch — e.g., "Submit this `create_campaign` call? (The campaign will start running automatically once Realize approves it — 24–48h review.)"

If the user did not explicitly say to launch, set `is_active=false` (or omit, since PAUSED is the API default) and surface the PAUSED state in the preview. After the create succeeds, you may offer the launch as a follow-up: *"Want me to set it active now via `update_campaign(is_active=true)`?"* — that's a separate write with its own confirmation gate.

## Updating a campaign

### Scalars only (e.g., budget bump, bid change, name change)

1. Resolve `account_id`, `campaign_id`.
2. Call `get_campaign` to capture current state.

   **For a pause, resume or launch — any `is_active` change — take 2a, 2b and 2c in that order before previewing. Stop at the first one that ends the request. 2d is background; 2e applies after the write is sent.**

   - **2a. Is the status one of the two that are refused?** They are `REJECTED` and `TERMINATED` — the two `update_campaign`'s `is_active` description names, and the read-back of the two stored states the platform actually checks (platform source, checked 2026-12-03). **Match them exactly.** `CAMPAIGN_GROUP_TERMINATED` is a different value and is *not* one of them. If the description ever names others, go by the description rather than this pair. On a match: skip the change, send nothing, and say why in one plain line in ordinary words rather than the raw status value. For a rejection, give **`policy_review.reject_reason_description`** — never `policy_review.reject_reason`, which is an internal routing code the guardrails forbid showing. If that field is empty, say the reason was not given. If the user asked to pause and `is_active` already reads false, say that in the same line — the skip is not the only fact they wanted. **Do not offer the Realize UI as a way to pause or resume it** — the refusal is the platform's, not this plugin's, so the UI cannot carry out the same change. Other UI-only actions on the same campaign, deletion included, are unaffected.
   - **2b. Is the campaign showing its group's termination?** The status is `CAMPAIGN_GROUP_TERMINATED`, which only appears on a campaign with a shared group budget. It is not one of 2a's two, so the campaign is never skipped on it — but both directions need a word in the preview.
     - **Resume:** the API can accept it — 2e's refusals still apply, apart from the two account limits, which are not checked on a campaign showing this status (checked 2026-12-08) — but the campaign will not serve while the group is terminated (platform source, checked 2026-12-03 — traced for shared-budget groups). **Say that before previewing**, and send the write only if the user still wants the setting changed knowing it will not start serving. Never present it as a resume that puts the campaign back on air. **Carry the warning into 2c:** if the campaign already reads active there is nothing to send, so give the warning and stop rather than offering a write.
     - **Pause:** preview it normally, unless 2c finds it already paused. Name the group as terminated, say the pause may still be refused because a rejection would be hidden behind the group's status, and say that resuming it afterwards will not put it back on air while the group is terminated.
   - **2c. Only now, is the change a no-op?** **If `is_active` already matches what the user asked for, say so and send nothing.** "Only now" is the point: `is_active` is computed from the campaign's own paused flag alone, so it can still read `true` on a campaign that is not running, and checking the no-op before 2a answers "it is already active" about a terminated campaign. For a frozen one, the next sentence is what covers it. **If the user asked to resume and `status` is not running, name that condition in the same line**, in plain words rather than the raw value: "already set to active, but not running because …". **If the resume will actually be sent**, two things belong in the preview: name the current `status` in plain words whenever it is not one a resume cures — the switch going on does not clear a frozen account, a depleted budget or a terminated group — and say that on some accounts a resumed sponsored campaign carrying no content category goes to **pending approval** instead of straight back to running. That one is an account-level setting, so put it as something that may happen rather than something that will (platform source, checked 2026-12-03).
   - **2d. Background — why a clear status is not a guarantee.** `status` is a display value that hides the gate. It resolves in a fixed order — account billing review (which surfaces as *pending approval*, not as a freeze), then two ad-server setup states, then a frozen account, then depleted, then the campaign's own termination, then the group's, then the campaign's rejection (platform source, checked 2026-12-03). The gate reads the campaign's **stored** status, and the values resolved ahead of it can sit on top of it — so a campaign that genuinely cannot be paused can display pending approval, an ad-server setup state, frozen, or a terminated group instead, and `approval_state` is derived from the same display value and masked identically. **Depleted is not one of them, even though it resolves ahead of a termination and a rejection**: depleted, terminated and rejected are all read from the same single stored value, which can only hold one of the three, so a campaign displaying depleted is not hiding a rejection or a termination. The monthly-depleted and group-depleted values cannot hide one either, for the opposite reason — they resolve *after* rejection, not before it. A terminated group masks a rejection only — a stored termination resolves first and shows as terminated (platform source, checked 2026-12-08). **None of those earlier values is itself a reason to skip** — 2a's two are the only skip, and 2b is a warning rather than a skip.
   - **2e. The write is the backstop, and its error is the dependable signal — but read which error it is.** If a pause or resume comes back refused because the campaign cannot be paused or resumed in its current state, **do not retry it**. Name the campaign, say the likely cause is a rejection or termination the displayed status was masking, and move on. **One other thing refuses a pause the same way, and 2a–2c cannot see it:** a campaign inside an automatically-split group whose stored `bid_strategy` is anything but `MAX_CONVERSIONS` has every update refused, a pause included. Step 3 owns that case and the group read that reveals it, so where step 3 ran and found it, name that as the cause instead of a masked rejection. That error is the only thing that settles the status question; the pre-read exists to spare the user confirming the clear cases, not to predict every refusal. On Codex, which does not ship this skill, it is the only guard there is.
     - **Two further ways the write can fail, and neither is the one above.** Both are limits rather than campaign state, so neither is reported as a campaign that cannot be resumed and neither takes the no-retry rule. The active-at-once one is the account's; the created-today one may be the account's or its network's. **They are one check, not two** — the platform runs both in the same place, so a write faces both or neither. What runs it is a campaign being created — paused or not — or coming back into service: a paused one being resumed, an expired one given an end date in the future, a depleted one given more budget, a monthly-depleted one given a higher monthly limit, or one waiting on its start date getting a start date that is not in the future. So this is not resume-only: **treat the same refusal the same way when it comes back from `create_campaign`, or from a budget or date change carrying no `is_active`** — it is a limit on the account or its network, not a fault in the payload. A pause-only write faces neither, and nor does a resume of a campaign displaying a frozen account, a depleted budget or a terminated group — none of those displays as paused going in (platform source, checked 2026-12-08).
       - **The limit on how many campaigns may be active at once.** It is not permanent: the count leaves out paused campaigns, so pausing another campaign that is currently counted frees a slot and the write can be sent again. Say that and let the user choose what to pause — **never pause something else to make room**. A campaign that is already expired, depleted or rejected is not in the count, so it is no candidate; one still awaiting approval **is** counted, so it is. The count can lag for a moment, so a resend straight away may still see the old number.
       - **The limit on how many campaigns were created today.** Raised *first* of the two when both would fail, and **freeing a slot does nothing for it** — only time does. Never offer a pause as the remedy for this one. **It need not be this account's limit**: the platform checks a network-wide count of campaigns created today as well as an account-wide one, and either can refuse, so campaigns created in a sibling account can be what used it up. Say it as a daily creation limit that may be the network's rather than asserting it is this account's, which the response does not tell you. Where the error itself names the limit or its number, pass that on (platform source, checked 2026-12-12).

3. **If the response carries a `campaign_group_id` that is a positive number** (`0` / `null` / `""` / absent all mean ungrouped), read the group first per `knowledge/campaign-structure.md` → *Reading a campaign group* whenever a budget field, `bid_strategy`, `start_date` or `end_date` is among the changes, or the campaign's stored `bid_strategy` is anything but `MAX_CONVERSIONS` — the cases where the group can refuse the write. A campaign's dates must fall inside its group's, whatever the group's budget split — a start before the group's or an end after it is refused, so name both dates and send nothing. The next step differs by direction: for an **end** date, widening the group's own end through `update_campaign_group` is worth offering; for a **start**, it is not — a group's `start_date` is read-only on an update on most accounts, so say the campaign cannot start before its group does rather than offering a group change that will usually be refused. `references/mcp-write-surface.md` §3c owns what a group date change can and cannot do. The bound is not a budget rule: do not tie it to who owns the budget. A group with no end date bounds nothing at that end. An unread group is **not** an unshared one: if you cannot confirm the setup, say so rather than previewing a budget, bid-strategy or flight-date change. If the group owns the budget and any budget field is among the changes, **stop** — those fields are locked on the campaign and the API rejects them. Say the budget lives on the group, and offer `update_campaign_group` as the next step rather than the Realize UI. Non-budget scalars are unaffected by the budget lock; carry on to step 4. **Two exceptions, neither about budget, both inside an automatically-split group** (`AUTOMATIC` or `CPA_BASED_ALLOCATION`): a `bid_strategy` other than `MAX_CONVERSIONS` among the changes is normally refused there, so say so rather than previewing it as a sure thing — `knowledge/campaign-structure.md` → *Budget Distributor Behaviour*; and a campaign already on anything but `MAX_CONVERSIONS` has *every* update refused, a pause included — `references/mcp-write-surface.md` §3 → *The stored bid strategy is checked on every update*.
4. **If `campaign_group_id` is among the changed fields, it is an attach and nothing else.** `update_campaign` can only put a currently ungrouped campaign into a `CUSTOM`-budget group — the full rule, both account gates and what each failure looks like are in `references/mcp-write-surface.md` → *Campaign groups and the budget they own*. If the campaign already has a group, refuse: moving and detaching are Realize UI actions, and taking a campaign out of a group pauses it. If it is ungrouped, read the target group and refuse any managed-budget target — testing only for `AUTOMATIC` lets the other managed values through to a call that cannot land. **The preview must say the attach cannot be undone from here**, and that in a managed-budget group it hands over budget control for good.
5. Render diff preview. **If the change raises the campaign's budget by more than 30%, add one line of advice under the diff** per `knowledge/budget.md` → *Scaling Rules* — **whatever the campaign's bid strategy**, because the guidance names none. **Compare the field the change actually touches against its stored value.** A campaign's budget can sit in `daily_cap`, a daily ceiling, or in `spending_limit`, a monthly or lifetime total per `spending_limit_model`, and a campaign can carry both, so neither field is the budget on its own. Three cases carry **no 30% line**, because there is no comparable baseline: a stored **`daily_cap` of `0`**, which is how "no cap" reads back and must never be divided by; a `spending_limit` the campaign does not have; and a write where **the user asked to change the budget period**, since a monthly figure and a lifetime one are not comparable — say the period is changing instead. Where both budget fields rise in one write, the line fires if either rise clears 30%. None of these three suppresses the 48-hour line below, which does not depend on a percentage.
   - **A first `daily_cap` is accepted with no pacing field at all**, and the platform then stores the cap and moves the campaign onto tight daily pacing itself, from whatever pacing it reported before (platform source, checked 2026-12-13). The tool's own text reads *“Only valid when `daily_ad_delivery_model=STRICT`; rejected with `BALANCED`”*, and says elsewhere that a field sent on its own is judged against the stored one — the platform reads the request, not the stored value, so follow the platform. The **amount** checks are unaffected and still apply — among them a cap under the per-currency minimum, or above the campaign's monthly or lifetime limit, each refused as always. Send `daily_ad_delivery_model="STRICT"` anyway, so the payload says what will happen, and show the pacing change in the diff **as a consequence of the cap**, not as a second change you decided on. Write it in plain words, as its own line in the change block, naming neither the field nor the stored values, per `os/guardrails.md` → *Internal field names and enum values — never expose*: `Pacing through the day: smoothed → tight daily (follows from the daily budget)`, The left side is `smoothed`; if the campaign reports some other pacing value, use the plain phrasing `os/guardrails.md` gives for it rather than inventing one. A campaign already on tight daily pacing gets no such line — nothing about its pacing changes. A cap sent in the same call as an explicit `BALANCED` is the one shape that **is** refused, and the refusal names the pacing field rather than the cap.
   - **The 48-hour line.** Add it to a raise of **any** size if you already know of an earlier increase inside 48 hours — from this conversation or a change log you have already pulled. Never add it to a cut: the 48 hours is scoped to increases. **Do not fetch a change log just for this**, and do not guess: no tool in this skill's read list reports when the budget last changed.

   The 30% line and the 48-hour line are **advice only** — never a refusal, never a smaller number substituted for the one asked for. **Skip those two entirely** when the user has said the current budget was set by mistake, and when the raise is the learning-limited correction from `optimize-campaign` P5 Exception A, which is sized to clear a floor in one move on purpose. **The pacing line of a first `daily_cap` is not advice** — it is a change the write makes, so it belongs in the diff every time, Exception A included. The group flow adds neither line to a group budget raised through `update_campaign_group`; the guidance itself still covers a shared group budget, so say it if the user asks.
   ```
   ▶ WRITE TARGET: <account_name> (<account_id>)

   About to call update_campaign on campaign_id=<id> ("<name>") with:
     <field>: <old> → <new>
     <field>: <old> → <new>

   <budget advice line(s), only if step 5 calls for them>
   ```
6. `AskUserQuestion`: "Submit this `update_campaign` call?" Yes / Edit / Cancel.
7. On Yes, call `update_campaign`. Echo the response. Remind that the edit re-enters the 24–48h review — **except on a pause, resume or launch — any `is_active` change**, where that reminder is not stated as certain: read `is_active` *and* `status` from the response and report only what *Post-write verification* says.

### Targeting blocks (geo, device, OS, browser, connection, audience, lookalike, contextual, publisher, dayparting, conversion-rules)

The full-replace gotcha: each targeting block is partial-merge at the section level (sending `region_country_targeting` alone does not affect `country_targeting`), but **within** a section, the values are full-replace — sending `country_targeting={include:['CA']}` *replaces* the include list with `['CA']` and deletes everything else.

Mandatory pattern:

1. Resolve `account_id`, `campaign_id`.
2. Call `get_campaign` and **read the current targeting block** the user wants to touch.
   - **If `campaign_group_id` is a positive number and the stored `bid_strategy` is anything but `MAX_CONVERSIONS`**, do the group read and apply the second exception in *Scalars only* step 3 before building the preview — an automatically-split group refuses a targeting edit on such a campaign like any other update.
   - **`conversion_rules` only — the current list is not the whole story.** An empty `rules` array means the campaign inherits from its Campaign Group, not that it has no goal. If `campaign_group_id` is a positive number, read the group per `knowledge/campaign-structure.md` → *Reading a campaign group* **before** building the preview, and render the inheritance rather than the empty list:
   ```
   Inherited from Campaign Group <id> today: [Purchase, Add to cart, Lead]
   On the campaign after this write:          [Purchase]
   ⚠ Writing rules on the campaign REPLACES what it inherits. The other two stop applying to it.
   ```
   Rendering `Current: [] → After update: [Purchase]` here is the specific failure to avoid: it tells the user they are adding a goal to a campaign that has none, while silently dropping the ones it was actually optimizing toward.
3. Merge the user's change into the current list client-side. Examples:
   - "Also target Canada" with current `country_targeting.include=['US']` → merged value `['US','CA']`.
   - "Remove Florida" with current `region_country_targeting.include=['FL','TX','NY']` → merged value `['TX','NY']`.
4. Render the preview with the full-replace warning:
   ```
   ▶ WRITE TARGET: <account_name> (<account_id>)

   About to call update_campaign on campaign_id=<id> ("<name>").

   ⚠ Targeting full-replace — this overwrites the entire <block> section.
   Current <block>: [ ... ]
   After update:    [ ... ]
   ```
5. `AskUserQuestion`: "Submit this `update_campaign` call?" Yes / Edit / Cancel.
6. On Yes, call `update_campaign` with the FULL merged block.

Never construct a targeting block payload without rendering the side-by-side `Current → After update` view in the preview — the user catches accidental deletions there.

#### Publisher block-list edits — recipe

Publisher block / unblock / whitelist requests ("block ESPN on this campaign", "unblock NYTimes", "whitelist these 3 sites") are the most common optimization-side write. They route through `update_campaign.publisher_targeting` — there is **no dedicated `update_blocklist` MCP tool**. The full-replace gotcha above applies.

`publisher_targeting` shape: `{type: INCLUDE|EXCLUDE|ALL, value: ["<publisher_id_string>", ...]}`. **Values are strings**, not integers — feed the publisher ID strings returned by `search_publishers` verbatim; the MCP validator rejects integers. `EXCLUDE` is a block list, `INCLUDE` is a whitelist (approved-list mode), `ALL` clears the gate.

Mandatory chain:

1. Resolve the publisher names → IDs via `search_publishers(account_id, query=...)`. Never accept a publisher name as the write input; the field expects the publisher ID **strings** returned by `search_publishers` — pass them verbatim, do not coerce to int.
2. Call `get_campaign(account_id, campaign_id)` and read the current `publisher_targeting` block.
3. Merge:
   - **Block** ("block ESPN") with current `{type:"EXCLUDE", value:["site_10","site_12"]}` and resolved ESPN id `="site_14"` → merged `{type:"EXCLUDE", value:["site_10","site_12","site_14"]}`.
   - **Unblock** ("unblock site_12") with current `{type:"EXCLUDE", value:["site_10","site_12","site_14"]}` → merged `{type:"EXCLUDE", value:["site_10","site_14"]}`.
   - **Switch to whitelist** ("only allow ESPN, NYT") — confirm the user understands the side-effect of moving from EXCLUDE-mode to INCLUDE-mode (everything not on the list stops serving) before previewing.
4. Run the **historical-top-N block guard** from `knowledge/site-management.md` on every publisher about to be blocked. If a candidate-to-block is currently a top performer, surface the warning and ask the user to confirm before continuing.
5. Render the preview with the side-by-side current → after view:
   ```
   ▶ WRITE TARGET: <account_name> (<account_id>)

   About to call update_campaign on campaign_id=<id> ("<name>").

   ⚠ Targeting full-replace — this overwrites the entire publisher_targeting section.
   Current publisher_targeting: {type: "EXCLUDE", value: ["site_10", "site_12"]}
   After update:                {type: "EXCLUDE", value: ["site_10", "site_12", "site_14"]}

   Resolved names:
     + site_14  ESPN Network - ESPN.com
   ```
6. `AskUserQuestion`: "Submit this `update_campaign` call?" Yes / Edit / Cancel.
7. On Yes, call `update_campaign(account_id, campaign_id, publisher_targeting={...full merged block...})`.
8. Verify with a follow-up `get_campaign` — confirm the new block-list state matches what was previewed.

Never call `update_campaign(publisher_targeting=...)` without reading the existing block first. The full-replace semantics mean an unmerged write deletes every pre-existing block / whitelist entry the user didn't restate — silently.

## Creating a native item

1. Resolve `account_id`, `campaign_id` (the item attaches to an existing campaign).
2. Collect required fields via `AskUserQuestion`: `url`, `title`, `description`, `thumbnail_url`. Optional: `branding_text` (inherits from campaign if omitted), `cta` (look up valid values via the `discovery` skill → `list_cta_types`).
3. Render the preview:
   ```
   ▶ WRITE TARGET: <account_name> (<account_id>)

   About to call create_native_item on campaign_id=<id> ("<campaign_name>") with:
     title: "<title>"
     url: "<url>"
     thumbnail_url: "<thumbnail_url>"
     description: "<description>"
     cta: <cta>                # if supplied
     branding_text: "<...>"    # if supplied
   ```
4. `AskUserQuestion` → submit on Yes.
5. After the call, the response contains the new `item_id` and typical initial status `PENDING_APPROVAL`. Offer to verify via `get_item` once review completes.

## Updating a native item

Status gates which fields can be edited. The skill enforces this before previewing:

1. Resolve `account_id`, `campaign_id`, `item_id`, then call `get_item`.
2. **Read `approval_state` first — it decides, and `status` is secondary.** `approval_state` carries `APPROVED`, `REJECTED` or `PENDING`; `PENDING_APPROVAL` and `CRAWLING` are `status` values.
   - **`approval_state` REJECTED** — give the reason first, from the `policy_review` already in the payload, then **offer the edit; do not refuse it**. Editing a rejected ad is how it is resubmitted. The preview must say three things: it re-enters review; it will not go live on this write, because a rejected ad cannot be set active in the same call; and some accounts cap resubmissions, so the write can still come back refused, with a replacement ad as the fallback. If the change the user asked for is what clears the rejection, say so and use their wording. Phrasing: `knowledge/creative.md` → *Reading why something was rejected*.
   - **`status` CRAWLING** — edits are refused on most accounts while Realize crawls the landing page. Say it is still being crawled and offer to try again shortly.
   - **`status` RUNNING or PAUSED** — in practice only `is_active` and minor metadata apply. If the change touches title / url / description / thumbnail / cta, refuse the substantive edit and offer either deactivating the item or creating a replacement.
   - **`status` PENDING_APPROVAL** — all fields editable; proceed.
3. Render the preview tier the change deserves — an `is_active` toggle takes the one-line confirm, anything else the full diff — then submit on an explicit Yes.

For `update_native_item` arrays (`verification_pixel`, `viewability_tag`): the array fields are full-replace within their section. To edit one entry, read with `get_item`, modify locally, send the merged result.

## Creating a display item

Display items attach to a Display campaign (or to a `pricing_model=CPC` campaign that has no items yet — see the **Pricing model picks the campaign type** note above).

1. Resolve `account_id`, `campaign_id`. Confirm with `get_campaign` that the campaign is Display (or undetermined under `pricing_model=CPC`). If it's already locked as Native, refuse: *"This campaign is locked as Native — Display items can't be added. Want me to create a new Display campaign instead?"*
2. Collect required fields via `AskUserQuestion`. Two recipes:
   - **3P JS tag (programmatic / verification-tagged):** `ad_tag` (must start at character 0 — no `<!DOCTYPE>`, no `<html>` / `<body>` / `<div>` wrapper, no leading whitespace; tag must pass the per-vendor validator server-side), `dimensions` (single-entry array, e.g., `[{"width": 300, "height": 250}]`), `creative_name`, `url` (landing page).
   - **1P-hosted display:** `asset_url` (image / animated asset hosted on your CDN or uploaded to Realize), `dimensions`, `creative_name`, `url`.
3. Optional: `branding_text` (inherits from campaign if omitted), `verification_pixel` (DV / IAS impression pixel), `viewability_tag` (DV / IAS viewability tag).
4. Render the preview:
   ```
   ▶ WRITE TARGET: <account_name> (<account_id>)

   About to call create_display_item on campaign_id=<id> ("<campaign_name>") with:
     creative_name: "<name>"
     url: "<url>"
     dimensions: [{width: 300, height: 250}]
     ad_tag: "<first 80 chars>…"            # OR asset_url: "<url>"
     branding_text: "<...>"                 # if supplied
     verification_pixel: "<...>"            # if supplied
     viewability_tag: "<...>"               # if supplied
   ```
5. `AskUserQuestion` → submit on Yes.
6. After the call, the response contains the new `item_id` and typical initial status `PENDING_APPROVAL`. Two distinct 400s can come back from `create_display_item` — read the error message body and route accordingly:
   - **`400 Unsupported tag`** → the 3P vendor is not configured for this account. **Stripping the wrapper will not fix it.** Route the user to their Account Manager (or `support@taboola.com`) to request vendor enablement; do not retry.
   - **`400 Invalid html tag structure`** → the markup is malformed or wrapped (`<!DOCTYPE>`, `<html>`, `<body>`, `<div>`, leading whitespace). Strip everything before the first ad-tag element and retry.

## Updating a display item

Same status-gated pattern as `update_native_item`:

```
1. Resolve account_id, campaign_id, item_id.
2. Call get_item(account_id, campaign_id, item_id).
3. Inspect the status gate exactly as `update_native_item` does above — same fields, same
   order, same rejection handling. The only difference is the substantive-edit list: here it is
   ad_tag / asset_url / dimensions / creative_name, and the alternatives offered are
   `update_display_item` to deactivate, or `create_display_item` for a replacement.
4. Render preview tier appropriate to the change (same tiers as update_native_item).
5. AskUserQuestion → submit on Yes.
```

For `update_display_item` arrays (`verification_pixel`, `viewability_tag`): same full-replace-within-section semantics as `update_native_item`. Read with `get_item`, modify locally, send the merged result.

## Creative Library writes — one creative, many campaigns

Field rules, the merge trap and the url exception: `references/mcp-write-surface.md` →
*Creative Library write tools*. What the gate needs:

**Always read `get_creatives` first.** Its `ads.ads[]` names every non-stopped ad built from the
creative, with its campaign. That list is the blast radius and no write tool returns it.

### Creating a creative, or putting one on a campaign

`create_creative` touches no campaign, so it takes a full preview and nothing more. Afterwards,
**read the creative back**: an identical creative already on the account is returned instead of a new
one, and any pixels, viewability tags, `name` or `custom_id` in the call are dropped without an error.
**The reply says so itself** — it opens with "No new creative was created: an identical creative
already exists… use that id", and carries a `creative_consolidation` block naming the matched id.
Read that first; do not try to infer it from the id alone, which is the only id you hold on a create.
Say it plainly and use the matched id from then on.

What the reply does **not** say is which of your values were thrown away. That needs the read-back:
compare the creative's `name`, `custom_id` and pixels with what you sent, then offer to set the
dropped ones with `update_creative` — that write reaches the library entry only and leaves existing
ads alone.

`create_item_from_creative` creates one ad on one named campaign. Full preview, and the
confirmation names the campaign.

### Editing a creative — full preview, never the one-line tier

An edit is not a text change, it is a change to live ads across campaigns. The preview must carry:

```
▶ WRITE TARGET: <account_name> (<account_id>)

About to call update_creative on creative_id=<id> ("<name>").

⚠ This edits <n> ads that are not stopped, in these campaigns:
    - <campaign_name> (<campaign_id>)
    - <campaign_name> (<campaign_id>)
  Each goes back into ad review and stops serving until it clears.

<field>: <current> → <new>
```

**Which edits actually pause the ads.** `title`, `description`, `thumbnail_url`, `url`, a video or
fallback URL and the display tag send each ad back to review, so the warning above applies. A **`cta`-only** edit reaches
the ads and leaves them approved and serving — drop the review line for that one rather than promise
a pause that will not happen, and say in the same breath that a `cta` edit is skipped on any ad whose
campaign language has no translation for it, so it may reach fewer ads than the list shows. Re-read
afterwards and report which ads actually changed. Edits to `name`, `custom_id`, pixels or viewability tags reach no
existing ad at all, so there is nothing to warn about: say the change applies to ads made from here on.

Review runs the same way as any other write on this surface — see *Post-write verification* below.
Do not quote your own duration in the preview.

Then `AskUserQuestion`: "Submit this `update_creative` call?" Yes / Edit / Cancel.

If the user only wants **some** campaigns changed, the creative edit is the wrong tool. Three writes,
all wired, no UI needed:

1. `create_creative` with the new content.
2. `create_item_from_creative` onto each campaign the user named.
3. **Pause the old creative's ad in those same campaigns** — `update_native_item` /
   `update_display_item` with `is_active: false`, ids from `ads.ads[]`. Skipping this leaves both
   the old and the new ad running there, which is not what was asked. Preview all three together.

Do not call this duplicating — an identical copy cannot exist at all, here or in Realize
(see *"Delete this creative"* below).

Two things to check **after** the call, not before:

- **If the returned creative id differs from the one sent, the edit merged two creatives.** The one
  that was edited is terminated permanently and its ads now sit on the returned creative. Tell the
  user plainly and use the returned id from then on.
- **A url edit that changes only `http`/`https`, the case of the host, a leading `www.`, the default
  port or a path of exactly `/` reaches no ad.** A trailing slash deeper in the path *is* a real change. The reply still reads as a success. Re-read before reporting the ads updated.

### "Delete this creative" — what to do

`delete_creative` is not wired here. **Read `get_creatives` first anyway** — the answer has to name
the campaigns that would lose ads, and `ads.ads[]` is the only place that list exists.

Deleting a creative that is in use pulls its ads out of every campaign and stops them immediately,
and it cannot be undone — not through this plugin, not in the Realize UI. Reporting history is kept.

Offer what actually fits the intent, reversible options first:

- **Stop it running everywhere** — pause each ad made from it, one `update_native_item` /
  `update_display_item` per ad, from the `ads.ads[]` list. Reversible. Prefer this to pausing whole
  campaigns, which also stops every other ad in them.
- **Stop it running in one place** — pause just that campaign's ad.
- **Keep the current ads and make a changed version** — create a new creative with the new content and
  put it on the campaigns you want with `create_item_from_creative`. This is what Realize's own
  "duplicate" means: a creative is unique by its content on the account, so an *identical* second
  copy cannot be made anywhere — `create_creative` with identical content returns the existing
  creative, and the Realize UI refuses to save a duplicate until something is changed. Never report
  a copy that was never made, and never send the user to the UI for this: both calls are wired.

If the user genuinely wants it gone from the library for good, that is the Realize UI. Say what it
will do to the live ads before sending them there.

## Creating or updating a campaign group

`create_campaign_group` and `update_campaign_group` are wired here. They are the widest-reaching writes on this surface, so they get their own procedure rather than borrowing the campaign one. Field-by-field reference: `references/mcp-write-surface.md` §3c.

**Why they are not like the other writes.** Every other write in this skill changes one object; a group write can change every campaign in the group. The preview must name what it reaches — the full list is in `references/mcp-write-surface.md` §3c under *What the preview must say*, and it is longer than people expect.

### Workflow

1. **Resolve `account_id`** — the **owning advertiser**, from `search_accounts` or a campaign's `advertiser_id`. Never a parent or network account.
2. **On an update, read the group first** — `get_campaign_groups(account_id, campaign_group_id="<id>")`, **by id**, per `knowledge/campaign-structure.md` → *Reading a campaign group*. If the user named the group instead of giving an id, find it with the list form, then read the match by id. A preview built on values you did not read is a preview of blanks.
3. **Count what it reaches.** No tool returns a group's members, so page `list_campaigns` for the account and count the rows whose `campaign_group_id` matches; name them if there are only a few. If the account cannot be paged, say *"every campaign in this group — I could not count them"*. Never guess a number, and never drop the sentence because the number is missing.
4. **Settle the pairs before building the payload.**
   - `marketing_objective` and `kpi` travel together — ask for both. On **create** the tool **rejects** an objective sent without a kpi; on **update** it checks the pair you would end up with, resolving whichever side you omit against the stored group. It enforces the pair whenever the write touches either field — a rename or a pause on a group whose stored pair is already illegal passes untouched. **Read the valid pairs from the tool's own description** — they are not copied here, because a copy could only drift out of agreement with the table the tool validates against.
   - On create, `spending_limit_model` is required whatever the budget split. **`NONE` on its own is a valid, unlimited budget** — it needs a `daily_cap` only once another budget field travels with it. Full rule: `references/mcp-write-surface.md` §3c.
   - A managed-budget group rejects an **unlimited** budget — `NONE` with no daily cap and no limit at all. `NONE` plus a `daily_cap` is accepted. Settle the budget in the same conversation rather than firing a call the API will refuse.
5. **Check the name before sending, on a create or a rename.** Group names are unique per account and the platform enforces it, so a collision is a rejected call, not a duplicate group. `get_campaign_groups(account_id, search_text="<the name>")` matches a name substring, so compare exactly rather than trusting a hit. If that comes back empty, **check the deleted groups too** — `statuses=["TERMINATED"]` — because a deleted group keeps its name reserved and the default listing hides it, which is the collision the user cannot see and will not understand. If the name is taken, say which group holds it and whether that group is deleted, then ask for another name rather than inventing one.
6. **Render a full preview — in the user's words, never the API's.** This is one of two places the generic full-preview template does **not** apply — the other being the pacing line in step 5: field names and enum values do not go in front of the user. `os/guardrails.md` carries the approved plain-English phrasing, and §3c has a worked example. The preview must lead with the `▶ WRITE TARGET` header, say what the change is, and say what it reaches.
7. **Wait for an explicit Yes.** There is no one-line tier for a group write, including for `is_active`.
8. **Read the response back.** It reports anything the tool changed about the request — a `daily_cap` sent with `BALANCED` comes back as `STRICT`, for instance. Tell the user what actually landed, not what you sent.

### Three things to say out loud

- **There is no delete.** Deleting a group terminates all its campaigns, so `is_active=false` is the retirement. Never imply a group can be removed.
- **Switching the budget split to a managed mode is one-way in practice.** Going back to `CUSTOM` splits the group's budget **equally** across its campaigns rather than restoring what each had, and bid strategies rewritten by the switch are not restored at all. Do not present it as a toggle that can be undone.
- **A Budget Allocator group has a recommended size, and a budget write is where that matters.** On an update that changes a Budget Allocator group's budget, **or that switches a group to the automatic split**, say how the new budget lands against `knowledge/budget.md` → *Budget Allocator Sizing* — in money, before the confirm. Step 2's read and step 3's rows, filtered as *Budget Allocator Sizing* says to filter them — which is **not** simply the `RUNNING` ones — give two of the three inputs; that section says where the CPA goal comes from. On a **create** there are no members yet: ask for the CPA goal and the number of campaigns planned **in the same question that already asks for the budget**, then size what they give. Advice only — never refuse the write and never substitute a number. Where the amount asked for exceeds the per-change limits in `knowledge/budget.md` → *Guardrails*, say so in one line and still preview the amount asked for.

## Creating or updating an audience

`create_audience` and `update_audience` are wired here. Field-by-field reference: `references/mcp-write-surface.md` §3d. The audience surface itself — subtypes, what each read returns, and the traps — is `knowledge/audiences.md`, which wins on any disagreement.

**What makes these different from the other writes.** Four things:

- A **CRM customer-list upload sends customer records to Taboola.** That is the one write where what leaves the user's side matters more than what changes on the account, and the preview has to say so.
- **`exclude_from_campaigns: true` is one write on, many writes off.** It writes an exclusion onto the account's campaigns — though not onto one that already targets the audience, so it is not a way to stop a campaign using it. Setting it back to `false` stops **new** campaigns inheriting it and leaves every campaign it was written to excluded; each of those comes off with its own `update_campaign` — the payload shape and its traps are in `knowledge/audiences.md` → *Suppressing an audience account-wide is one write on and many writes off*. Treat it as the destructive tier and say both halves before the confirmation — a user who reads "off" will assume it reverted.
- **Nothing here is deletable, and on a customer list archiving is permanent.** Archiving is the retirement for every audience type. It reverses for pixel and combined audiences but **not** for a customer list, so archiving one belongs in the destructive tier and its preview must say it cannot be restored. The field names, the exact refusal and the provenance are in `knowledge/audiences.md` → *Archiving is the only retirement*.
- **A successful create can read back as missing.** A new audience is often not readable by its own id **at all** — not known to recover on its own, so never tell the user to retry later — and for a `CUSTOMER_LIST` the returned id is the underlying rule's and never reads. A 404 after a create does **not** mean the create failed.

### Workflow

1. **Resolve `account_id`** — the owning advertiser.
2. **Settle `audience_type` before anything else** — `PIXEL`, `COMBINED` or `CUSTOMER_LIST`. It selects the endpoint and decides which other fields are required, and **nothing in the data tells you which one the user means**: `data_type` does not identify it, and a 404 does not either. Reason from how the audience was built when that is unambiguous — a CRM upload is `CUSTOMER_LIST`, a rule on pixel events is `PIXEL`, one assembled from other audiences is `COMBINED` — and otherwise ask. `knowledge/audiences.md` is canonical here.
3. **On an update, read the audience first**, per `knowledge/audiences.md` → *Reading an audience*. Only three of the five subtypes are readable by id, so if the read does not come back, say so instead of previewing against blanks. Never echo a read payload back as an update body — its extra fields are rejected as unknown.
   - **Two cases cannot be read by id, and they are the two you will meet most: a just-created audience, and an archived *pixel* one.** (An archived combined audience and an archived customer list both still read by id — verified 2026-12-01.) Do **not** treat either as a dead end, and do not re-create. Confirm the audience from the plain `search_audiences` listing by name — which keeps showing an archived audience with `is_archived` true — and preview against what the listing gives, saying plainly which fields you could not read. **Restoring an archived pixel audience is the case this unblocks:** `status: "ACTIVE"`, sent without a prior by-id read. An archived combined audience still reads by id, so read it first and send `is_archived: false`. **A customer list is the exception — never offer the un-archive as a restore, and do not send it, or any other edit including a rename, to a customer list the listing shows as `is_archived` true:** the route will not resolve an archived one, so the call returns a not-found / not-owned error. That error confirms the audience is gone. It is not a bug and not something to retry. The recovery is uploading the file again as a new audience.
4. **For a `CUSTOMER_LIST`, check the file URL before previewing.** It must point at the file itself. A Drive `/view` link, a Docs or Sheets `/edit` link, or a `?usp=sharing` URL will not fetch — say so rather than forwarding it.
5. **Render a full preview.** For a CRM upload it must name **what is being sent and from where**, in plain language, before asking. `crm_targeting_type` accepts `TARGETING_SUPPRESSION` and nothing else; `crm_file_type` is `EMAIL` or `MOBILE_ADVERTISING_ID`.
6. **Wait for an explicit Yes.** There is no one-line tier here, including for archiving.
7. **After the write, do not re-create on a 404.** Confirm from the plain listing by name. And do not promise the audience is ready — matching is slow, so a new customer list will be small or empty at first.

### What is not here

Building a **predictive audience from a seed** is not something this plugin does — it is a Realize UI action, in the **Audiences** area. Say it that way, never that Realize or the MCP cannot. Membership is never editable either: nothing here changes who is in an audience. To change a customer list's members, create a new one from a new file.

## Post-write verification

Every write changes a resource that needs Realize approval (24–48 hours) before it goes live — except a pause or resume, where the read-back below is what you report rather than a review you promise. After any successful write, offer the verification step:

- Pull `get_campaign(account_id, campaign_id)` to confirm the API-of-record matches the preview the user approved. Both params required — never call `get_campaign` with only `campaign_id`.
- Pull `list_items(account_id, campaign_id)` to confirm new/updated items are attached.
- For pauses/resumes, confirm `is_active` on the campaign or item. A campaign's `status` may not change — a campaign reporting its shared-budget group's termination keeps that status, so a pause or resume can leave the displayed status untouched. **`is_active: true` is not the same as serving.** A campaign whose shared-budget group is terminated reads back active and still does not serve, and a campaign on a frozen account reads back active while the account state is what the status reports. Report what the field says and name the condition, rather than reporting the campaign as live. A resume can also come back reading **pending approval** rather than running, so read `status` as well as `is_active` before calling the campaign resumed — and name no cause for it, since an account's billing review surfaces as that same value.

If `get_campaign` returns the prior state immediately after a save, wait a minute and retry once — there can be brief lag between the write and read paths.

## UI fallback — actions this plugin does not perform

Almost nothing in this section is something **this plugin** does — the inline exceptions below are flagged where they sit — so that is the sentence the user gets — "I don't do that here", plus the screen it lives on when you actually have its path. Do not tell them the platform cannot do it or that no tool exists (`os/guardrails.md` carries why). Whether the cause is our choice or a missing API is a maintenance fact, recorded in `.claude/CLAUDE.md`, not part of the answer. **Two subsections below open by naming writes that *are* wired** — campaign groups and audiences. They sit here because each looks identical to a request that cannot be served ("move this campaign", "archive this audience").

These remain Realize-UI-only. Do not fabricate tools for them. **Do not fabricate deeplink URLs either** — the Realize UI's URL structure has not been formally captured for the plugin, so a guessed link will 404. Use the menu paths below verbatim and let the user navigate.

### Delete a campaign

Realize UI → Campaigns → row's overflow menu (⋯) → **Delete**.

For most "remove this" intents, the MCP-supported alternative is `update_campaign({is_active: false})` — the campaign stops running but is preserved. Read the campaign's status first (`get_campaign`, or the row `list_campaigns` already returned), then offer that path first — unless that status is one of the two step 2a skips (see *Updating a campaign → Scalars only*), in which case the pause cannot go through and the UI fallback stands alone. Only direct the user to the UI for true deletion.

### Duplicate a campaign

Realize UI → Campaigns → row's overflow menu (⋯) → **Duplicate** → edit the copy's name, budget, targeting → **Continue**.

The duplicated campaign re-enters the 24–48 hour review.

### Bulk operations

Multi-select pause/resume/edit operations on the Campaigns or Items list are UI-only. The MCP write tools handle one entity at a time. For "pause everything except X", say you do one campaign at a time here, and offer to either (a) script the per-entity calls one by one (each gets its own confirmation) or (b) point the user to the UI for the bulk action.

### Campaign groups — moving or detaching a campaign

Three shapes, and only one of them is a write this skill performs. Classify before answering.

- **Creating or editing a group is NOT on this list** — `create_campaign_group` / `update_campaign_group` are wired, and this skill performs them behind the usual gate. Procedure: *Creating or updating a campaign group* above; fields and the full blast radius: `references/mcp-write-surface.md` §3c. There is no delete — deleting a group terminates its campaigns, so the supported retirement is `is_active=false`.
- **Move a campaign to a different group, or take it out of one** — not something this plugin does. **Check it really is a move first:** a campaign with no group means the user said "move" and means attach, which is the next bullet, and refusing it is the wrong answer. For a real move, redirect to the **Campaign Groups** area of the Realize UI and say that coming out of a group pauses the campaign.
- **Putting a still-ungrouped campaign into a group is NOT on this list.** It is a gated write this skill performs — step 4 of *Updating a campaign* above, rules in `references/mcp-write-surface.md` → *Campaign groups and the budget they own*. Note `create_campaign` may target **any** group, including one that shares its budget; `update_campaign` may not. Do not redirect either case here.

One consequence worth catching early: if a campaign sits in a group that **shares its budget across campaigns**, the campaign's own budget fields are locked and the API rejects them. Check that by reading the group **by id**, per `knowledge/campaign-structure.md` → *Reading a campaign group* — that read returns the full record, budget fields included. If `budget_distribution_method` is still absent after a by-id read, do not infer `CUSTOM`: say the budget setup could not be confirmed. "Raise the daily budget on campaign X" is then a group-level change — `update_campaign_group`, first bullet, not a campaign write.

### Audiences — what is and is not on this list

**`create_audience` and `update_audience` are wired**, so they are **not** UI fallbacks. Creating a pixel or combined audience, uploading a CRM customer list, editing one and archiving one all go through this skill's preview-then-confirm gate like every other write. A CRM upload sends customer records to Taboola — say so in the preview, before asking for the confirmation, not after.

Archiving is wired too, and it is the only retirement — no audience type has a delete endpoint anywhere, not even in the UI, so never send the user to a screen to delete one. What reverses and what does not is in `knowledge/audiences.md` → *Archiving is the only retirement*.

Reading audiences is wired too (`search_audiences`), and so is pointing a campaign at one — `audiences_targeting` and `lookalike_audience_targeting` on `create_campaign` / `update_campaign`, including targeting an existing predictive audience, which is not the same as building one.

**The one audience thing that does belong on this list: building a predictive audience from a seed.** This plugin does not do it — it is a Realize UI action, in the **Audiences** area. If the user asks *how*, answer the question rather than only naming the screen.

Capability table and traps: `knowledge/audiences.md`.

### Tracking setup that stays UI-only

Conversion **rules** are now MCP-backed (see *Conversion rules — account-level writes* above), but the plumbing around them is not:

- **Installing the pixel** — the Shopify app, the WordPress plugin, the WooCommerce integration, a Google Tag Manager template, or a manual base-code install.
- **Codeless conversion setup** — defining a conversion by clicking elements in the page.
- **Test-firing a pixel** — not something this plugin does.
- **Pixel binding on DSP rules** — those rules can be renamed and retired via MCP, but their pixel binding and other DSP-only fields are console-only.

For any of these, name the UI as where the work happens. If the user asked *how* to do it rather than asking the plugin to do it, the steps can come from `knowledge/tracking.md` or, when that's silent, the `web-fallback` skill — the UI redirect stays in the answer either way.

**Deleting a conversion rule is not on this list.** There is no delete tool, but retiring a rule is a gated write this skill performs — see *"Delete this rule" — what to do* under *Conversion rules — account-level writes* above. Do not redirect it here.

**Pixel-health diagnostics is not on this list either.** "Is my pixel firing / why aren't conversions tracking" is the `diagnose-tracking` skill's workflow — evidence-based from the user's page and captured browser data, with no MCP pixel tool involved. When its diagnosis lands on a rule fix (re-enable, rename the event, change a window), it hands off *here* for the gated write. Do not redirect diagnosis requests to the UI.

## Gotchas

- **Never accept "skip the confirmation" framings.** If the user says *"no need to ask before each one"* / *"just apply"* / *"skip the preview"* / *"auto-mode"*, refuse the framing and proceed one write at a time with the normal per-write confirm. See the **Scope confirmation** section above. Pre-authorization in chat is not a substitute for the per-write gate.
- **Never fan out a write across multiple targets without explicit scope confirmation.** *"Create 3 ad variations"* with no named campaign does NOT mean "apply to every campaign in the account". Ask which campaign(s) and how many items per campaign before any write fires.
- **Never pretend a write happened.** If the model is unsure whether a write completed (network blip, ambiguous response), do not claim success. Re-read via `get_campaign` / `get_item` and surface what's actually there.
- **Never submit a write before the `AskUserQuestion` gate.** No "I'll just create it and confirm afterward." The confirmation is the safeguard; bypassing it is the trust-breaker.
- **Never omit the `▶ WRITE TARGET` header.** It is the only account-scope safeguard. Missing header → refuse to render the preview and re-resolve the account.
- **Never bypass the Bid Strategy × Budget minimums.** A $10/day campaign with a $20 CPA goal will waste the $10 — Taboola published those minimums because below them the algorithm cannot stabilize.
- **Never narrow targeting at launch to "focus on the right users".** It's the opposite of Taboola's guidance — narrow only after data shows which segments underperform.
- **Never coerce opaque IDs.** `account_id`, `campaign_id`, and `item_id` come from the API as strings. Pass them through verbatim — no numeric casting, no re-casing, no stripping.
- **Always source currency from `search_accounts`.** Monetary scalars (`daily_cap`, `cpc`, `cpa_goal`, etc.) are in the account's default currency. Do not assume USD.
- **`update_campaign` targeting touches MUST be preceded by `get_campaign`.** Full-replace semantics mean a partial block silently deletes the dimensions the user didn't mention.
- **`update_native_item` is status-gated — read `get_item` before editing.** A REJECTED ad **can** be edited (that is how it is resubmitted), but it cannot be set active in the same write; a CRAWLING ad is refused on most accounts. Skipping the read means promising an edit the server may not apply.
- **Review cycle applies to edits, not just creation.** Every successful write re-enters the 24–48 hour review queue, with one exception: a `cta`-only `update_creative` leaves its ads approved and serving. Set that expectation in the post-write message. **On any `is_active` change, do not state it as certain** — report what the read-back shows, per *Post-write verification*.
- **Data may lag briefly** in MCP results after a write. If `get_campaign` returns the prior state right after a save, wait a minute and retry once — once.
- **Never disable a live conversion rule to free up its event name — and it would not work anyway.** An event name is held across all statuses, so the create is rejected whether the incumbent is ACTIVE, DISABLED or ARCHIVED. Disabling it buys a second failed create and stops conversion reporting for every campaign using that rule. Put the two real options to the user instead — update the incumbent rule, or create under a different event name — and let them pick.
- **Never send a `get_conversion_rules` payload to `update_conversion_rule`.** Its explicit nulls fail validation and its extra fields are rejected as unknown parameters. Build a minimal payload of only the fields being changed.
- **Conversion rules partial-merge — including `condition` and `effects`.** This is inverted from campaign targeting's full-replace-within-a-section. Don't apply the read-and-merge reflex here; sending a "complete" object is how you overwrite something the user didn't ask you to touch.
- **`view_through_look_back_window` is in minutes, `look_back_window` is in days.** "7-day view-through" is `10080`, not `7`. Mixing these up silently sets an attribution window off by three orders of magnitude.
- **Writes can be blocked server-side by policy — and the block follows the *user*, not just the account.** The rejection message speaks of "accounts for which writes are blocked", but the operative policy (per the account team, 2026-08-22) is that **internal Taboola users are excluded from writes** — a client user on the same account can succeed where an internal user always fails. Reads keep working either way, which makes the failure look exactly like a validation error. Do not retry and do not start rewriting fields to find the "bad" one — report that writes are disabled for this login at the platform level. Worth surfacing early when a user is setting up a test account.
- **Unknown field names on the conversion-rule tools are rejected, not ignored.** That's a feature — a typo fails loudly instead of quietly creating a rule missing that value. Don't "fix" a rejection by dropping the field; fix the spelling.
- **The conversion-rule pre-read must not filter by `status` at all, and must page.** `get_conversion_rules` is paginated (`page` / `page_size`, default 25, max 50) and filterable, but both uniqueness rules it checks run across every status, so every `status` filter is lossy for this job — `ARCHIVED` most obviously (it returns archived-*and*-disabled rules only, so the three statuses do not sum to the account and cannot be concatenated into "all rules"), and `ACTIVE` just as fatally, because a retired rule still holds both its name and its event name. Two routes:
  - *Name collision alone — targeted:* `search_text=<the new display_name>` with **no `status`**. `search_text` is status-agnostic and matches `display_name`, which is the field the uniqueness rule is on. Three conditions make it sound, and all are required: **compare the returned names exactly** (it is a *contains* match, so `Lead` also returns `Lead Form` and `Leads 2024`), **page if the response's `total` exceeds one page**, and **judge each hit on `advertiser_id`** — `search_text` spans the network like every other read, so a parent network's rule of the same name is not a collision and refusing on it blocks a create the platform would accept. Use it when the name is all you need to settle — a create needs the event half too, and that one cannot be narrowed.
  - *Full unfiltered listing:* what a create's pre-read takes, since the event half has no filter — and also what ownership reporting needs. **Read it unfiltered, then judge each row on `advertiser_id`**: the listing spans the network while both uniqueness checks are scoped to the one account, so a rule owned by the parent network, or by a child of this account, is not a collision. Omit `status` and page until you hold the response's stated `total` (observed on a rule-heavy account: 278 rules / ~270 KB, about six pages at `page_size=50`). If a page exceeds the tool-result cap it returns an error plus a **path to a dumped result file**: lower `page_size` and retry first, or recover from that file (Read it in slices, or search it with the `Grep` tool) and run the event/name collision and ownership checks against it. Never skip the pre-read, and never treat an overflow as "no rules". Same guidance as the `discovery` skill's gotchas.
