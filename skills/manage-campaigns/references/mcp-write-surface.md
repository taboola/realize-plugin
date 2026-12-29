# MCP Write-Surface Reference

> Loaded by `skills/manage-campaigns/SKILL.md` when a payload needs detailed field coverage. The SKILL.md carries the workflow (8 steps, two-gate activation, pre-write self-eval, forbidden patterns); this file carries the per-tool field reference.

---

## 1. `create_campaign` — full scalar list

Required fields on every create call:

| Field | Type | Notes |
|---|---|---|
| `account_id` | string | The opaque account identifier from `search_accounts` — NOT the numeric `id`. Pass through verbatim; don't reformat. |
| `name` | string | Internal campaign name. See `knowledge/campaign-structure.md` for grouping + objective rules; no platform-imposed naming convention. |
| `marketing_objective` | enum | One of: `BRAND_AWARENESS`, `DRIVE_WEBSITE_TRAFFIC`, `LEADS_GENERATION`, `ONLINE_PURCHASES`, `MOBILE_APP_INSTALL`. Required on every create. **Also editable on update** — `update_campaign` accepts it and the API has no read-only check on it for campaigns — but the write can still be refused three ways: without the edit permission it returns 403; a switch to `DRIVE_WEBSITE_TRAFFIC` or `BRAND_AWARENESS` is rejected while `bid_strategy` is `TARGET_CPA`, so the objective and the bid strategy often have to change in one call; and the tool's own text warns that some transitions are refused mid-flight — a claim with no platform check behind it, unlike the first two. Preview it as a change that may be refused, not as a certainty, and never as a re-create. (The read-only-unless-enabled rule belongs to campaign *groups*, not campaigns — see §3c. First two causes and the group rule verified against platform source 2026-11-04; the third is the tool's own text.) |
| `branding_text` | string | Shown publicly under each item. Use the brand name or product line. |
| `spending_limit_model` | enum | One of `NONE`, `MONTHLY`, `ENTIRE`. Omit all four omittable budget fields (named under *Campaign groups and the budget they own*, below in this section) in a managed-budget group — anything but `CUSTOM`. Otherwise use `NONE` + `daily_cap` + `daily_ad_delivery_model="STRICT"` for a daily-only budget — one with no monthly or lifetime limit. Use `MONTHLY` or `ENTIRE` + `spending_limit` for monthly cap / lifetime (flight total). **Required only when `campaign_group_id` is absent.** With a group set, it must be **omitted entirely** in any managed-budget group — `FULLY_SHARED` and `AUTOMATIC` / `CPA_BASED_ALLOCATION` alike, not just `AUTOMATIC` — and omitting it there is safe: the campaign carries no budget of its own; the group owns and paces it. In a `CUSTOM` group it is optional, but **optional is not harmless**: omit it and the campaign inherits the group's whole budget as its own limit. See *Campaign groups and the budget they own*, below in this section. (Platform source, checked 2026-11-04; the tool text scopes this to `AUTOMATIC` only.) |
| `bid_strategy` | enum | One of: `MAX_CONVERSIONS`, `TARGET_CPA`, `MAX_VALUE`, `SMART` (= Enhanced CPC in UI), `FIXED`. See Section 4 for the per-strategy field-gate matrix. |

Optional but commonly-set scalars:

| Field | Type | Used for |
|---|---|---|
| `spending_limit` | currency | The cap amount. Required when `spending_limit_model=MONTHLY` (monthly cap) or `spending_limit_model=ENTIRE` (lifetime / flight total). For daily-only caps, use `spending_limit_model="NONE"` plus `daily_cap` instead — see the Maximize Conversions example below. |
| `daily_cap` | currency | Daily spend ceiling. A cap and `BALANCED` pacing cannot coexist, so on create send it with `daily_ad_delivery_model="STRICT"` — with `spending_limit_model="NONE"` for a daily-*only* budget, or alongside a `MONTHLY` / `ENTIRE` limit, which it does not replace. **A change of amount on an update takes a different payload**, with no `spending_limit_model`: see §3 → *Changing a daily budget*. A **first** cap on an update is accepted with no pacing field at all, and the platform switches the campaign to `STRICT` itself — see the `daily_ad_delivery_model` row below, and `skills/manage-campaigns/SKILL.md` step 5. |
| `cpc` | currency | Bid. **Valid only on `bid_strategy=SMART` (Enhanced CPC) or `bid_strategy=FIXED`.** Reject the payload on `TARGET_CPA` / `MAX_CONVERSIONS` / `MAX_VALUE`. |
| `cpa_goal` | currency | Target CPA. **ONLY valid when `bid_strategy=TARGET_CPA`.** Reject otherwise. |
| `cpc_cap` | currency | Optional ceiling on per-click cost. **Valid only on `bid_strategy=MAX_CONVERSIONS`** (last-resort lever; sending it on `TARGET_CPA` / `MAX_VALUE` / `SMART` / `FIXED` returns API 400). See `knowledge/bidding.md` "Bid Ceiling for Maximize Conversions". |
| `roasGoal` (not set here) | number | Target ROAS multiple for `MAX_VALUE`. **Update-only** and **DCO accounts only**. **This plugin does not set it** — don't send it on `create_campaign` or `update_campaign`; it is set on the Realize screen after creation. |
| `start_date`, `end_date` | ISO date | Flight dates. Optional `end_date` means always-on. |
| `tracking_code` | string | UTM scheme / tracking parameters appended to outbound URLs. |
| `comments` | string | Internal notes — link to source plan / ticket. |
| `daily_ad_delivery_model` | enum | `BALANCED` (default — smooths spend across the day; refuses a `daily_cap` sent in the same call) / `STRICT` (tight daily pacing; send it **with** `daily_cap`). **On an update**, a cap sent with no pacing value at all is accepted and the platform switches the campaign to `STRICT` itself — `skills/manage-campaigns/SKILL.md` step 5 owns that case. On a create **into a campaign group** it is required alongside any other budget field — see *Campaign groups and the budget they own*. Matches that file. |
| `traffic_allocation_mode` | enum | Defaults to algorithm-driven. |
| `pricing_model` | enum | `CPC` (standard) or `VCPM` (Display only — locks campaign as Display at create time). See `knowledge/creative.md` for the two-path Native-vs-Display lock-in rule. |
| `is_active` | boolean | **Always `false` on initial create.** Flipped to `true` only after the activation gate (see *Create-with-launch flow* in SKILL.md). |
| `campaign_group_id` | string | Places the new campaign in that group — id from `get_campaign_groups`, sent as a string even though `get_campaign` returns it as a number. **Read the group first:** its dates bound the campaign's (omitted dates take the group's), and how its budget is split decides whether you may send budget fields at all — see the next section. With `campaign_group_id` set, `spending_limit_model` stops being required. |

### Campaign groups and the budget they own

A group's `budget_distribution_method` decides who owns the budget, and getting it wrong is a rejected call, not a warning. Read the group before any create-into-group, and before an update of a campaign in one whenever `skills/manage-campaigns/SKILL.md` → *Updating a campaign* → *Scalars only*, step 3 calls for it.

| `budget_distribution_method` | What it means | What the campaign may send |
|---|---|---|
| `CUSTOM` (the default) | Manual — each campaign keeps its own budget; nothing is auto-allocated. | Its own `spending_limit_model` / `spending_limit` / `daily_cap` / `daily_ad_delivery_model`, as normal — but **omitting them on create does not mean "no budget"**, see the note below the table. Also the only kind of group `update_campaign` can attach a campaign to. |
| `FULLY_SHARED` | The group's budget is shared across its campaigns. A read-only value — writes take `CUSTOM` or `AUTOMATIC` — but an existing group can be on it. Like `AUTOMATIC`, it needs a **limited** group budget and rejects an unlimited one. | **None of the four omittable budget fields** (below). No bid-strategy constraint: `MAX_CONVERSIONS` is **not** required here, unlike `AUTOMATIC`. |
| `AUTOMATIC` | Taboola allocates the group's budget across its campaigns. The group needs a **limited** budget — an unlimited one is rejected. Unlimited means all four at once: `NONE`, no `spending_limit`, no `daily_cap` and no `daily_ad_delivery_model`. Any one of them present makes it limited, so `NONE` with a `daily_cap` is fine. **Pacing alone does not work**: `NONE` with `daily_ad_delivery_model` and no cap counts as limited and is then rejected for the missing cap, so give the group a `daily_cap` or a `spending_limit`. Not every account may select it — two separate account settings must both be on, and the call is rejected with a different message for each. | **None of the four omittable budget fields** (below) — the group owns them and the API rejects them. A campaign here is also **rejected on any bid strategy but `MAX_CONVERSIONS`** — required, not recommended, whatever the public docs and the tool text say. The same is true of a group reading back `CPA_BASED_ALLOCATION`, which is the same group kind under its stored name. The rule, and the account setting and group allow-list that each lift it on their own, live in `knowledge/campaign-structure.md` → *Budget Distributor Behaviour*. |

**In a `CUSTOM` group, omitting the budget fields on create is not "no budget".** If the group's own budget is limited, it copies the group's budget onto the campaign **in full and undivided** — the group's monthly limit if it has one, otherwise its lifetime total, plus the group's daily cap and pacing. Some groups carry only a cap and no overall limit; the campaign then inherits the cap and no total, so read the group and say what the campaign actually ends up with rather than promising an amount that may not exist. A campaign the user pictured as small is then created able to spend the whole group budget, so name the budget it will carry, in money, in the preview. If the group's budget is unlimited instead, the same omission is rejected for a missing `daily_ad_delivery_model`. And sending **any one** of the four makes `daily_ad_delivery_model` and `spending_limit_model` both required, though §1 lists them as optional once a group is set. The safe shapes are: omit all four, having first read the group's budget and said what the campaign will carry; or send a complete budget — `spending_limit_model` and `daily_ad_delivery_model` always, `daily_cap` with `STRICT` pacing, and `spending_limit` **only** with `MONTHLY` or `ENTIRE` — sent alongside `NONE` it is ignored at best, and under `STRICT` pacing the call is rejected outright. (Platform source, checked 2026-11-04; the tool text describes none of this.)

