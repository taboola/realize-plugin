# Budget

## Overview

Managing budgets effectively sustains performance while minimising waste. Start with a modest daily budget relative to campaign goals and scale gradually as performance stabilises — this gives the algorithm time to learn and optimise. This file covers the 10-15× CPA rule, pacing, scaling, and short-burst campaign handling.

> **Attribution note:** When comparing budget outcomes against CPA goals, always state the attribution model used (`CPA (CT only)`, etc.).

---

## Budget Planning

### The 10-15× CPA Rule

For campaigns using **Maximize Conversions**, the daily budget must be:

| CPA Level | Daily Budget Requirement |
|---|---|
| CPA ≥ $5 | **10-15× target CPA per campaign** (e.g., $500-$750 for a $50 CPA goal) |
| CPA < $5 | **$50 minimum** daily budget |

If 10-15× isn't feasible upfront, start smaller and increase once enough data is collected to evaluate trends. Once the campaign has stabilised, **10× CPA is the minimum**.

**These multiples are Taboola's published planning guidance, not a server-side rule.** Nothing in the platform validates daily budget against CPA for Maximize Conversions, and a campaign budgeted below the multiple is accepted and simply runs there — so a budget under the multiple is never a *platform* rejection and must not be reported as one. The plugin's own pre-submit check in `manage-campaigns` is a separate and deliberate guardrail — it still holds the user to the minimum before submitting; it just isn't the server talking (platform source, checked 2026-11-07).

### Budget by Bidding Strategy

| Strategy | Daily Budget | Monthly Budget |
|---|---|---|
| **Maximize Conversions** | 10-15× expected CPA at setup, 10× minimum once stable (or $50 min) | — |
| **Enhanced CPC** | 5× CPA goal | 150× CPA goal |
| **Fixed Bid** | According to advertiser requirements | According to advertiser requirements |

### Budget Allocator Sizing

A Campaign Group whose `budget_distribution_method` is `AUTOMATIC` — or `CPA_BASED_ALLOCATION`, the same group kind under its stored name — is sized differently from a standalone campaign. This is the kind where **Taboola allocates** the budget across the campaigns, as against `FULLY_SHARED`, where the group's budget is only shared (`skills/manage-campaigns/references/mcp-write-surface.md` §1). `knowledge/campaign-structure.md` calls the same feature the Budget Distributor.

| What | Figure |
|---|---|
| **Per campaign, per day** | **5-10× the CPA goal**, with either end raised to **$50** where it falls below |
| **Group, per day** | the per-campaign figure **× the number of campaigns** |

The range is the guidance's own — 5 to 10 times the CPA goal, and not less than $50 — and its stated purpose is to let the allocator rely on enough conversion data from each campaign. **Do not promise a conversion count from a budget** — the guidance names 10 conversions per campaign per day as the comfortable threshold during the learning period, and says "a few" for the same idea elsewhere, so it is a direction of travel and not what a given budget will buy.

**What the figure assumes.** The guidance sets two conditions before any of this applies: **every campaign in the group on Maximize Conversions** — the allocator is enabled only for Max Conversions groups, and a mix with Target CPA is not a supported setup — and **conversion tracking already in place on the account**, pixel-based or server-to-server, since the allocator works from measured conversions. The first takes care of itself on a switch to the automatic split, because the platform rewrites every member's bid strategy as part of that switch — do not raise it there as something the user must fix. The one worth naming alongside the figure is tracking: without it the sizing is arithmetic on a number nothing is measuring.

**The CPA goal is the advertiser's, not a field.** Use the goal the advertiser states, or a measured CPA they give you. Never take it from a group's `kpi_data` — those are recommendation thresholds, and reporting them as a goal is already forbidden — and never from a member campaign's `cpa_goal`, which is that campaign's Target CPA rather than the group's. Where no goal has been stated, **ask inside the preview, as one line** — *"tell me your CPA goal and I'll size the group"* — never as a separate question ahead of the confirm, which would hold up the write. An unanswered ask costs the sizing line, not the write.

