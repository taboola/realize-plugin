# Campaign Structure

## Overview

Campaign structure determines how budgets are distributed, how the algorithm optimises, and how reporting is organised. Correct structure prevents budget cannibalisation, simplifies optimisation, and makes performance analysis actionable. This file covers Campaign Groups, objectives, campaign types, scheduling, and how to compare structural choices across periods of different total budget.

---

## Campaign Groups

> **MCP support status (updated 2026-10-14).** Reading groups **is** exposed: `get_campaign_groups` returns a group's objective, KPI, conversion rules, budget, flight dates and status. A campaign's `campaign_group_id` (from `get_campaign` / `list_campaigns`) is the way in — read the group **by that id**; see *Reading a campaign group* below for the one procedure.
>
> **Group creation and editing are wired** (`create_campaign_group`, `update_campaign_group`), through the `manage-campaigns` preview-then-confirm gate like every other write. They are account-shaped: a group write reaches **every campaign in the group**, so the preview has to say what will be affected, not just which fields change. There is no delete: deleting a group terminates its campaigns, and the supported retirement is `is_active=false`.
>
> **Putting a campaign into a group IS wired** — `create_campaign` and `update_campaign` both take `campaign_group_id` (pass the id as a string), and both go through the `manage-campaigns` write gate. Two upstream limits matter:
> - On `create_campaign` it places the new campaign in the group, and omitted dates take the group's. **The dates bound holds on either call**: a campaign's start before the group's, or its end after the group's, is refused on an `update_campaign` as much as on a create, whatever the group's budget split — a group with no end date bounds nothing at that end (platform source, checked 2026-12-13).
> - On `update_campaign` it can only **attach a campaign that is in no group yet**, and only to a group whose `budget_distribution_method` is `CUSTOM`. **Moving a campaign to a different group, or taking it out of one, is not something this plugin does** — it is a Realize UI action. There is no MCP tool for it; Realize itself can do it, which is how the UI does it, and detaching a campaign that way also **pauses** it (verified against the platform source 2026-10-26). So never tell a user the platform cannot do it — send them to the screen, and mention that coming out of a group pauses the campaign.
>
> **Three budget-distribution values mean the group owns the budget, not one.** Writes take `CUSTOM` or `AUTOMATIC`; a read can also return `FULLY_SHARED` or `CPA_BASED_ALLOCATION`. Realize treats all three non-`CUSTOM` values alike as a **managed-budget group** — alike *for budget ownership*; the bid-strategy rule below is narrower and exempts `FULLY_SHARED`: the campaign's `spending_limit`, `spending_limit_model`, `daily_cap`, `daily_ad_delivery_model` and `budget_additional_parameters.pace_ahead_factor` are read-only, and the API rejects a non-null value with a 400. No tool here can send the fifth, so only the first four are yours to omit. **Only `CUSTOM` leaves the budget on the campaign** — treating anything that is not `AUTOMATIC` as unmanaged is the bug this rule exists to prevent. So read the group **by id** before prescribing a budget change on one of its campaigns (*Reading a campaign group* below). If the field is absent after a by-id read, or holds a value not in those four, do **not** infer `CUSTOM`: say the setup could not be confirmed. (Verified against the platform source 2026-10-25. `FULLY_SHARED` is current; only `CPA_BASED_ALLOCATION` is deprecated, and it is still returned.)

> **A group's budget can be a set of dated periods instead of one running limit.** Realize calls it a
> **Scheduled Budget** — *"January 40,000, February 60,000"* — and each row is a **period** with its
> own amount. Unspent budget can **roll over** into the next period. The periods are the budget: a
> group on a schedule has no single monthly or lifetime figure to quote, so read them and answer in
> periods. It is an account-by-account feature, so a group that does not offer it is not misconfigured.
>
> Two things make editing one dangerous rather than fiddly, and `skills/manage-campaigns/references/mcp-write-surface.md`
> → *Scheduled budgets* owns the rules: the period list is **sent whole**, so a period left out is
> deleted; and replacing the schedule with an ordinary monthly or lifetime budget **deletes every
> period, past ones included**. Both happen on one call, with nothing flagged back.