**The four budget fields you must omit** in a managed group are `spending_limit_model`, `spending_limit`, `daily_cap` and `daily_ad_delivery_model`. They lock in **any** managed group — `FULLY_SHARED` and `AUTOMATIC` / `CPA_BASED_ALLOCATION` alike — not only `AUTOMATIC`. Omitting them is safe rather than rejected: the campaign carries no budget of its own; the group owns and paces it. (The platform locks a fifth, `budget_additional_parameters.pace_ahead_factor`, but no tool here can send it, so it is not yours to omit.)

**Read the group per `knowledge/campaign-structure.md` → *Reading a campaign group*** — by id, which returns the budget fields. If `budget_distribution_method` is still absent afterwards, do **not** infer `CUSTOM`: say the group's budget setup could not be confirmed, and do not preview a campaign budget write.

**Write takes two values; a read can return four, and only `CUSTOM` leaves the budget on the campaign.** The full set of values, which of them mean the group owns the budget, and the evidence behind that are in `knowledge/campaign-structure.md` → *Campaign Groups*; the table above covers only what a campaign may send under each budget-distribution value. What matters when composing a write: treat any value other than `CUSTOM`, including one you do not recognise, as managed; if the field is absent after a by-id read, say the budget setup could not be read rather than assuming `CUSTOM`. Setting the field belongs to the campaign-group write tools in §3c, through the same preview-then-confirm gate, and the raw value never reaches the user — `os/guardrails.md` has the plain-English phrasing.

So *"raise the daily budget on campaign 12345"* is not always a campaign-level write: if 12345 sits in a managed-budget group, the budget lives on the group, so the write is `update_campaign_group` (§3c), not `update_campaign` — which would be rejected. Say where the budget actually lives, and that changing it there reaches every campaign in the group, before previewing anything.

**Attach is not move.** On `update_campaign`, `campaign_group_id` can only attach a campaign that is currently in **no** group, and only to a `CUSTOM`-budget group. Moving a campaign between groups, or removing it from one, has no MCP tool — that is a UI action. Never present an attach preview for a campaign that already has a `campaign_group_id`. **Two per-account settings gate it, both off by default, and they fail differently:** one refuses the call; the other lets the attach land **unvalidated** — the group is not checked for existing or for belonging to this account, and the budget-field and bid-strategy checks never run. The `CUSTOM`-only rule still holds either way. So never promise an attach will land, and read the campaign back rather than trusting a clean response (verified against the platform source 2026-11-03).

## 2. Targeting blocks on `create_campaign`

All optional; populate where the request specifies. Item-level targeting does not exist — all targeting is set here.

### Geo

**Country-level (`country_targeting`) is independent.** Among the sub-country dimensions (`region_country_targeting`, `dma_country_targeting`, `city_targeting`, `postal_code_targeting`), pick **at most one** per campaign — mutex applies within that group only. A campaign can have `country_targeting` AND one sub-country dimension simultaneously (e.g., country=US + city=[NYC, LA]); it cannot have two sub-country dimensions at once (e.g., region + city).

| Field | Shape | Resolver |
|---|---|---|
| `country_targeting` | `{type: INCLUDE|EXCLUDE|ALL, value: [ISO-2 codes]}` | `search_geos(dimension=countries)` |
| `region_country_targeting` | `{type: INCLUDE|EXCLUDE|ALL, value: [region IDs]}` | `search_geos(dimension=regions)` |
| `dma_country_targeting` | `{type: INCLUDE|EXCLUDE|ALL, value: [DMA codes]}` | `search_geos(dimension=dma)` |
| `city_targeting` | `{type: INCLUDE|EXCLUDE|ALL, value: [city IDs]}` | `search_geos(dimension=cities)` |
| `postal_code_targeting` | `{type: INCLUDE|EXCLUDE|ALL, value: [postal codes]}` | `search_geos(dimension=postal_codes)` |

### Platform / device

| Field | Shape | Notes |
|---|---|---|
| `platform_targeting` | `{type: INCLUDE|EXCLUDE|ALL, value: [DESK|PHON|TBLT|TV|OTHR|NA]}` | Default per `knowledge/campaign-structure.md` — split by platform group when budget allows. |
| `os_targeting` | `{type, value: [OS names]}` | `search_techno(dimension=operating_systems)` |
| `browser_targeting` | `{type, value: [browser names]}` | `search_techno(dimension=browsers)` |
| `connection_type_targeting` | `{type, value: [WIFI|CELLULAR|...]}` | `search_techno(dimension=connection_types)` |

### Audience

| Field | Shape | Resolver |
|---|---|---|
| `audiences_targeting` | `{state: ALL\|EXISTS, value: [{type: INCLUDE\|EXCLUDE, value: [int IDs]}]}` — **`state` is `ALL` or `EXISTS`, never `INCLUDE`/`EXCLUDE`; those are the inner `type`.** `{state: "ALL", value: []}` clears the block; ids are integers here. | `search_audiences` — every audience on the account, across all subtypes (see `knowledge/audiences.md`) |
| `contextual_segments_targeting` | `{state: ALL\|EXISTS, value: [{type: INCLUDE\|EXCLUDE, value: [int IDs]}]}` — at most one INCLUDE and one EXCLUDE block, no duplicate ids. | `search_contextual_segments` (network-wide marketplace catalogue — demographics, interests, 3P data partners) |
| `lookalike_audience_targeting` | `{state: ALL\|EXISTS, value: [{type: INCLUDE, value: [{rule_id, similarity_level}]}]}` — INCLUDE-only, one outer block. **`similarity_level` ∈ 1, 2, 3, 4, 5, 10, 15, 20, 25, and the valid values differ by seed** (CRM 5/10/15/20/25; pixel 5 only; PBP 1-5 — upstream calls the whole set percentages and does not distinguish the PBP values further). The MCP validates membership of the combined set only and leaves the seed-specific resolution to the server, so a wrong-for-this-seed value passes through — never turn a user's "1% lookalike" into `similarity_level: 1` without establishing the seed. **`knowledge/audiences.md` is canonical for all of this — this row is a write-time quick reference, and on any disagreement that file wins.** | `search_lookalike_audiences` (predictive audiences already on the account) |

### Supply / placement

| Field | Shape | Notes |
|---|---|---|
| `publisher_targeting` | `{type: INCLUDE|EXCLUDE|ALL, value: ["<publisher_id_string>", ...]}` | **Values are strings** — feed the IDs returned by `search_publishers` verbatim; the MCP validator rejects integers. Run the historical-top-N guard in `knowledge/site-management.md` before any EXCLUDE. |
| `publisher_bid_modifier` | `{"values": [{"target": "<publisher_name>", "cpc_modification": <multiplier>}]}` (publisher **name** string, not ID; `cpc_modification` is a multiplier — `1.20` = +20%, `0.90` = −10%) | **ONLY valid on `SMART` (Enhanced CPC) or `FIXED`.** Reject on Maximize Conversions / Target CPA / Maximize Value. |
| `predefined_premium_site_targeting` | enum | `ALL` / `PREMIUM` / `REGULAR`. Confirm account permission before setting. |

### Conversion + dayparting

| Field | Shape | Notes |
|---|---|---|
| `conversion_rules` | `{"rules": [{"id": <integer_rule_id>}, ...]}` (object containing a `rules` list; key is `id` and value is an **integer**, not `rule_id` / string) | Use `get_conversion_rules` to resolve, or `create_conversion_rule` to make one. Required for performance objectives (ONLINE_PURCHASES / LEADS_GENERATION / MOBILE_APP_INSTALL) — see `knowledge/bidding.md` "When the conversion rule isn't ready yet" for the placeholder-rule recipe. Note the type split: the rule `id` is an **integer** here, but `update_conversion_rule`'s own `rule_id` parameter is that same id **as a string**. |
| `activity_schedule` | `{time_zone, days: [{day, hours}]}` | Dayparting. `time_zone` resolved via `list_time_zones`. Don't apply at launch without data (per `knowledge/campaign-structure.md`). |

## 3. Item-level write tools

### `create_native_item` — Sponsored Content / Native

| Field | Type | Notes |
|---|---|---|
| `account_id`, `campaign_id` | string | Both required. |
| `url` | string | Landing-page URL. Required. |
| `title` | string | 60 characters, front-loaded value proposition. Either supply `title` + `description` + `thumbnail_url` together, OR omit all three to trigger server-side crawl. |
| `description` | string | Optional sub-headline. Same all-or-none rule with title + thumbnail. |
| `thumbnail_url` | string | Image URL. Same all-or-none rule. |
| `cta` | `{cta_type}` | Optional. `cta_type` resolved via `list_cta_types`. |
| `creative_name` | string | Always set — this is what the user sees in the UI. |
| `is_active` | boolean | **Always `false` on initial create.** |

### `create_display_item` — Display (1P-hosted or 3P JS tag)