**Which campaigns count.** Members that would be delivering if the group were not holding them back: `status` of `RUNNING`, and equally a `status` that reports the **group's** state rather than the campaign's own — `CAMPAIGN_GROUP_DEPLETED`, `CAMPAIGN_GROUP_DEPLETED_MONTHLY`, `CAMPAIGN_GROUP_PAUSED`, `CAMPAIGN_GROUP_PENDING_START_DATE`, `CAMPAIGN_GROUP_EXPIRED` — plus the campaign being created where this is a create; the line says how many were left out. Those group-reported values are what **every** member reads while the group is depleted, paused, expired or not yet started, which is exactly when someone raises its budget: counting only `RUNNING` would put the count at zero in the one case this line exists for. A campaign's own paused, expired, pending or rejected state is reported in place of the group's, and those do not count. The one group value **not** on the list is `CAMPAIGN_GROUP_TERMINATED`: it resolves ahead of the campaign's own state, and a deleted group is not one anyone is sizing. Use `status`, not `is_active`, because a campaign can read `is_active: true` while pending or rejected (platform source, checked 2026-12-12). On a **group** create there are no members yet, so the count is the number of campaigns the user plans: ask for it alongside the budget, and where it goes unanswered give the per-campaign daily figure on its own. No tool returns a group's members, so the paging procedure is `skills/manage-campaigns/SKILL.md` → *Creating or updating a campaign group*, step 3 — that step counts every row, for blast radius, so filter its result rather than using it whole. On an account too large to page, say the count could not be established.

**What to compare against — one figure, in this order.** The group's **`daily_cap`** where it has one; otherwise a **monthly** `spending_limit` ÷ 30; otherwise a **lifetime** total ÷ the flight's days (end date minus start date, plus one), and only before the flight starts. Anything else — a lifetime total read mid-flight, a group with neither a cap nor an end date — supports no comparison: state the recommended daily figure and make no comparison, rather than inventing a denominator.

**Raise the group budget when a campaign is added.** The campaign count is a term in the formula, so a group that was sized correctly stops being so the moment another campaign joins it. Recommend the raise; never bundle it into another write. It is a budget increase like any other, so the per-change limits in *Guardrails* below apply — where closing the gap would need more than one of those steps, say the raise should be stepped rather than naming the whole jump as one move.

**Advice, never a gate.** Never refuse a write over this figure **or over the size of a raise**, never substitute either for the number the user asked for, and preview the amount they asked for even where it sits below the range or climbs faster than the per-change limits suggest.

**Groups this does not cover.** A `CUSTOM` group leaves the budget on the campaign, so *The 10-15× CPA Rule* above applies to it per campaign. **`FULLY_SHARED`, and any value you do not recognise, get no sizing figure at all** — a shared budget is not an allocated one, and this guidance is the allocator's. Say nothing about sizing for those groups unprompted; if asked, say Taboola publishes no sizing figure for that kind of group, rather than wording it as though a lookup failed. A group whose `budget_distribution_method` is still absent after a by-id read is unconfirmed, and gets no line either.