### The group sets the conversion goal for campaigns that don't set their own

> **A group's conversion rules are the group's *selection*, not a statement about its campaigns.** Any member campaign may carry its own, which replaces the group's for that campaign and is not visible in Realize. So never report a group's conversions as what its campaigns optimize toward — describe them as what the group selects, and resolve the goal per campaign when the question is about a campaign. This matters most on duplicated campaigns, which bring the original's goal with them into the group.

This is the part that changes answers, not just planning. A campaign's conversion goal resolves in this order:

1. **The campaign's own `conversion_rules`** — an entry counts only if it is attached as a *goal* rather than merely tracked (see below). Those win, and they **replace** the group's for that campaign; they are not added to them.
   **A campaign-level goal wins over the group's — but only while the rule is still attached as a goal.** Each entry in `conversion_rules.rules` carries `display_name`, `status` and `include_in_total_conversions`, and on some accounts `is_optimization_enabled` as well. Decide in this order:

      1. **Is the entry still attached as a goal?** Turning a rule off or archiving it detaches it from every campaign that optimized toward it, in one account-wide write (it fires on the change of status, so re-saving an already-retired rule does nothing — and there is no inverse: turning the rule back on does not re-attach it to the campaigns it was removed from). A campaign left with **no other** optimized rule then falls back to its group's goal, while one with others keeps optimizing toward those. So on a campaign that keeps **other** optimized rules, a `DISABLED` or `ARCHIVED` entry still listed is a tracked link and not a stale goal — the detach takes it out of optimisation at the next refresh. Do not draw that conclusion where the campaign has **no other** optimized rule, or where a group still points at the retired one: there it can go on being the optimisation target, and rule 4 below has the cases. **This test comes first**, and it does not depend on the flag below.
      2. **Is `is_optimization_enabled` explicitly `false`?** Then the entry is only being **tracked**, and reporting it as the goal is a wrong-KPI answer. Anything else — `true`, `null`, or the key absent — means optimized. The field is stripped wholesale on accounts without tracked-only conversions, a per-account setting that is **off by default**, so on most accounts it is simply not there and every surviving entry is a goal. An absent flag is not a gap to report.

   Many genuine campaign-level goals arrive by duplication: a campaign copied from a pre-group original brings its old goal with it. Resolve a rule with `get_conversion_rules(account_id, rule_id="<the id>")` — **by id, with no `status` filter**, since the ACTIVE-by-default listing hides a retired rule — only for fields the entry does not already carry, and never match on `display_name`. If the **whole** `conversion_rules` block is missing, which happens without the campaign-conversion-rules permission, say the goal could not be read rather than resolving past it. (Platform source, checked 2026-11-04.)
2. **Its group's `conversion_rules`** — read the group by the id in the campaign's `campaign_group_id`, per *Reading a campaign group* below. A group's rules apply to every campaign in it that has none of its own. **Read it by following *Reading a campaign group* below** — by id, the matching row on the rare occasion you do have to list, and what an unread result means. Do not improvise the call here.
3. **The account default** — the account's ACTIVE rules marked `include_in_total_conversions`, used only when neither of the above is set. Note that a group can be on the account default **deliberately** — it is a valid setting, not only a gap — so "the group sets none" and "the group was never configured" are not the same statement. Say which level the goal resolved at; don't editorialise about whether someone meant it.

Read the field carefully: `conversion_rules` comes back as an object, `{"rules": [...]}`. The inherit case is **`rules` being an empty array**, not the field being absent — the object is normally there and is always truthy when it is. An empty `rules` on a campaign therefore does **not** mean "account default". Check the group before saying so. Anything else — the key absent, or `null` — means **unread**, not "no goal": say the campaign's own rules could not be read rather than resolving past them. **If the group reads back `TERMINATED`, it has been deleted — and deleting a group terminates its campaigns.** Say that, rather than reporting a conversion goal for a campaign that is no longer running. A campaign can sit in a group with a specific goal while the account default is something else entirely, and reporting the account default there is a wrong-KPI answer.