| Field | Type | Notes |
|---|---|---|
| `account_id`, `campaign_id` | string | Both required. |
| `url` | string | Landing-page URL. Required. |
| `ad_tag` | string | Required for 3P JS tags. Raw HTML/JS string — must pass the per-vendor validator server-side. **No `<!DOCTYPE>`, no `<html>`, no `<body>` / `<div>` wrapper, no leading whitespace.** First character must be `<`. |
| `asset_url` | string | Required for 1P-hosted display (uploaded image / motion file). Mutually exclusive with `ad_tag`. |
| `thumbnail_url` | string | Required for 1P-hosted display. Do NOT supply for 3P JS tags — the tag IS the creative. |
| `dimensions` | `[{width, height}]` | Single-entry array. Standard IAB sizes: 300×250, 300×600, 320×50, 728×90, 970×250, 160×600, 720×1280. |
| `creative_name` | string | Always set. |
| `verification_pixel` | string | DV / IAS verification pixel — optional third-party tag. |
| `viewability_tag` | string | DV / IAS viewability tag — optional. |
| `is_active` | boolean | **Always `false` on initial create.** |

### `update_native_item` / `update_display_item`

Same field shapes as the create tools. Use to:

- **Pause an item:** `update_*_item(is_active=false)`.
- **Activate an item:** `update_*_item(is_active=true)` — not available on a rejected ad; fix it first and let it clear review.
- **Swap creative content:** edit `title` / `description` / `thumbnail_url` / `ad_tag` etc.
- **Update landing page:** edit `url`.

Item edits do not change the campaign's locked type — a Display item cannot be converted to Native by editing fields.

### `update_campaign`

Use to edit any campaign field after creation. Common patterns:

| Intent | Field(s) to update |
|---|---|
| Pause / resume campaign | `is_active` — refused in one group case, see *The stored bid strategy is checked on every update*, below this table. |
| Change daily budget | `daily_cap` **alone** — never with `spending_limit_model`; add `daily_ad_delivery_model="STRICT"` when it is the campaign's first cap. Read the campaign first, then run the checks in *Changing a daily budget*, below this table, and `skills/manage-campaigns/SKILL.md` step 5. |
| Move budget cadence to monthly | `spending_limit_model="MONTHLY"` + `spending_limit` (monthly cap amount) |
| Move budget cadence to lifetime / entire flight | `spending_limit_model="ENTIRE"` + `spending_limit` (total amount) |
| Remove a monthly / lifetime limit (move to daily-only) | `spending_limit_model="NONE"` + `daily_cap` **in the same call** — `NONE` with no `daily_cap` in the request body is a 400 even when the campaign already stores one. Add `daily_ad_delivery_model="STRICT"` if the stored pacing is `BALANCED`. Never send `spending_limit` with `NONE`. Only when the user asked for the limit removed — the preview names the limit being dropped, in money. |
| Block / unblock a publisher | `publisher_targeting` (full block-list — pass the new INCLUDE/EXCLUDE set) |
| Add per-publisher bid modifier (Enhanced CPC / Fixed Bid only) | `publisher_bid_modifier` |
| Tighten or broaden targeting | the relevant targeting block (`country_targeting`, `platform_targeting`, etc.) |
| Add a Target CPA on a Maximize Conversions campaign | switch `bid_strategy=TARGET_CPA` + set `cpa_goal`, and nothing else. **Last-resort lever** per `knowledge/bidding.md`; not at launch, never aspirational. Read the campaign first, and the group by id when it carries one — §6 → *Target CPA — switching a live campaign* lists what makes the switch fail and which read each condition needs. |
| Add / change tracking | `tracking_code` |
| Set or change the campaign's conversion goal | `conversion_rules`. **This REPLACES whatever the campaign inherits from its Campaign Group — it is not added to it.** If the campaign is in a group, read the group first and show both sides in the preview: the rules it inherits today, and the campaign-only set it will have afterwards. A user who says "my campaign has no conversion goal" may simply be inheriting one; correct the premise before writing. |
| Put an ungrouped campaign into a group | `campaign_group_id` (string). **Attach only**, and only when the campaign has no `campaign_group_id` today and the target group's `budget_distribution_method` is `CUSTOM`. Read both the campaign and the group first. |

**Changing a daily budget.** Scalars partial-merge, so `spending_limit_model`, `spending_limit` and `daily_ad_delivery_model` keep their stored values. (Platform source and live payloads, checked 2026-12-01.)

- **A daily cap sits alongside a monthly or lifetime limit** — it does not replace one. A change of amount is the cap alone, whatever period the campaign is on.
- **Never add `spending_limit_model="NONE"`.** On `MONTHLY` or `ENTIRE` it overwrites the limit with an effectively unlimited one, which then reads back as `null` and cannot be recovered from the read. Removing a limit on purpose is the separate row above.
- **The new cap cannot exceed the monthly or lifetime limit** — the call is rejected on `daily_limit`. Read the limit first; if the request is over it, name both numbers to the user and send nothing.
- **A cap under the limit can still be refused, on some accounts.** A per-account setting requires the monthly or lifetime limit to be at least N times the daily cap. The ratio is not readable, so do not try to predict it. That refusal arrives on `spending_limit` rather than `daily_limit` — **but the field alone does not identify it**: other refusals name `spending_limit` too, including one that gives a *maximum* the limit must not exceed. Go by the number the message gives and which way it points: pass it on, offer the limit change it implies, and do not re-send the same cap either way (platform source, checked 2026-12-13).
- **Stored pacing `BALANCED` means there is no cap yet** (`daily_cap` reads back as `0.0`). Send `daily_cap` + `daily_ad_delivery_model="STRICT"`, still with no `spending_limit_model`, and preview the pacing change as a second change.
- **Never send `daily_cap: 0` unless the user asked for the cap removed.** Zero removes the cap and takes the campaign off `STRICT` pacing. Never echo a read-back `0.0` — omit the field instead.
- **A deleted campaign rejects the change.** It reads back as `TERMINATED`; say so rather than sending.
- **In a group that owns the budget** — every `budget_distribution_method` but `CUSTOM`, `FULLY_SHARED` included — `daily_cap` is rejected and the write belongs on the group: §1 → *Campaign groups and the budget they own*. Do **not** carry this across to bid strategy, where `FULLY_SHARED` is exempt.

**The stored bid strategy is checked on every update.** A campaign inside an **automatically-split** group (`AUTOMATIC` or `CPA_BASED_ALLOCATION`) that is on anything but `MAX_CONVERSIONS` has every `update_campaign` refused on the bid strategy — a pause, a rename or a targeting edit included, because the stored strategy is re-applied and checked whether or not the request mentions it. It is a rare state: switching a group to an automatic split normally rewrites its members (§3c). Do not retry, and do not tell the user the campaign cannot be paused — say the change is blocked by the campaign's bidding strategy in that group. Moving it to `MAX_CONVERSIONS` in the same call clears the block, but that is a bidding change the user has to approve on its own terms. An account setting or a per-group allow-list can lift the rule, and neither is visible here.

Fields that CANNOT be changed after create:

- `pricing_model` — re-create the campaign instead.
- Campaign type (Native vs Display) — derived from `pricing_model` + first attached item; locked at create. Re-create instead.
- `account_id` — never move a campaign between accounts.
- `campaign_group_id` **once it is set** — the MCP can attach an ungrouped campaign to a group, but cannot move it to another group or detach it. That is a Realize UI action.

## 3b. Account-level write tools — `create_conversion_rule` / `update_conversion_rule`

Field reference for the two account-scoped writes. The workflow, tiers, and account-level consequence rules live in `SKILL.md` → *Conversion rules — account-level writes*; this table carries the shapes and units.