*(Source: Taboola's Budget Allocator best-practice guidance — <https://realize.com/help/en/articles/15920115-budget-allocator>, checked 2026-12-12 — which states the group figure as a total, `(5-10× CPA) × campaigns × days`, where the plugin compares per day.)*

---

## Budget Pacing

### How Pacing Works

The algorithm distributes the daily budget across the day to maximise performance.

| Pacing Behaviour | What It Means | Action |
|---|---|---|
| Even pacing throughout day | Normal — algorithm distributing optimally | None. |
| Spent full budget early | Budget may be too low for targeting size | Consider increasing. |
| Below 80-90% depletion | Campaign constrained | Diagnose: targeting, bids, creatives, publisher blocks. |
| Spending $0 | Campaign blocked | Check status, approvals, targeting, creatives. |

### Underspending Diagnostic

| Check | Action |
|---|---|
| Campaign status | Ensure active and not paused. |
| Creative approval | Verify all creatives approved and active. |
| Audience targeting | Too restrictive — broaden. |
| Bidding (Enhanced CPC / Fixed) | Slightly increase bids to stay competitive. |
| Bidding (Maximize Conversions) | Increase daily spend by up to 20%. |
| Pace Ahead feature (Realize UI only) | Use to accelerate spend if needed; set in the Realize UI. |

### Depletion-Miss Investigation (when the campaign did not hit its cap)

When a campaign should have spent its daily cap but didn't, "underspending" doesn't tell the full story. Use this systematic checklist:

1. **Reconstruct the end-of-day cap, not the current cap.** The current value of the daily cap on the campaign may have been reset post-period. To answer "did the cap match what was scheduled?", reconstruct the cap from the campaign change log at the close of the analyzed day. The current snapshot value is misleading for historical depletion math.
2. **Per-campaign depletion %** — for the day in question, compute `actual_spend / end_of_day_cap`. Anything below ~85% with no explanation is a depletion miss worth investigating.
3. **Publisher / supply mix shifts** — compare top-publisher spend share for the analyzed day vs. the previous comparable day. A sharp drop in a usually-large supplier is the most common driver.
4. **Custom-rule fires** — was a SpendGuard or Custom Rule action applied during the day that took supply offline?
5. **Self-inflicted blocks** — was a publisher block applied earlier in the day? Cross-check against the historical-top-N publisher list (see `site-management.md`).
6. **Bid + budget timeline** — reconstruct every bid / budget change through the day with the user who made it named (from the change log). Repeated edits within a few hours often signal panic actions.

### Pro Tip

Keep an eye on the **Campaign Pacing column** in the performance report section of the Realize UI to ensure healthy pacing and budget alignment.

---

## Scaling Budget

### When to Scale

- Budget depletion is OK and CPA / CPC is acceptable.
- Seasonality adjustments needed to stay competitive.

### How to Scale

| Strategy | Action | Guardrail |
|---|---|---|
| **Maximize Conversions** | Increase daily spend by **up to 20%** | Allow the algorithm room to look for additional opportunities. |
| **Enhanced CPC or Fixed Bid** | Apply a **bid boost** | Only when the campaign shows stable performance **and** budget pacing is below 80-90%. |

### Scaling Rules

- Consider increments of **up to 20% at a time**.
- **Allow the campaign time to recalibrate** before making further changes.
- Monitor CPA / CPC / ROAS and campaign pacing when adjusting.
- Factor seasonality — adjust budgets to stay competitive during peak periods.

### Pro Tip

Consider using the **Performance Simulator** (if eligible) to identify potential adjustments for enhanced performance.

---

## Short-Burst Campaigns

### Definition

Short-burst campaigns typically run **2-10 days** for promotions, launches, or time-bound offers where full budget depletion within the window is the goal. Within that range, the **bid strategy splits at 7 days** — see the decision table below.

### Best Practices for Maximum Delivery

| Practice | Why |
|---|---|
| **Use a lifetime budget** instead of daily | Setting a lifetime budget for the full campaign duration allows unspent budget from earlier days to roll over, increasing the likelihood of full budget utilisation by end of flight. |
| **Use Pace Ahead** (Realize UI only) | Accelerates spend for the specific campaign; set in the Realize UI. |
| **Adopt competitive bidding for very short flights (≤7 days)** | Use Enhanced CPC with a competitive bid to improve auction competitiveness and accelerate spend. |
| **Use Maximize Conversions for longer flights (> 7 days)** | Lets the algorithm leverage MaC learning and historical data to drive best performance. |
| **Keep targeting broad** | Narrow audiences limit delivery within short timeframes. Broader targeting gives the algorithm more opportunities to spend efficiently and quickly. |

### Short-Burst Decision Table

| Flight Duration | Strategy |
|---|---|
| 2-3 days | Lifetime budget + Pace Ahead + broad targeting. Very short — focus on spend delivery over optimisation. (Pace Ahead is set in the Realize UI; this plugin cannot adjust it.) |
| 4-7 days | Enhanced CPC with competitive bid + lifetime budget + broad targeting. |
| > 7 days | Maximize Conversions if audience is large and budget meets the 10× floor. Use lifetime budget. Allows MaC learning to compound over the flight. |

---

## Cross-Period Budget Comparisons — % Share, Not Absolute $

When comparing publisher mix, supply share, channel split, or any per-entity slice across two or more periods where the **total budget / spend differs**, compare in **% share of total period spend**, not absolute dollars.

- **Primary number:** % share of total period spend.
- **Secondary number:** absolute $ alongside the % share.
- **Δ row:** in **percentage points (pp)**, not relative %. "Apple News dropped from 22% → 14% (Δ −8 pp)" — never "Apple News dropped 36%."

If period A has $20k total spend and period B has $30k total spend, an absolute "$4,400 → $4,200" looks stable but the share moved 22% → 14% (Δ −8 pp). Use the share view as the headline; the absolute view as context.

This rule applies to budget post-mortems, A / B tests with different arm budgets, geo / device / channel splits across windows of different totals, and any forecasting analysis that compares cohorts of different sizes. The few cases where absolute $ leads: pure YoY "did we grow" framings, single-entity time-series tracking, and forward-looking budget planning.

---

## Guardrails

- Never set daily budget below 10× target CPA for Maximize Conversions campaigns ($50 minimum if CPA < $5). At setup, aim for 10-15×. **A campaign in a Budget Allocator group is sized by its group instead** — *Budget Allocator Sizing*, above.
- Never increase budget by more than 20% at a time.
- Never make frequent budget changes (more often than every 2-3 days) — this destabilises the algorithm.
- Never reduce budget during the learning phase unless absolutely necessary.
- Never use the current `daily_spending_limit` for historical depletion math — reconstruct the end-of-day cap from the change log.
- Never compare absolute $ across periods with different total budgets — % share primary, absolute secondary, Δ in pp.
- Always allow 2-3 days for recalibration after any budget change.
- Always use lifetime budget for short-burst campaigns (2-10 days).
- Always monitor the Campaign Pacing column in the Realize UI.

## Common Mistakes

1. **Budget below 10× CPA.** Algorithm can't optimise effectively. Increase budget or start smaller and scale.
2. **Frequent budget changes.** Resets learning, destabilises CPA. Max one change per 2-3 days.
3. **Reducing budget during learning.** Resets learning phase, slows optimisation, negatively impacts CPA / CPC. Allow 2-3 days to stabilise first, then moderate adjustment only.
4. **Daily budget for short-burst.** Unspent budget doesn't carry over. Use lifetime budget.
5. **Narrow targeting on short-burst.** Can't spend budget in time. Keep targeting broad.
6. **Using current daily-cap value for historical depletion math.** Caps are often reset post-period. Reconstruct end-of-day cap from the change log.
7. **Comparing absolute $ across periods with different totals.** Hides the real story. Use % share + Δ pp.

## Pro Tips

- For Enhanced CPC campaigns, budget math is different: daily = 5× CPA goal, monthly = 150× CPA goal.
- The 10–15× rule is **per campaign** — if you have 3 campaigns in a group, total group budget should be 3× the per-campaign requirement. That arithmetic is for a `CUSTOM` group; a Budget Allocator group has its own figure and its own formula — *Budget Allocator Sizing*, above.
- Budget-depletion issues with Maximize Conversions are almost never a bidding problem — the strategy is designed to spend the full budget. Check targeting, creatives, and supply first.
- For seasonal campaigns, plan the budget curve: ramp up 3-5 days before the event, peak during, scale down after.
- Pace Ahead is a powerful but underused feature for campaigns that need to accelerate delivery. **Note:** Pace Ahead is **not something this plugin does** — it is set in the Realize UI after campaign creation. `create_campaign` / `update_campaign` cannot touch it, so if a user asks for it, decline the write and point them at the screen.