**A campaign in a group can still carry its own conversion goal, and as of 2026-10-13 the Realize UI does not surface that field on a grouped campaign** — a product-confirmed observation about the screen, not about the API: the API returns the campaign's own rules either way, so if the UI changes this is the line to re-check. Those rules are the ones in effect, and nothing here replaces them with the group's. So when the goal you report came from the campaign itself **and the campaign is in a group**, add one line saying the Realize UI may show the group's goal instead; otherwise a user who checks the screen will read a correct answer as a mistake.

### Reading a campaign group

Every instruction elsewhere that says "read the group" means this procedure. It is written once, here.

```
get_campaign_groups(account_id="<the campaign's owning advertiser>", campaign_group_id="<the group id>")
```

1. **Read by id whenever you have the id.** That is what the three tool descriptions tell you to do, and the single-group read returns the full record — objective, KPI, dates, budget method, `conversion_rules`, and `conversion_configuration`, the group's attribution window, which the listing leaves unpopulated. Pass the id as a string even though `get_campaign` hands it back as a number.
2. **The list form is for finding a group you cannot name by id** — `search_text` matches the group's name. Do not use it to re-read a group you already have the id for: the listing also returns **no budget periods** for a group on a Scheduled Budget, where `spending_limit` is null as well, so the row reads as a group with no budget — the tell is `spending_limit_model: "SCHEDULED"`, and the periods only come back on the read by id; and it leaves `conversion_configuration` — the group's attribution window — unpopulated, and only the by-id read fetches it. **Conversion *rules* are not the reason.** The listing hydrates those through the same service as the by-id read (the MCP asks for the full view on every list call — the endpoint's own default would return neither); the one difference is that a group with no rules is `null` in the listing and `{"rules": []}` by id — the same fact in two spellings, which rule 4 below would otherwise read as "unread". (Platform source, checked 2026-11-04. An earlier production observation on 2026-10-14 was read as the listing dropping rules; that group simply had none.)
3. **When you do list, pick the row whose `id` matches.** `search_text` matches names as well as ids and results sort by id ascending, so the row you want is often not the first. If no row on the page matches, page on before concluding anything.
4. **`conversion_rules` has three states — read it together with rule 2.** A non-empty `rules` array is the group's own goal; an empty array means it sets none. Anything else — the key absent, or `null` — means **unread** *on a by-id read*. From the **listing**, `null` is how "no rules" is spelled, so it means the same as `{"rules": []}` there. That is the whole reason rule 2 tells you to read by id: by id the two cases are distinguishable, from the listing they are not. **A group can also point at a rule that is no longer live.** Retiring a rule detaches it from the campaigns that optimized toward it, but nothing detaches it from a group — so check each group rule's `status` and say so when one is `DISABLED` or `ARCHIVED`. **A group whose only rule is retired leaves its campaigns with a goal that decays.** They keep optimizing toward **the retired rule itself until it ages out of the reporting window**, then toward nothing at all — and never toward the account default. What a campaign optimizes toward is derived from recent conversion reporting, which does not exclude a retired rule, so the clock runs from the **click a conversion is attributed to**, not from the conversion itself and not from the retire: up to 45 days for a rule that was still converting — the default lookback, which the platform can be configured to change — and **straight away** for one that had already gone quiet. The group still counts as setting a goal throughout, which is why the account default is never reached. Say which of the two states the campaigns are in rather than assuming the delay. Both states are worse than the account default, and the delay is the trap: on the day of the retire nothing looks different, so a campaign reported as goal-less today is being reported wrongly. (Platform source, checked 2026-11-04; the reporting-derived window re-checked 2026-12-05.)
5. **Omitting `statuses` is not the same as asking for every status — it returns everything except `TERMINATED`.** A deleted group is invisible unless you ask for it **by status**: `statuses=["TERMINATED"]` is the only way to surface one, and a name search will not do it, because the status filter and the name match are applied together. A read **by id** of a deleted group comes back not-found, so a not-found is ambiguous — it means deleted *or* wrong account. Check with `statuses=["TERMINATED"]` before saying a group never existed. **And never pass `statuses` when you are resolving a specific group.** It silently drops any group not in the statuses you asked for, including the one you are looking for, and the result is indistinguishable from the group not existing. Filtering a browse-the-account listing is fine — `["RUNNING"]` for live groups, and **never `ACTIVE`**, which is rejected outright rather than ignored.
6. **The two reads can disagree about `status`.** On a shared-budget group — which in practice is every group these tools can reach, whatever its budget split, `CUSTOM` included — the by-id read derives the status from the group's budget while the listing returns the stored record value, so the same group can read differently in each. Prefer the by-id value, and do not report a status difference between two reads as a change.
7. **`account_id` is the advertiser that owns the group**, not a NETWORK or parent account its campaigns were listed through.
8. **"Has a group" means `campaign_group_id` is a positive number.** `0`, `null`, `""` and an absent key all mean ungrouped, and none of them is an id worth reading.
9. **The group's CPA numbers are not the campaign's bid target.** A group carries its own `marketing_objective`, `kpi`, and optionally `kpi_data` — a pair of CPA thresholds feeding Realize's recommendations, and only when the group's `kpi` is CPA and both are set. Never report them as a Target CPA.

A `TERMINATED` group has been deleted, and deleting a group terminates its campaigns — say that rather than reporting a goal for a campaign that is no longer running. **`STOPPED` is not the deleted state** — it is accepted as a filter value but no read ever returns it. (Platform source, checked 2026-11-04; the MCP's tool text says `STOPPED`, and reporting a deleted group as live is the failure that causes.)

### What Campaign Groups Do

A **Campaign Group** is a layer between the account and campaigns:

- **Campaign Group** = the "What" (the objective and KPI).
- **Campaign** = the "How" (tactics — targeting, platforms, creative formats, supply type).

| Feature | What It Does |
|---|---|
| **Budget Distributor** | Automatically allocates daily / total budget across campaigns in the group. |
| **Unified Reporting** | Aggregates performance across all campaigns in the group. |
| **Flight Dates** | Sets start / end dates that apply to all campaigns in the group. |

### Grouping Rules

- All campaigns within a Campaign Group must optimise toward the **same** marketing objective and KPI.
- For every different marketing objective and KPI, create a separate Campaign Group.
- Never mix campaigns with different objectives under the same Campaign Group.
- There is no limit to the number of campaigns you can create under a Campaign Group.

### When to Create Separate Campaigns Within a Group

Campaigns within a group should vary by optimisation tactic:

- Audience targeting (broad, contextual)
- Platform targeting (mobile, desktop)
- Creative formats (display, carousel, Sponsored Content)
- Supply type (Mail, Apple News)
- Bidding strategy
- Creative messaging angles

### Campaign type (Native vs Display) is locked at creation

A campaign's type (Native / Sponsored Content vs Display) is set when the campaign is created and CANNOT be changed afterward. There is no Native↔Display toggle in `update_campaign` or in the Realize UI. To switch types you must create a NEW campaign.

The Realize MCP **does support creating both Native and Display campaigns** end-to-end. The `create_campaign` tool does not expose a separate `campaign_type` field — instead, the type is derived in one of two ways:

1. **`pricing_model=VCPM` → Display, locked at create time.** VCPM is supported only on Display in Realize. Native cannot price on VCPM — the server rejects any Native item attached to a VCPM campaign. So a VCPM campaign is Display from the moment `create_campaign` returns, before any item is attached.
2. **`pricing_model=CPC` → type is undetermined at create, locked by the first item attached.** On CPC campaigns the campaign initially reports a never-had-an-ad `campaign_item_type`. There is one such value per ad format — `HAS_NO_ITEMS`, `HAS_NO_ITEMS_DISPLAY`, `HAS_NO_ITEMS_PERFORMANCE_DISPLAY_VIDEO` — so test the `HAS_NO_ITEMS` **prefix**, never equality with the bare string. The first `create_display_item` call locks the campaign as Display, while the first `create_native_item` call locks it as Native.

`campaign_profile.ad_type: PUBLISHER` is a default UI stamp on item-less campaign shells and is NOT the lock-in campaign type — do not confuse the two. The campaign's actual type is fixed at create time by the pricing model (VCPM) or by the first item-creation call (CPC). See `creative.md` for the full Display recipe.

### Platform / device splits — default to splitting, not bundling

Combining Desktop + Mobile + Tablet under a single campaign is a common mistake. Performance differs significantly across platforms (CPC, CVR, viewability, creative behaviour), and the Realize algorithm cannot optimise as effectively when traffic is mixed. Reporting also becomes harder to read.

**Default rule:** when the campaign is intended to run on multiple platforms (or the platform mix is unrestricted), produce ONE campaign per platform group. Acceptable groupings:

| Grouping | Use when |
|---|---|
| `DESK` alone | Always split desktop from mobile. Different bid markets, different creative best-practice. |
| `PHON + TBLT` together | Mobile-first builds where tablet is a small share. Acceptable compromise. |
| `PHON` alone, `TBLT` alone | When the campaign requires different creative or KPIs per device. |
| `DESK + PHON + TBLT` ALL in one campaign | ONLY when a unified buy is explicitly required, or when splitting would drop each platform below the algo's learning threshold (see per-day rule below). |

When budget per campaign would fall below the algo's learning threshold after splitting (Realize rule of thumb: **< $1k/day for `MAX_CONVERSIONS` / `TARGET_CPA`, < $500/day for `FIXED`**), bundle platforms and note the reason for bundling. Use the per-day, strategy-specific threshold — don't substitute a flat total-budget figure.

### Budget Distributor Behaviour

The Budget Distributor is the group's managed allocation — what `budget_distribution_method` turns on; the values are above under *Campaign Groups*. Upstream describes it as allocating the group's budget *for the best performance*, and **no read tool reports how an account's allocation actually behaves**, so describe the mode and do not promise an outcome.

**Key requirements:**

- **`MAX_CONVERSIONS` is required in any automatically-split group — `AUTOMATIC` and `CPA_BASED_ALLOCATION` alike, not recommended** — one group kind under two spellings, and the second is the one most reads return, so scoping the rule to `AUTOMATIC` waves an Enhanced CPC or Fixed Bid campaign into a group that rejects it. Realize rejects on any other strategy, checking both what you send and what is already stored. Either of two things lifts it: one account setting, or the group being on a global allow-list. Both are off or empty by default, and neither is visible to you. Only `FULLY_SHARED` is exempt. (The public docs and the tool text both say "recommended"; the platform's validators do not.)
- Prefer the **same bidding strategy** across the group's campaigns, so the allocator compares like with like. It is guidance, not an API rule — never block a write on it.
- Prefer the **same conversion goal** across the group's campaigns, for the same reason. A campaign may still carry its own goal, which *replaces* the group's for that campaign — see the goal-resolution section above.
- **Sizing: `knowledge/budget.md` → *Budget Allocator Sizing***. It applies to a **narrower** set of `budget_distribution_method` values than the budget-ownership rules above do.

### Realize+ beta context

The Budget Distributor described above is **Phase 1 of the Realize+ beta** — Realize's first AI-augmented optimisation surface. When referring to Realize+:

- **Realize+ today (Phase 1):** an optimised budget allocator that sits on top of Campaign Groups. The current public version is what's described in this file.
- **Realize+ Phase 2 (Q3 2026):** adds additional agentic optimisation surfaces beyond budget allocation. Frame as roadmap, not as live.

Plain-language summary: *"Realize+ is in the first stage of beta — currently an optimised budget allocator inside Campaign Groups. Phase 2 lands in Q3 2026 with additional agentic optimisation capabilities."*

### Decision Table

| Scenario | Use Group? | Why |
|---|---|---|
| Big budget, long engagement period | Yes, multiple campaigns | Try multiple strategies / optimisation tactics. |
| Tight budget, ROAS goal | Yes, but start limited | Open up once you prove performance. |
| Different marketing objectives | No — separate groups | Each objective needs independent optimisation. |
| Single campaign | No | No benefit to grouping. |

---

## Campaign Objectives

### The 5 Objectives

Choosing the right marketing objective is critical — it determines how the algorithm learns and optimises.

| Objective | When to Use | Best Suited For |
|---|---|---|
| **Lead Generation** | Advertiser wants to drive leads through email sign-ups, form fills, or demo requests | Advertisers with a long-tail funnel, possibly with an offline conversion event. |
| **Online Purchases** | Advertiser wants to drive purchases for a product / service | E-commerce or D2C advertisers selling a specific product. |
| **Website Engagement** | Advertiser wants to increase page views, clicks, or time spent on site | Driving qualified traffic or creating warm audiences for further funnel targeting. |
| **Brand Awareness** | Advertiser wants to increase visibility and recall | New brands or product-launch information. |
| **App Installs** | Advertiser wants to drive mobile app installs | App-first brands or brands expanding mobile app usage. |

### Objective Selection Decision Rules

| Advertiser Goal | Correct Objective | Common Mistake |
|---|---|---|
| "I want sales" | Online Purchases | Setting Lead Generation (wrong optimisation target). |
| "I want leads / sign-ups" | Lead Generation | Setting Website Engagement (optimises for traffic, not leads). |
| "I want app downloads" | App Installs | Setting Lead Generation (different tracking / attribution). |
| "I want people to know my brand" | Brand Awareness | Setting Website Engagement (similar but different optimisation). |
| "I want traffic to my blog" | Website Engagement | Setting Lead Generation (no conversion to optimise for). |

- Never change the objective after campaign launch — this resets the algorithm completely.
- If the objective was set wrong, create a new campaign with the correct objective.

---

## Campaign Types

### Sponsored Content (Native) vs. Display

| Dimension | Display Ads | Sponsored Content |
|---|---|---|
| **Format** | Traditional banner ads, standard IAB sizes. Entire message conveyed within the ad itself, without headline / description. | Static images, motion ads, carousels. Always include headline, description, and CTA within the card. |
| **Placement** | Dedicated ad spaces around content (banner positions). | Within the content feed or editorial environment. |
| **Intent** | Effective for intent prospecting, boosting engagement, and building high-value audiences. | Closely aligned with user intent, effective at driving lower-funnel conversions. |
| **Performance** | Higher-impact, engagement-oriented campaigns. Standard IAB sizes for maximum scale. Optimised for visibility and reach. | Key driver at every stage of the funnel, especially lower-funnel. Seamless integration with content. |

### Campaign Type Decision Matrix

| Scenario | Type | Why |
|---|---|---|
| First campaign on Realize | Sponsored Content (Native) | Higher engagement, better for learning phase, key driver for lower-funnel. |
| Scaling after Sponsored Content success | Add Display campaign | Incremental reach on new placements, non-feed environments. |
| Advertiser has mid-funnel KPIs | Display or mix | Display is effective for engagement and audience building. |
| Advertiser has lower-funnel KPIs | Sponsored Content | Excels at driving conversions. |
| Advertiser has display assets only | Display | Use what exists; plan Sponsored Content creative development. |
| Advertiser has both asset types | Separate Sponsored Content + Display campaigns | Never combine — they need independent optimisation. |

- Always create separate campaigns for Sponsored Content (Native) and Display — never mix in one campaign.

---

## Scheduling

### When to Use Scheduling

| Scenario | Recommendation |
|---|---|
| One-time campaigns (e.g., Black Friday sale, product launch) | Specify start / end date (defaults to immediate start once approved). |
| Always-on campaigns | No end date. Review monthly. |
| Clear historical performance data for specific days / times | Apply dayparting to set ads for those days / times. |
| No historical data | Do not apply dayparting — start 24/7. |

- Only use dayparting when there is clear historical performance data showing consistent preference for specific days or times.
- Never apply scheduling restrictions at launch without data.

---

## Campaign Hierarchy

```
Account
└── Campaign Group (the "What" — objective + KPI)
    └── Campaign (the "How" — tactics)
        └── Ads (items)
```

- Realize uses Campaign Groups; there is no sub-layer beneath them.
- All ads in a campaign share the same targeting, bidding, and budget settings.
- To test different targeting or bidding, create separate campaigns.

---

## Comparing Structure Choices Across Periods — % Share, Not Absolute $

When comparing how campaign structure choices played out across two or more periods (weeks, months) where the **total budget / spend differs**, compare in **% share of total period spend**, not absolute dollars.

- **Primary number:** % share of total period spend.
- **Secondary number:** absolute $ alongside the % share.
- **Δ row:** in **percentage points (pp)**, not relative %. "Mail dropped from 22% → 14% (Δ −8 pp)" — never "Mail dropped 36%."

### Why this matters for structure analysis

Period A had $20k total spend, period B had $30k total spend. The structure split:

| Group / Campaign | Period A spend | Period B spend |
|---|---|---|
| Mail-only group | $4,400 | $4,200 |
| Open-web group | $3,000 | $9,000 |

Absolute view says "Mail is stable." % share view tells the real story:

| Group / Campaign | Period A share | Period B share | Δ pp |
|---|---|---|---|
| Mail-only group | 22% | 14% | **−8 pp** |
| Open-web group | 15% | 30% | **+15 pp** |

Mail meaningfully **lost share** even though absolute $ looks flat. Open web tripled its share.

### When the rule applies to structure analysis

- Comparing campaign group splits across weeks / months
- Comparing Sponsored Content vs. Display split across periods of different total budget
- Comparing per-environment (Mail / Apple News / Lockscreen) shares
- A / B-style structural experiments where arms have different budgets

### When absolute $ leads instead

- YoY explicitly framed as "did we grow the account in absolute terms?"
- Single-campaign spend trended over time
- Forecasting / planning total budget for next period

---

## Guardrails

- Never change the campaign objective after launch — create a new campaign instead.
- Never combine Sponsored Content (Native) and Display in one campaign.
- Never mix campaigns with different objectives under the same Campaign Group.
- Never compare structural choices across periods using absolute $ when totals differ — use % share + Δ pp.
- Always set all campaigns in a group to the same bidding strategy when using the Budget Distributor.
- Always ensure conversion goals are the same across all campaigns in a group.
- Always use separate campaigns for separate optimisation tactics (different targeting, different bid strategies, different supply types).

## Common Mistakes

1. **Wrong objective selected.** Algorithm optimises for the wrong action. Create a new campaign with the correct objective.
2. **Mixing objectives in one Campaign Group.** Budget Distributor can't optimise. Separate groups per objective / KPI.
3. **Mixing Sponsored Content + Display.** Algorithm can't optimise across format types. Separate campaigns.
4. **Different bidding strategies in one group.** Budget Distributor conflicts. Use the same bidding strategy across the group.
5. **Different conversion goals in one group.** Confusing optimisation signals. Align conversion goals across all campaigns in the group.
6. **Comparing structure splits across periods of different total spend in absolute $.** Hides the share story. Use % share + Δ pp as headline.

## Pro Tips

- Campaign Groups with the Budget Distributor are powerful for advertisers testing multiple tactics — remember upstream now describes the automatic mode as allocating **for best performance**. Earlier Realize+ Phase-1 material described it allocating for reach / scale — recorded here because it is still quoted, but superseded. No read tool reports which model an account is on, so describe the current one and do not promise a specific allocation behaviour.
- When an advertiser wants to "restart" a poorly performing campaign, it is often better to create a fresh campaign. Building a new campaign resets the learning phase and removes historical constraints. Pair it with fresh creatives, new segments, or re-evaluated bidding strategies.
- Always optimise toward a specific product or funnel per account. Do not mix different products and completely different funnels on the same account.