| Field | Type / values | Notes |
|---|---|---|
| `display_name` | string | Unique per account across **all** statuses; must not contain `^`. |
| `type` | `BASIC` / `EVENT_BASED` | **Immutable after create.** `BASIC` pairs with `event_name="page_view"`. (The read also returns `ENGAGEMENT` rules; the write surface cannot create or edit those.) |
| `category` | one of `VIEW_CONTENT`, `SEARCH`, `ADD_TO_CART`, `ADD_TO_WISHLIST`, `START_CHECKOUT`, `ADD_PAYMENT_INFO`, `MAKE_PURCHASE`, `LEAD`, `COMPLETE_REGISTRATION`, `APP_INSTALL`, `SIGNUP`, `CONTACT`, `SUBSCRIBE`, `ENGAGEMENT`, `OTHER` | **Immutable after create.** |
| `event_name` | string | **Immutable after create.** Held by one rule per account **across all statuses**, so retiring the incumbent does not free it (platform source, checked 2026-11-07; this field's own description says otherwise and is wrong today); `BASIC` pairs only with `page_view`. `skills/manage-campaigns/SKILL.md` → *Conversion rules — account-level writes* owns the rule in full: what scopes the check and the ownership test. |
| `condition` | nested tree (`URL_*` / `EVENT_PARAM_*` operators) | **Partial-merge on update** — omitted = kept. Never echo the read payload back. |
| `look_back_window` | integer, **days** (1–30) | Click-through window. |
| `view_through_look_back_window` | integer, **minutes** (1–10080) | "7-day view-through" = `10080`, not `7`. |
| `include_in_total_conversions` | boolean | Account-level blast radius: feeds Total Conversions, which Target CPA / Maximize Conversions bid against. |
| `include_in_total_value` | boolean | **Defaults to `include_in_total_conversions`** when omitted on create. |
| `aggregation_type` | `AGGREGATED` / `LAST_VALUE` | Defaults to `AGGREGATED` (sums values). |
| `effects` | array of `{type, data}` | Values are numeric **strings** (`[{type:"REVENUE", data:"49.99"}]`); pass `[]` for none. |
| `status` (update only) | `ACTIVE` / `DISABLED` / `ARCHIVED` | **Not a create parameter.** The create schema has no `status` and is closed, so sending it fails the whole call — the rule is always created ACTIVE. No delete tool, so retiring = a status change on update (destructive tier). |
| `rule_id` (update only) | numeric id **as a string** | The same id is an **integer** inside `conversion_rules.rules: [{id}]` on campaign writes. |

Read-only fields the update tool rejects as unknown parameters: `id`, `advertiser_id`, `pixel_id`, `exclude_from_campaigns`, `external_id`, `partner`, `tracked_elements`.

## 3c. Campaign-group write tools — `create_campaign_group` / `update_campaign_group`

The workflow lives in `SKILL.md` → *Creating or updating a campaign group*, and the preview tiers in *Confirmation pattern (tiered)*; this section carries the shapes, the units and the traps. The mandatory pre-read is in `knowledge/campaign-structure.md` → *Reading a campaign group*.

Both are **closed schemas** (`additionalProperties: false`), unlike the campaign and item writes: a misspelled field is rejected rather than silently dropped. `update_campaign_group` is a **partial merge** — omit a field and it keeps its stored value. That is the tool's doing, not the API's: it re-sends the attribution windows and budget schedule the API would otherwise clear. Send only what is changing, and never echo a `get_campaign_groups` payload back.

| Tool | Required |
|---|---|
| `create_campaign_group` | `account_id`, `name`, `spending_limit_model` — the budget period is required even when the split is `CUSTOM` |
| `update_campaign_group` | `account_id`, `campaign_group_id` |

**Fields the API manages itself cannot be set**: `status`, `bid_strategy`, `cpa_goal`, `language`.

| Field | Values | Notes |
|---|---|---|
| `account_id` | string | **The owning advertiser** — `search_accounts.account_id`, or a campaign's `advertiser_id`. Never numeric, and never a parent or network account: the group belongs to the advertiser its campaigns do. |
| `name` | string | Group name. **Unique within the account, and the platform enforces it** — a create or rename that collides returns a 400 quoting the name back. It does not tell you which group holds it, so look that up yourself before answering the user. A **deleted** group keeps its name reserved, and the default listing hides deleted groups, so a collision you cannot see in a normal listing is the confusing case: re-query with `statuses=["TERMINATED"]` before telling the user the name is free. Still resolve a group by id rather than by name — uniqueness makes a name lookup *possible*, not reliable, since the name can change under you. (Platform source, checked 2026-11-04; the tool text says nothing about uniqueness.) |
| `marketing_objective` + `kpi` | see *Objective → KPI* below — the objective is **read-only unless a per-account flag is on, and it defaults to off** — so on most accounts sending it at all is rejected, and on an account where it is editable it becomes **required** on create. On an update, read the group first; on a create there is nothing to read, so say up front the objective may be refused. Either way, do not promise the change | **On create they travel together — send both or neither.** The tool rejects a lone objective. On update, send both whenever you change either, rather than trusting the stored one to still pair. |
| `kpi_data` | `{kpi_threshold_value, kpi_goal_value}` | **The field names do not mean what they say.** `kpi_threshold_value` is *"increase spend if CPA is **below** this"*; `kpi_goal_value` is *"reduce spend if CPA is **above** this"*. Both in account currency, both > 0. Feeds recommendations only, and only when `kpi` is CPA **and both are set** — it is not a Target CPA. |
| `conversion_rules` | `{rules: [{id}]}` | Two choices, as in the UI. **Account default:** omit on create, or send `{rules: []}` on update. **Manual:** ACTIVE rule ids from `get_conversion_rules`, and each `id` is an **integer** here — unlike `campaign_group_id`, which is a string. On update, omitting the field keeps the group's current rules. These apply to every campaign in the group that sets none of its own. |
| `group_type` *(read-only, not in the tool schema)* | `ORDER_ID` / `SHARED_BUDGET` / `REPRESENTATIVES` | The **kind** of grouping, not a statement about the budget, and the two are independent. Every campaign group created on a campaign-groups account is set to `SHARED_BUDGET` whatever its `budget_distribution_method` is, so `SHARED_BUDGET` alongside `CUSTOM` is the ordinary case and not a conflict. The other two values are legacy groupings. **Decide budget ownership from `budget_distribution_method` alone.** |
| `budget_distribution_method` | `CUSTOM` or `AUTOMATIC` on write; a read can return more — `knowledge/campaign-structure.md` → *Campaign Groups* lists them | `CUSTOM` (the default) leaves each campaign its own budget; every other value is **managed budget**, where Taboola allocates the group's money and the member campaigns' budget fields are read-only. A managed group needs a **limited** budget, so an unlimited one is rejected — `NONE` with no daily cap and no limit at all. `NONE` plus a `daily_cap` is fine. |
| `spending_limit_model` | `NONE` / `MONTHLY` / `ENTIRE` | Required on create. `MONTHLY` / `ENTIRE` take `spending_limit`. **`NONE` on its own is valid** — that is the unlimited group budget, and it is accepted on a `CUSTOM` split (a managed split rejects it, see the row above). The daily-cap requirement is **conditional**: once you send any one of `spending_limit`, `daily_cap` or `daily_ad_delivery_model` alongside `NONE`, the budget is no longer unlimited and a `daily_cap` becomes mandatory. So send `NONE` alone, or `NONE` with a cap — never `NONE` with pacing and no cap. (Platform source, checked 2026-11-04; the tool text requires the cap unconditionally.) |
| `spending_limit` | number | For the chosen period, in account currency. |
| `daily_cap` | number | Works only with `STRICT` pacing. Send a cap with `BALANCED` and the tool keeps the cap, switches to `STRICT`, and says so in the response. **Send `0` only on its own.** The tool reads `0` as "no cap" and stores it as none; paired with `STRICT` pacing the two contradict each other, and Realize rejects a non-positive cap when pacing is also sent. Omit the field rather than sending 0 with pacing. (Group tool only. On a **campaign**, zero also moves it off `STRICT` pacing — §3 → *Changing a daily budget*.) |
| `daily_ad_delivery_model` | `BALANCED` / `STRICT` | `BALANCED` is the default and allows no cap — switching to it **clears** the group's cap. Switching an already-capped group to `STRICT` re-sends that cap. A new group defaults to `BALANCED`, so a create carrying `daily_cap` flips to `STRICT`. |
| `conversion_configuration` | object *(read-only — not in either tool's schema, and both are closed, so sending it is rejected)* | The group's attribution window — how long after a click or a view a conversion still counts. **Only a by-id read returns it**; the listing leaves it null. `update_campaign_group` re-sends the stored value for you when you omit it, so a partial update does not clear it — but never echo a read payload back. |
| `start_date` / `end_date` | `yyyy-MM-dd` | Start defaults to today on create; omit `end_date` for no end. Campaigns in the group must start on or after, and end on or before — on an update of the campaign as much as on its create. **`start_date` is read-only on an update on most accounts**; see *What the preview must say, beyond the field diff*, below this table. |
| `is_active` | boolean | `false` pauses **the whole group**, `true` resumes it. |

#### Objective → KPI

**The pairing is the MCP tool's rule, not the platform's.** The platform's own KPI enum is flat — eight values with no objective attached — and no objective-to-KPI map appears anywhere in its validation path, so Realize would accept any pair sent to it. The tool is what refuses, with an input error, and the flat eight-value `kpi` enum in the JSON schema will not catch a bad pair on its own. **The allowed pairs are in the tool's own description**, which upstream generates from the same table its validator raises on, so that text cannot fall out of step with the behaviour. Read them there; a copy here could only drift out of agreement with it. Send both or neither, and when you are unsure of a pair, say so rather than guessing — the tool's error names the valid options.

**What the preview must say, beyond the field diff.** A group write is not scoped to one object:

- Changing `budget_distribution_method`, or the budget of a shared group, **updates every campaign in the group**, and switching to `AUTOMATIC` does two things, not one:
  - it takes budget control away from each campaign — their own budget fields stop applying and the API rejects them from then on; and
  - **it rewrites every member campaign's bid strategy to Maximize Conversions.** Realize does this silently as part of the switch, on every campaign in the group — paused, pending and rejected members included; only deleted ones are skipped. It is skipped in exactly three cases. One you can check: the group was **already** on the automatic split, which the by-id read tells you. Two you cannot: the group id is on a global allow-list (empty by default), or the account has **both** bid-strategy opt-out settings on (both off by default). Only the automatic split rewrites bid strategies. A group already on `FULLY_SHARED` rewrites member **budgets** the same way whenever its budget changes, so a shared group is not the safer one — but you cannot switch a group *to* `FULLY_SHARED` from here: the write enum is `CUSTOM` and `AUTOMATIC` only. **The preview must say the rewrite will happen** — state it plainly, before the confirm. Afterwards is where the caution belongs: do not report that it did or did not happen without re-reading the members. A user approving what looks like a budget change must not discover afterwards that every campaign's bidding changed with it.
- **Going back to `CUSTOM` does not undo either.** The group's former budget is split **equally** across its campaigns rather than restored to what each had, and bid strategies are not restored at all. Treat the switch as one-way and say so.
- **A group's `start_date` is read-only on an update on most accounts.** It sits behind a per-account setting that is off by default, and even where that is on the change is refused once the group has started — both come back on `start_date`. So treat moving a group's start as something to try and report, never as a fix to offer (platform source, checked 2026-12-13). The group's `end_date` carries no such lock. **Where a start change does go through, it can move every member campaign that started earlier** to the new date; that fan-out is behind a second, platform-wide setting that is off by default, so do not promise it either way — name it as a possible side effect and check the campaigns afterwards.
- **Changing `conversion_rules` changes what every campaign in the group optimizes toward** — every member that has no rules of its own, which is usually most of them. The preview must say that, in the same breath as the new goal. It is the group write most likely to be read as a small edit.
- `is_active: false` pauses every campaign in the group.
- A group on the **Realize+ beta** (`REALIZE_PLUS`) cannot change `marketing_objective`, `kpi`, `kpi_data` or `budget_distribution_method` — see `knowledge/campaign-structure.md` → *Realize+ beta context*.
- **There is no delete.** Deleting a group terminates all its campaigns, so the supported retirement is `is_active: false`.
- **The response reports anything the tool changed about the request** — the `BALANCED`-plus-cap case above is the common one. Read it back and tell the user what actually landed, rather than repeating the payload you sent.

Read the group first with `get_campaign_groups` — by id, per `knowledge/campaign-structure.md` → *Reading a campaign group* — so the preview shows real current values rather than blanks.

**Counting what it reaches.** No tool lists a group's members — the procedure, and what to say when the account is too large to count, is in `SKILL.md` → *Creating or updating a campaign group*, step 3.

**Say it in the user's words, not the API's.** Field names and enum values do not go in a preview — `os/guardrails.md` carries the approved plain-English phrasing for `budget_distribution_method`, and the same rule applies to every row above. A group preview reads like this:

```
▶ WRITE TARGET: Acme Retail (advertiser_12345_prod)

Pause campaign group "Q4 Prospecting"

This stops all 7 campaigns in the group. None of them will deliver
while the group is paused. Their own settings are not changed.

Proceed?
```

Not: `is_active: true → false on campaign_group_id 778`.

## 3d. Audience write tools — `create_audience` / `update_audience`

The workflow lives in `SKILL.md` → *Creating or updating an audience*, and the preview tiers in *Confirmation pattern (tiered)*; the surface itself — subtypes, reads and their traps — is `knowledge/audiences.md`, which wins on any disagreement. This section carries the shapes and the traps of the writes.

Both are **closed schemas**, and here that matters more than usual: the backend's own deserializer throws on an unknown field, so a name a loose schema dropped would turn a loud upstream 400 into a success that created the *wrong* audience. **The guarantee is top level only.** Keys nested inside `combined_audience_components` are not checked there, so a misspelled nested key is not caught by the schema and is upstream's to reject (verified 2026-12-01).

`audience_type` (`PIXEL` / `COMBINED` / `CUSTOMER_LIST`) selects the endpoint and decides what else is required.

| `audience_type` | Also required on create |
|---|---|
| `PIXEL` | `display_name`, `type`, `category`, `event_name`, `status`, `condition`, `effects`, `include_in_total_conversions`, `include_in_total_value` — required, and for an audience **send `false` for both**, which is what the Realize console sends. They are a conversion-rule concern: setting either true on an audience feeds Total Conversions and so the bidding of every campaign on the account. Send `category: NONE`, `status: ACTIVE` and `effects: []` for the same reason, and `condition: {}` for a BASIC audience with no URL rule. **Optional:** `look_back_window` — how many **whole days** a user stays in the audience after matching. The tool accepts 1–30 and defaults to 30 when omitted. It is days here, unlike a conversion rule's view-through window, which is minutes. |
| `COMBINED` | `audience_name`, `combined_audience_components` (max 4 blocks, at most one `NOT`) |
| `CUSTOMER_LIST` | `audience_name`, `crm_targeting_type`, `crm_file_type`, `file_url` |

**`file_url` is the one field that is dropped rather than refused.** Every other top-level field belonging to another `audience_type` is rejected outright, which is how a wrong payload announces itself. `file_url` is not: on a `PIXEL` or `COMBINED` create, or on any update, it passes the tool schema and the backend alike and is silently ignored. A create that looks accepted can therefore have carried no file at all — send it only on a `CUSTOMER_LIST` create (verified 2026-12-01).

`update_audience` always needs `account_id`, `audience_type` and `audience_id`, and partial-merges. **`CUSTOMER_LIST` updates take a different, five-field body** — `audience_name`, `audience_description`, `exclude_from_campaigns`, `is_archived`, `country` — not the create fields.

**The CRM upload is the one to slow down on.** `crm_targeting_type` accepts **`TARGETING_SUPPRESSION` and nothing else** — a pixel field's description on the same tool tells the caller to upload with `crm_targeting_type: LOOKALIKE`, which the enum rejects (verified 2026-12-01); `crm_file_type` is `EMAIL` or `MOBILE_ADVERTISING_ID` — **the tool's own description also advertises `ZIP_CODE`, and the enum rejects it** (verified 2026-12-01), so do not offer it however the tool text reads. `file_url` must point at the file itself, not a viewer page — a Drive `/view` link, a Docs or Sheets `/edit` link, or any `?usp=sharing` URL is refused. The server fetches the URL and forwards the bytes; the rows never enter the conversation.

  **The file contract, and the one part of it that fails silently** (verified in the source 2026-12-02, header-row behaviour corrected 2026-12-08). The file is **UTF-8** — another encoding is refused before anything uploads — and **one identifier per line**, no header row and no second column. Plain email addresses are hashed to SHA256 on the way; a file already in SHA256 passes through; **MD5 and SHA1 are refused**, named by line number, as is any line that is neither an email address nor a 64-character digest. **The gap to warn about: on an `EMAIL` file, any line containing an `@` is accepted and hashed whole.** So `ada@example.com,Ada` is not caught — it uploads, and simply never matches anyone. An ordinary header (`email`, `email_address`) carries no `@`, so it is refused by line number like any other non-identifier and nothing uploads; the silent case is the second column, not the header. On a `MOBILE_ADVERTISING_ID` file no line is checked — it is only decoded and counted — so a header row or a second column there goes through and is counted as an identifier. Naming the format before the upload is the only thing that catches it. **The 1,000-record minimum is a warning, not a gate**: a smaller file still uploads and the result says it came in under what the Realize console requires, so say it up front rather than relaying it afterwards. An empty file is refused, and so is one over 3,000,000 records. **Say in the preview that customer records are being sent to Taboola, and from which URL, before asking for the confirmation.**

**Traps that make a write look like it worked:**

- **The returned id is often not readable.** A new audience can stay unreadable by its own id long after creation while appearing in the plain listing immediately — so a 404 does **not** mean the create failed, and re-creating is the wrong recovery. For `CUSTOMER_LIST` the returned id is the underlying rule's, a different id from the one the listing shows; find it in the listing by name.
- **`exclude_from_campaigns: true` is an account-wide switch, not an audience setting.** On a `PIXEL` or `CUSTOMER_LIST` audience it suppresses that audience across **the account's campaigns, existing and new** — one boolean, the whole account, except a campaign that already targets the audience. It belongs in the preview in those words, never as a field name. **Setting it back to `false` undoes it only for campaigns that do not exist yet.** Turning it on writes the exclusion onto the account's existing campaigns; turning it off stops *new* campaigns inheriting it and leaves every campaign it was written to excluded. Nothing in the platform clears those rows, but they are not stuck: each comes off with its own `update_campaign`. The rule, the payload shape and its traps are in `knowledge/audiences.md` → *Suppressing an audience account-wide is one write on and many writes off* (confirmed in the source 2026-10-25, re-checked 2026-12-08). Say both halves **before** the confirmation, not after.
- **`exclude_from_campaigns` on a `COMBINED` audience reports success and does nothing** — the tool now refuses it. Exclude the member audiences instead.
- **Immutable after create on `PIXEL`:** `type`, `category`, `event_name`. Changing one returns a read-only error.
- **`combined_audience_components` is full-replace on update**, not a merge.
- **The read payload is not a valid update body** — `id`, `advertiser_id`, `audience_size`, `provider`, `data_type`, `size`, `last_modified_by`, `last_modified_at` are all rejected as unknown.
- **Archiving is the only retirement** — `status: "ARCHIVED"` for a pixel audience, `is_archived: true` for the rest, and no delete endpoint exists for any audience type anywhere. It reverses for pixel and combined audiences but **not** for a `CUSTOMER_LIST`, where the un-archive and every other edit are refused. The full rule, the shape of that refusal and the provenance are in `knowledge/audiences.md` → *Archiving is the only retirement*.
- **Membership is never editable.** Nothing here changes who is in an audience; to change a customer list's members, create a new one from a new file. A new list also matches slowly, so it will be small or empty right after creation.

Read the audience first per `knowledge/audiences.md` → *Reading an audience*, which also carries the subtype traps the preview depends on.

## 3e. Creative Library write tools — `create_creative` / `update_creative` / `create_item_from_creative`

A creative is reusable ad content that lives on the **account**, not on a campaign, and an ad made from
one stays linked to it. That link is the whole point of the library and it is also the whole risk: a
write here reaches campaigns the user did not name.

**Read `get_creatives` first, always.** It returns `ads.ads[]` — the id, campaign id and campaign name
of every ad built from that creative that is not stopped. That list **is** the blast radius, and no
write tool reports it back. A preview that shows only the creative is wrong by construction.

**Not every account has the Creative Library**, and none of these tools says so in advance.
`skills/campaigns/SKILL.md` → *The Creative Library* owns the account-gate rules: how to probe, what
each refusal reads like, and when `creative_ids` is required. Two write-side differences on top of them. Where the library is off,
`create_item_from_creative` answers `403 "creative_id is not supported for this account"` rather
than naming the library. And **DISPLAY creatives sit behind a second account flag**, checked only on
a create or an update of one: `403 "Display items are not enabled for this account"`. Reading them
back is not gated, so a `get_creatives` that returns DISPLAY creatives does not mean you can write one.

### What each tool does

| Tool | Reaches | Gate |
|---|---|---|
| `create_creative` | the library only — no campaign, no ad | full preview |
| `create_item_from_creative` | one campaign — makes an ad from an existing creative | full preview, naming the campaign |
| `update_creative` | **every non-stopped ad made from the creative, in every campaign** | full preview naming the campaigns |

`create_creative` takes `creative_type` — `STATIC_IMAGE` (needs `url`, `title`, `thumbnail_url`),
`PERFORMANCE_VIDEO` (needs `url`, `title`, `video_url`, `fallback_url`) or `DISPLAY` (needs `url`,
`name`, `ad_tag`, `dimensions`, and takes no title, description, thumbnail or cta). The type cannot
be changed afterwards.

### Four behaviours that decide what the preview must say

- **An edit reaches every linked ad, and most edits send them back through review.** `title`,
  `description`, `thumbnail_url`, `url`, `cta`, the video and fallback URLs and the display tag all
  propagate to each ad. Of those, `title`, `description`, `thumbnail_url`, `url`, the video and
  fallback URLs and the display tag also return the ad to `PENDING`
  approval, and there is no draft-and-publish, so the ad stops serving until review clears it.
  Warn about that pause every time: automated review clears some edits at once and a caller
  with approval rights skips the queue altogether, but neither is knowable before the call.
  **A `cta`-only edit is the exception**: it reaches the ads and leaves them approved and serving — and
  it is skipped altogether on an ad whose campaign language has no translation for that CTA, so a
  `cta` edit can quietly reach fewer ads than the preview listed.
  Changes to `name`, `custom_id`, pixels and viewability tags reach no existing ad at all.
  **Say the pause in the preview, with the campaign list** — the user is approving a pause across
  campaigns, not a text change. Do not quote how long review takes: this surface's standing figure
  (`skills/manage-campaigns/SKILL.md` → *Post-write verification*) is the one to give, and a creative
  edit is not faster than any other write.
- **`url` is the exception: it only propagates when the destination really changes.** The comparison
  ignores `http` vs `https`, a leading `www.`, a default port and a path of exactly `/`. A trailing slash deeper in the path is a real difference — `site.com/page/` and `site.com/page` are two destinations. An edit that
  differs only in those reaches no ad, while the reply still reads like a success.
- **An edit that makes the creative identical to another one destroys it.** The two are merged: the
  edited creative becomes `TERMINATED` permanently, its ads move to the other creative, and the reply
  names that other id. **Use the returned id from then on** — the one that was edited is gone. Identity
  is content only: `name`, `custom_id`, verification pixels and viewability tags are not part of it,
  so two creatives differing only in those count as identical. The same matching runs on
  `create_creative`, which returns the existing creative instead of making one — and the pixels,
  viewability tags, `name` and `custom_id` sent with that call are **dropped without an error**.
  Read the creative back rather than trusting the create response.
- **Pixels, viewability tags, `name`, `custom_id` and schedule seed a new ad and then stop tracking.**
  They are copied when `create_item_from_creative` builds the ad; later edits to them on the creative
  do not reach ads that already exist.

`create_item_from_creative` is refused when the creative is already on that campaign, when it is
`NEED_TO_EDIT`, when its schedule falls outside the campaign's, and when the creative type does not
suit the campaign — native and display cannot be mixed. A campaign holds 500 ads.

### Reuse or fresh content?

Prefer `create_item_from_creative` when the user wants the same ad running somewhere else: it keeps
the link, so one later edit updates every copy. Use `create_native_item` / `create_display_item` when
the content is genuinely different. **On an account with the library on, a `create_native_item` whose
content matches an existing creative is linked to it anyway** — so an ad can end up sharing a creative
nobody connected it to, and a later `update_creative` reaches it. Editing one ad's title,
description, image, cta **or landing-page URL** re-links that ad: it moves to a new creative of its
own, or to an existing one the new content matches. The only exemption is a URL edit the destination
comparison treats as unchanged. **If that ad is the creative's only ad the creative is rewritten in place** — unless the new content
matches another creative, in which case the ad moves to that one and the original is terminated.

### Retiring a creative

`delete_creative` exists upstream and is **not wired here** — see `os/guardrails.md` → *Write tools
governed by this gate*. What the agent may say is what Realize's own delete warning says: deleting a
creative that is in use removes its ads from every campaign and stops them immediately, and it
cannot be undone. Reporting history survives either way. That warning also offers to duplicate the
creative first — read the next paragraph before repeating it.

The reversible move is to pause the ads themselves, one item write each, taken from `ads.ads[]`.

**An identical copy of a creative cannot be made anywhere** — a creative is unique by its content on
the account, so neither these tools nor the Realize UI can produce one, and "duplicate it first"
really means *change something and save it as new*. What to offer, and in what order, is written out
once in `skills/manage-campaigns/SKILL.md` → *"Delete this creative"*. Follow it there rather than
improvising from this paragraph.

Four points where these tools' own descriptions disagree with the platform, all checked 2026-12-29.
Follow this section, not the tool text, and say which it is if a user quotes the tool back.

- `update_creative` says an edit "ALWAYS reaches every ad made from this creative" and lists `url`
  and `cta` among the fields. A `url` whose normalised destination is unchanged reaches no ad, and a
  `cta` edit is skipped on any ad whose campaign language has no translation for it.
- `create_creative`'s `custom_id` says it is "Not copied to its ads". It is copied when the ad is
  built; only later edits to it stop propagating.
- `get_creatives` says `creative_ids` is required "on a NETWORK/admin account". Only an admin
  network needs it — see `skills/campaigns/SKILL.md` → *The Creative Library*.

MCP source and Realize platform source, both checked 2026-12-29.

## 4. Per-strategy bid-lever gate matrix

The canonical matrix lives in `knowledge/bidding.md` ("Bid Levers — What's Possible at Each Level"). Quick reference for write payloads:

| Action level | Enhanced CPC (`SMART`) / Fixed Bid | Target CPA | Maximize Conversions | Maximize Value |
|---|---|---|---|---|
| **Campaign-level Target CPA** (`cpa_goal`) | n/a | ✅ | n/a | n/a |
| **Campaign-level CPC bid** (`cpc`) | ✅ (both `SMART` and `FIXED`) | ❌ algo decides | ❌ algo decides | ❌ algo decides |
| **Campaign-level CPC cap** (`cpc_cap`) | ❌ API 400 | ❌ API 400 | ✅ (last-resort) | ❌ API 400 |
| **Campaign-level daily budget** (`daily_cap`; `spending_limit_model="NONE"` travels with it on create, or on a deliberate move to a daily-only budget — never on a change of amount; see the `update_campaign` patterns table in §3 and *Changing a daily budget* under it) | ✅ | ✅ | ✅ | ✅ |
| **Campaign-level monthly / lifetime cap** (`spending_limit` with `spending_limit_model="MONTHLY"` or `"ENTIRE"`) | ✅ | ✅ | ✅ | ✅ |
| **Publisher-level bid boost / de-boost** (`publisher_bid_modifier`) | ✅ | ❌ | ❌ | ❌ |
| **Publisher-level block / unblock / whitelist** (`publisher_targeting`) | ✅ | ✅ | ✅ | ✅ |
| **Item-level bid, priority, weight** | ❌ never | ❌ never | ❌ never | ❌ never |
| **Item-level pause / activate** (`is_active` on the item) | ✅ | ✅ | ✅ | ✅ |
| **Item-level create / edit** | ✅ | ✅ | ✅ | ✅ |
| **Day-parting** (`activity_schedule`) | ✅ | ✅ | ✅ | ✅ |

> **Target ROAS (`roasGoal`)** intentionally has no row in this matrix because **this plugin does not set it** (update-only, DCO accounts only — see scalar field table). If a user asks to set ROAS, say it isn't something you do here and point at the Realize screen.

**Refuse and reframe** any payload that violates the matrix:

- `publisher_bid_modifier` on Maximize Conversions / Target CPA / Maximize Value → reframe as `publisher_targeting` block / whitelist.
- `cpc` on `TARGET_CPA` / `MAX_CONVERSIONS` / `MAX_VALUE` → reframe as `cpc_cap` only if the strategy is `MAX_CONVERSIONS`; otherwise remove (the algorithm decides).
- `cpc_cap` on `TARGET_CPA` / `MAX_VALUE` / `SMART` / `FIXED` → remove (API 400). Only `MAX_CONVERSIONS` accepts `cpc_cap` today.
- Any request to set `target_roas` / `roasGoal` on any write → refuse; route to the Realize UI.
- `cpa_goal` on a non-`TARGET_CPA` campaign → reject; the field only takes effect on Target CPA.
- Any item-level bid / priority / weight field — these don't exist on Realize. Reframe as pause / activate / create / duplicate / edit.

## 5. Discovery + readback tools

### Discovery (resolve every value before any write)

| Tool | Returns | Used for |
|---|---|---|
| `search_accounts(query, page, page_size)` | Account list with opaque `account_id` strings | Resolve account first. `page_size` hard cap = 10. |
| `search_geos(dimension, country_code?)` | Geo entities | Country / region / DMA / city / postal codes. Pick one dimension per call. |
| `search_audiences(account_id, audience_id?, audience_type?, combinable?, search_text?, country_codes?, country_targeting_type?)` | Every audience on the account, across all subtypes | Pixel-built segments, CRM uploads, saved combined audiences. **There is no `query` parameter.** See `knowledge/audiences.md` for the three modes and the traps. |
| `search_lookalike_audiences(account_id, country_code?)` | Predictive audiences already built on the account | Pixel-, CRM- and PBP-seeded. `country_code` is a single ISO-2 code. **There is no `query` parameter**, and seeds are built in the Realize UI — no MCP tool creates one. |
| `search_contextual_segments(account_id, country_codes?, country_targeting_type?)` | Network-wide marketplace catalogue | Demographics, interests, 3P data partner segments. NEVER expected empty for a US-targeted campaign. |
| `search_publishers(account_id, query, publisher_ids?, page?, page_size?)` — `query` is **required**; pass `"*"` to list all | Publisher list | Allow / block list resolution. |
| `get_conversion_rules(account_id, [rule_id], [page], [page_size], [status], [search_text])` | Account conversion rules — a page of them, or one by id | Required for performance objectives. Replaces the deprecated `search_conversion_rules`, which is still live upstream. Also the mandatory pre-read before any conversion-rule write. Paginated (default 25, **max 50**, ordered by rule id; response states the true `total`). **A create's pre-read is one unfiltered page-through to `total`, never a `status`-filtered call.** Both uniqueness rules it checks — `display_name` and `event_name` — run across every status, and there is no `event_name` filter (`search_text` matches `display_name` only), so the event half cannot be narrowed at all. `status="ACTIVE"` is unsound here, not just lossy: it clears a name the create then rejects. **Then match on `advertiser_id`, not on the name alone** — this listing spans the parent network and the account's own children while both uniqueness checks are scoped to the single account, so a row another account owns is not a collision and refusing on it blocks a legal create. `search_text=<display_name>` with no `status` remains the cheap route when the name is all you need to settle — compare names **exactly** (it is a *contains* match) and page if `total` exceeds a page. An unfiltered listing is also what ownership reporting needs. |
| `search_techno(dimension, os_family?)` — no `query`; `os_family` is needed for `operating_system_versions` | Techno entities | OS / browser / connection types. |
| `list_cta_types()` | CTA enum values | Native item `cta.cta_type`. |
| `list_time_zones()` | Time zone enum values | Dayparting `activity_schedule.time_zone`. |

### Readback (after writes)

| Tool | Returns | Use after |
|---|---|---|
| `get_campaign(account_id, campaign_id)` | Full campaign object | Single-campaign readback after `create_campaign` or `update_campaign`. |
| `list_campaigns(account_id, page?, page_size?)` | One **page** of campaigns — `page_size` caps at **10** | Account-level rollup after a batch create. **Page until a short page**: after creating 12 campaigns a single call returns 10 and reads as complete. |
| `list_items(account_id, campaign_id)` | All items on a campaign | After `create_*_item` / `update_*_item`. |
| `get_item(account_id, campaign_id, item_id)` | Single item | After a targeted item edit. |

## 6. Common payload patterns

### Maximize Conversions campaign with conversion rule

```
create_campaign(
  account_id=<id>,
  name="<name>",
  marketing_objective="ONLINE_PURCHASES",
  branding_text="<brand>",
  spending_limit_model="NONE",            # enum: NONE | MONTHLY | ENTIRE — NONE = daily-only budget, with daily_cap below
  daily_cap=<daily_cap_currency>,         # 10–15× CPA goal at setup, ≥ 10× once stable
  daily_ad_delivery_model="STRICT",       # send alongside daily_cap
  bid_strategy="MAX_CONVERSIONS",
  pricing_model="CPC",
  conversion_rules={"rules": [{"id": <resolved_rule_id_int>}]},
  country_targeting={"type": "INCLUDE", "value": ["US"]},
  is_active=False,
)
```

### Target CPA — switching a live campaign

A campaign reaches Target CPA by being switched onto it from Maximize Conversions once it has stabilised — a **last-resort lever**, not a routine step (`knowledge/bidding.md`). **Send the strategy and its goal, nothing else.**

```
update_campaign(
  account_id=<id>, campaign_id=<id>,
  bid_strategy="TARGET_CPA",
  cpa_goal=<currency>,                    # ~20% above the campaign's average post-click CPA over the last 7 days, then step down (see knowledge/bidding.md)
)
```

**Read the campaign before sending it — and the group, which `skills/manage-campaigns/SKILL.md` → *Updating a campaign* → *Scalars only*, step 3 requires for any bid-strategy change.** Four conditions refuse the switch, and the third is a field on the group that no campaign read returns. The first two are campaign fields the platform resolves from the request first and the stored campaign second — so a value you do not send is still the value that gets checked. The last is account-gated and cannot be read ahead (platform source, checked 2026-12-01):

| Condition | What happens | What the switch needs |
|---|---|---|
| `traffic_allocation_mode` is `EVEN` | 400, `trafficAllocation mode cannot be set to EVEN using bid_strategy of TARGET_CPA` | Send `traffic_allocation_mode="OPTIMIZED"` in the same call — and say in the preview that even item rotation is being turned off, because that is a second change. |
| `marketing_objective` is `DRIVE_WEBSITE_TRAFFIC` or `BRAND_AWARENESS` | 400 on `marketingObjective` | Send a compatible `marketing_objective` in the same call — ask the user which one; do not pick it yourself. The reverse direction is in §1. |
| The campaign is in an **automatically-split** group — `budget_distribution_method` of `AUTOMATIC` or `CPA_BASED_ALLOCATION`, read from the **group**, not the campaign | Refused on the **strategy itself**, not just the budget fields — that group kind takes only `MAX_CONVERSIONS`, unless an account setting or allow-list you cannot see lifts it | Say Target CPA is normally not available while the campaign sits in that group, and do not compose the call unprompted. **Leaving `bid_strategy` out does not avoid it** — see *The stored bid strategy is checked on every update* in §3. `FULLY_SHARED` and `CUSTOM` carry no such rule. Rule and exemptions: `knowledge/campaign-structure.md` → *Budget Distributor Behaviour*. |
| No pixel and no S2S installed, or no active conversion rule | Refused on `bid_strategy` | A working conversion setup first. Account-gated, so it does not fire everywhere — treat it as a refusal the agent should be able to explain, not predict. |

**A stored `cpc_cap` is dropped by the switch, silently.** `cpc_cap` only exists on Maximize Conversions, so moving off it clears the stored value and the call still succeeds. Say so in the preview — it does not come back if the user later returns to Maximize Conversions.

**Do not carry the budget block over from the create payload above.** Scalars partial-merge, so omitting the budget fields keeps the campaign's own budget, and `bid_strategy=TARGET_CPA` requires only `cpa_goal`. Two reasons it matters:

- **`spending_limit_model="NONE"` means *no overall cap*.** Sent with a `daily_cap`, as the create sketch does, it goes through — and on a campaign currently on `MONTHLY` or `ENTIRE` it overwrites the monthly or lifetime limit with an effectively unlimited one, which then reads back as `null`. The user approved a bid-strategy switch and got an uncapped budget. (Sent *without* a `daily_cap` it is a 400 instead: the validator reads the request body, so a daily cap already on the campaign does not satisfy it.)
- **`daily_cap` at 10–15× is the *setup* range.** A campaign stable enough to move to Target CPA is past setup, where the floor is 10×, so sending it here is a raise of up to ~50% — well over the 20%-at-a-time limit in `knowledge/budget.md`, and bundled into a change the user asked for on bidding.

A budget change alongside the switch is a **separate write with its own preview**, stating the before → after amount and which budget period the campaign ends up on. The new `cpa_goal` is ~20% above actual CPA, so a campaign whose daily budget is exactly 10× its actual CPA is now under 10× the new goal: say that, and let the user decide — do not fold the raise into the switch.

### Target CPA campaign (creating one)

```
create_campaign(
  ...,
  bid_strategy="TARGET_CPA",
  cpa_goal=<currency>,                    # required on create whenever bid_strategy is TARGET_CPA
  spending_limit_model="NONE",            # omit this and the next two lines in a managed-budget group — see §1
  daily_cap=<10–15× cpa_goal>,            # setup range; 10× is the floor once stable
  daily_ad_delivery_model="STRICT",       # required when daily_cap is set
  is_active=False,
)
```

`knowledge/bidding.md` says not to launch on Target CPA — lead with Maximize Conversions and switch once the campaign has stabilised. That timing is guidance: the platform does not check volume, and nothing refuses a create for being early. The create **can** still be refused, by the `EVEN`, objective and automatically-split-group rules in the table above, and on some accounts by the conversion-setup rule — all of which apply here too. If the user asks for Target CPA at launch anyway, say the campaign has no history yet to measure against the numbers in *Critical Target CPA Rules*, then build the payload rather than refusing. The daily-budget floor in `SKILL.md` still applies to the budget itself.

### Maximize Value campaign

```
create_campaign(
  ...,
  marketing_objective="ONLINE_PURCHASES",
  bid_strategy="MAX_VALUE",
  conversion_rules={"rules": [{"id": <resolved_rule_id_int>}]},   # purchase event with value reporting
  is_active=False,
)
```

> ROAS target (`roasGoal` in the API) is **update-only** and **DCO accounts only**, and **this plugin does not set it**. Don't send it on `create_campaign`. If a user asks to set ROAS, say it isn't something you do here and point at the Realize screen.

### Enhanced CPC (SMART) with per-publisher bid modifiers

```
create_campaign(
  ...,
  bid_strategy="SMART",
  cpc=<base_bid>,
  publisher_bid_modifier={
    "values": [
      {"target": "<publisher_name>", "cpc_modification": 1.20},   # +20% — multiplier, not delta
      {"target": "<publisher_name>", "cpc_modification": 0.90},   # -10%
    ],
  },
  is_active=False,
)
```

### Fixed Bid VCPM Display campaign

```
create_campaign(
  ...,
  marketing_objective="BRAND_AWARENESS",
  bid_strategy="FIXED",
  pricing_model="VCPM",          # locks campaign as Display at create
  cpc=<per-1000-viewable-impression rate>,   # NOT a click bid on VCPM
  is_active=False,
)
# Then attach Display items only:
create_display_item(
  account_id=<id>, campaign_id=<id>,
  ad_tag="<allowlist-matching tag, first char '<'>",
  dimensions=[{"width": 300, "height": 250}],
  url="<lp_url>",
  creative_name="<name>",
  is_active=False,
)
```

### Pause a live campaign

```
update_campaign(
  account_id=<id>, campaign_id=<id>,
  is_active=False,
)
```

### Block a publisher mid-flight

The full chain — name resolution via `search_publishers`, historical-top-N guard, get → merge → preview-with-resolved-names → confirm → write → verify — is the canonical recipe in **[`skills/manage-campaigns/SKILL.md` → "Publisher block-list edits — recipe"](../SKILL.md)**. Payload-shape sketch only (see SKILL.md for the AskUserQuestion confirm gate, unblock + whitelist-mode-switch cases, and the side-by-side preview):

```
# After resolving names → IDs via search_publishers and reading current state via get_campaign:
# Publisher IDs are STRINGS — pass them verbatim from search_publishers, do not coerce to int.
new_block = list(dict.fromkeys(current.publisher_targeting.value + ["<publisher_id_string>"]))    # de-dupe, preserve order
update_campaign(
  account_id=<id>, campaign_id=<id>,
  publisher_targeting={"type": "EXCLUDE", "value": new_block},
)
```

## 7. Common failure modes

| Symptom | Likely cause | Fix |
|---|---|---|
| `400 Unsupported tag` from `create_display_item` | 3P vendor not configured for this account — cannot self-correct | Route the user to their Account Manager (or `support@taboola.com`) for vendor enablement. **Do not retry**; do not strip the wrapper (it won't help). |
| `400 Invalid html tag structure` from `create_display_item` | Markup is wrapped or malformed | Strip everything before the first ad-tag element (no `<!DOCTYPE>`, no `<html>` / `<body>` / `<div>`, no leading whitespace), then retry. |
| `create_campaign` rejected — "conversion rule required" | Performance objective without an attached rule | Attach an existing rule (`get_conversion_rules`), create one (`create_conversion_rule`, through the write gate), or stage with a placeholder per `knowledge/bidding.md` "When the conversion rule isn't ready yet" recipe. |
| `create_campaign_group` / `update_campaign_group` rejected — "the Group Name … already exists" | Group names are unique per account, and a **deleted** group keeps its name reserved | Re-query with `search_text`, then with `statuses=["TERMINATED"]`; name the group holding it, say whether it is deleted, and ask for another name |
| `create_conversion_rule` rejected — duplicate event | Some rule on the account already holds that `event_name` — **any status and any type**, not just an ACTIVE `EVENT_BASED` one | Update the incumbent, or pick a different `event_name`. Do **not** disable or archive the incumbent to force the create through: it does not free the name (the check reads every status), and it stops reporting for every campaign using it. Surface the choice to the user. |
| `update_conversion_rule` returns not found | Usually the rule is owned by another account — the `account_id` sent is not the rule's `advertiser_id`. A child can *read* a parent's rule by id, so the read succeeding is what makes this easy to hit. Otherwise the `rule_id` is wrong, or the rule sits on an account this one cannot see | Read the rule by id first. **If the read returns it, the rule is not missing — do not report it as deleted**: update works only through the owning account, so re-target to its `advertiser_id` with a fresh `▶ WRITE TARGET` header and its own confirmation, or stop and say whose rule it is. If the read finds nothing either, the id is wrong **or** the rule belongs to an account this one cannot see — a single-rule read reaches only this account, its parent and its children. Say that; do not call it deleted (platform source, 2026-12-02) |
| `update_conversion_rule` rejected — unknown parameter | A `get_conversion_rules` payload was echoed back | Build a minimal payload of only the changed fields. `id`, `advertiser_id`, `pixel_id`, `exclude_from_campaigns`, `external_id`, `partner`, `tracked_elements` have no parameter on the update tool. |
| `update_conversion_rule` returns READONLY, naming `eventName` | An immutable field changed — `type`, `category`, or `event_name` | The error may name `eventName` even when `type` was what you changed, so don't chase the named field. Resending an immutable field *unchanged* is fine; changing it requires a **new rule under a different `event_name`** — the old rule keeps its event name in every status, so retiring it does not free the name for the replacement. |
| `get_conversion_rules` fails with a tool-result overflow error and a file path | A single page was still too large for the tool-result cap on a rule-heavy / NETWORK account (observed 278 rules / ~270 KB unfiltered) | **Lower `page_size` (max 50) and retry** — that is the first fix now that the read is paginated. If it still overflows, read the dumped file in slices (or search it with the `Grep` tool) and run the collision + ownership checks against it. Do not retry unmodified at the same `page_size`, do not skip the pre-read, do not treat the overflow as "no rules". |
| Item creation succeeds but item shows wrong campaign type in UI | Created a Native item on a campaign destined for Display (or vice versa) | Item locks campaign type irreversibly. Pause the wrong-type campaign and create a fresh one with the intended type. See `knowledge/creative.md` "If a Native campaign was created by mistake when Display was wanted". |
| `create_campaign`, or an `update_campaign` that brings a campaign back into service (most often `is_active: true`), rejected about a limit — either the number of campaigns active at once, or the number created today, which the message may word as the network's | Both are limits on the account — or, for the created-today one, on its network — and not state on the campaign. The two are one check — a write faces both or neither. Which writes face it: `SKILL.md` → *Scalars only (e.g., budget bump, bid change, name change)*, step 2e. The platform's message names the limit and its number, but the API's rendering of it was not traced — match on meaning, not on an exact string | Do not resend it as it stands. What to say for each limit is in that same step 2e: the active-at-once one is cleared by the user pausing a counted campaign, the created-today one only by time. Unlike the cannot-be-paused row, both can be sent again once the limit is clear. Report neither as a campaign that cannot be resumed, nor as a fault in the payload. (Platform source, checked 2026-12-08.) |
| `update_campaign` rejected on `is_active`, saying the campaign cannot be paused or resumed in its current state | The campaign's stored status is rejected or terminated. The platform gates on that, not on the `status` the read returns — which is a display value that can show pending approval, an ad-server setup state, frozen or a terminated group over the top of it — but not depleted, which is the stored status showing through rather than a mask | **Do not retry.** This is the exception to the MCP's general guidance to fix the input and resend after a validation error: nothing in the payload is wrong and a resend fails identically. Name the campaign, say the likely cause is a rejection or termination the displayed status masked, and move on. `get_campaign` → `policy_review.reject_reason_description` gives the readable reason when there is one; it may be stale, so offer it as the reason on record rather than as proof of the cause, and never show `reject_reason`. (Platform source, checked 2026-12-08.) |
| `cpc` field accepted but ignored on Maximize Conversions / Target CPA / Maximize Value | The algorithm sets the bid on fully-automated strategies — `cpc` is silently dropped | Don't set `cpc` on these strategies. If a ceiling is needed, use `cpc_cap` (last-resort). |
| `update_campaign` rejected on `marketing_objective` | One of three things, none of them "locked at create" | A campaign's objective **is** editable. Check, in order: the credentials lack the edit permission (403); the new objective is `DRIVE_WEBSITE_TRAFFIC` or `BRAND_AWARENESS` while `bid_strategy` is `TARGET_CPA`, which is refused — send both in one call; or the tool's own description warns that some transitions are refused mid-flight — no platform check backs that one, so treat it as the tool's claim rather than a known rule. Never answer with a re-create. |
| Server-side crawl returns wrong creative for a Native item | Supplied `url` differs from the canonical page, or the page is JS-rendered without server-side meta | Supply `title` + `description` + `thumbnail_url` explicitly rather than relying on crawl. |

## 8. Cross-references

| File | Purpose |
|---|---|
| `knowledge/bidding.md` | Bid strategy mechanics, Bid Levers matrix (canonical), Learning-Period Guard, KPI → objective mapping. |
| `knowledge/budget.md` | 10–15× CPA rule, pacing, scaling, depletion-miss investigation. |
| `knowledge/campaign-structure.md` | Native vs Display lock-in (two-path), platform/device splits, Campaign Groups, Realize+ context. |
| `knowledge/audiences.md` | The audience surface — subtypes, the three read modes, what each read returns, and the traps the write previews depend on. Canonical on any disagreement. |
| `knowledge/creative.md` | Sponsored Content + Display creative strategy, Gen AI AdMaker, landing pages, creative review, testing, fatigue. (Display item payload shape — `ad_tag` 3P vs `asset_url` + `dimensions` 1P — lives in `knowledge/targeting.md`. Wilson-score creative ranking lives in `skills/optimize-campaign/references/optimization-flow.md` §3.) |
| `knowledge/targeting.md` | Marketplace vs account-resident audiences, Tier-1 markets, 6-dimension narrow-targeting diagnostic, small-market caveat. |
| `knowledge/site-management.md` | Historical-top-N publisher block guard, block-attribution framework. |
| `knowledge/brand-safety.md` | DV / IAS pre-bid, topic exclusions. |
| `knowledge/tracking.md` | Taboola Pixel / S2S, conversion-event design, troubleshooting. |
| `knowledge/custom-rules.md` | SpendGuard + Custom Rules (UI-only today). |
| `knowledge/reach-estimation.md` | Pre-launch reach estimation via `mcp__realize-mcp__get_campaign_reach_estimate` — use before `create_campaign` to validate the planned targeting won't be too narrow to deliver. |
