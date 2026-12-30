#!/usr/bin/env bash
# Realize ToolKit — brand and guardrail linter.
# Runs against every tracked text file in the repo, in three scopes (see
# "Target sets" below). Exits non-zero on any FAIL. WARN lines do not block.
#
# Usage:
#   scripts/brand-check.sh             # check the repo
#   scripts/brand-check.sh --verbose   # show every match line
#
# Aligned with the Apr 2026 Realize Brand Guardrails for LLM Outputs.

set -u
export LC_ALL=C

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERBOSE=${1:-}

fail_count=0
warn_count=0
warn_hits=0

# Set EXCLUDE to a URL regex immediately before a scan. Each hit line has the
# matching URLs removed and is then re-tested against the rule: the line
# survives only if nothing outside the URL matched. Dropping the whole line
# instead would let a prose use of a banned word hide behind an exempt link on
# the same line. EXCLUDE is consumed and cleared by the next scan of either
# kind.
EXCLUDE=""

# Remove the EXCLUDE urls from each hit line, keep the lines that still match.
apply_exclude() {
    local pattern="$1" hits="$2" line
    printf '%s\n' "$hits" | while IFS= read -r line; do
        [ -n "$line" ] || continue
        if printf '%s\n' "$line" | sed -E "s#${EXCLUDE}##g" | grep -qaiE "$pattern"; then
            printf '%s\n' "$line"
        fi
    done
}

say() { printf '%s\n' "$*"; }

scan_fail() {
    local label="$1" ; shift
    local pattern="$1" ; shift
    local -a targets=("$@")
    local hits
    hits=$(grep -HaniE "$pattern" "${targets[@]}" 2>/dev/null || true)
    if [ -n "$EXCLUDE" ]; then
        hits=$(apply_exclude "$pattern" "$hits")
        EXCLUDE=""
    fi
    if [ -n "$hits" ]; then
        fail_count=$((fail_count + 1))
        say "FAIL  [$label]"
        if [ "$VERBOSE" = "--verbose" ]; then
            printf '%s\n' "$hits" | sed 's/^/        /'
        else
            printf '%s\n' "$hits" | sed 's/^/        /' | head -n 3
            local extra
            extra=$(printf '%s\n' "$hits" | wc -l | tr -d ' ')
            if [ "$extra" -gt 3 ]; then
                say "        … and $((extra - 3)) more (run with --verbose to see all)"
            fi
        fi
    fi
}

scan_warn() {
    local label="$1" ; shift
    local pattern="$1" ; shift
    local -a targets=("$@")
    local hits
    hits=$(grep -HaniE "$pattern" "${targets[@]}" 2>/dev/null || true)
    if [ -n "$EXCLUDE" ]; then
        hits=$(apply_exclude "$pattern" "$hits")
        EXCLUDE=""
    fi
    if [ -n "$hits" ]; then
        local total
        total=$(printf '%s\n' "$hits" | wc -l | tr -d ' ')
        warn_count=$((warn_count + 1))
        warn_hits=$((warn_hits + total))
        say "WARN  [$label] — $total $([ "$total" -eq 1 ] && echo hit || echo hits)"
        if [ "$VERBOSE" = "--verbose" ]; then
            printf '%s\n' "$hits" | sed 's/^/        /'
        else
            printf '%s\n' "$hits" | sed 's/^/        /' | head -n 3
            if [ "$total" -gt 3 ]; then
                say "        … and $((total - 3)) more (run with --verbose to see all)"
            fi
        fi
    fi
}

# ---- Target sets ----
#
# Everything in this repo is published, so the file base is every tracked text
# file, not the handful of folders the agent loads at runtime. A codename in
# the changelog, a colleague's name in a test, or an internal term in a
# manifest is exactly as public as one in a skill.
#
# Three scopes, widest first:
#
#   ALLFILES  every tracked text file except this script, which has to spell
#             out the strings it bans.
#   LEAK      ALLFILES minus /os, the rulebook, which cites banned codenames
#             and internal names in order to forbid them.
#   VOICE     the advertiser-facing surface only: knowledge, docs, skills,
#             agents, README, INSTALL and the install manifests.
#
# The split is what makes the wide file base usable. Leak rules — internal
# codenames, team names, employee emails, internal data stores and schema —
# run on LEAK or ALLFILES, because those strings are never acceptable wherever
# they sit. Voice rules — brand naming, framing, deprecated feature names —
# run on VOICE only: the changelog and the test scenarios describe the rules,
# so scanning them for the words the rules ban finds nothing but the rules.

ALLFILES=()
while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    case "$rel" in
        */) continue ;;
        *.png|*.jpg|*.jpeg|*.gif|*.ico|*.pdf) continue ;;
        scripts/brand-check.sh) continue ;;
    esac
    if [ -f "$ROOT/$rel" ]; then
        ALLFILES+=("$ROOT/$rel")
    else
        # Deleted but still tracked, a broken symlink, a link to a directory,
        # a submodule, or a name git quotes even with core.quotePath=false.
        # (A symlink to a regular file is followed and scanned normally.)
        # Fail loudly rather than skipping: a silent skip is an unscanned file, which is the exact
        # failure this scan exists to prevent.
        fail_count=$((fail_count + 1))
        say "FAIL  [Not a regular file — not scanned]"
        say "        $rel"
    fi
done < <(
    (
        git -C "$ROOT" -c core.quotePath=false ls-files --cached --others --exclude-standard 2>/dev/null \
        || (cd "$ROOT" && find . -type f -not -name .git -not -path '*/.git/*' \
                -not -path '*/node_modules/*' | sed 's|^\./||')
    ) | sort -u
)

if [ "${#ALLFILES[@]}" -eq 0 ]; then
    say "No files to scan."
    exit 1
fi

LEAK=()
for f in "${ALLFILES[@]}"; do
    case "$f" in
        "$ROOT"/os/*) ;;
        *) LEAK+=("$f") ;;
    esac
done

VOICE=()
for f in "${ALLFILES[@]}"; do
    # Voice rules judge prose a reader sees, so code is out: a test fixture
    # carrying "$12.40 CPA" is not advertiser-facing copy. Code stays in LEAK.
    case "$f" in
        *.js|*.sh|*.yml|*.yaml) continue ;;
    esac
    case "$f" in
        "$ROOT"/knowledge/*|"$ROOT"/docs/*|"$ROOT"/skills/*|"$ROOT"/agents/*) VOICE+=("$f") ;;
        "$ROOT"/README.md|"$ROOT"/INSTALL.md) VOICE+=("$f") ;;
        "$ROOT"/CONTRIBUTING.md|"$ROOT"/SECURITY.md|"$ROOT"/CODE_OF_CONDUCT.md) VOICE+=("$f") ;;
        "$ROOT"/.claude-plugin/*.json|"$ROOT"/.codex-plugin/*.json) VOICE+=("$f") ;;
    esac
done

if [ "${#LEAK[@]}" -eq 0 ] || [ "${#VOICE[@]}" -eq 0 ]; then
    say "A scope resolved to zero files — refusing to report a clean run."
    exit 1
fi

say "Realize ToolKit brand-check"
say "==========================="
say "Scanning ${#ALLFILES[@]} file(s): ${#LEAK[@]} for leaks, ${#VOICE[@]} for voice."
say ""

# ---- FAIL checks ----

# 1. Brand naming violations
scan_fail "Banned brand naming"             '\b(taboola realize|realize by taboola|realize ads|taboola ads)\b' "${VOICE[@]}"
scan_fail "Realize as a verb"               '(realize\s+your\s+(campaigns|goals|potential)|realize\s+more\s+conversions|help\s+advertisers\s+realize)' "${VOICE[@]}"

# 2. Privacy / safety absolute claims
scan_fail "Absolute privacy / safety claim" '(100%\s+brand\s+safe|gdpr\s+compliant|no\s+cookies\s+needed|we\s+don'\''t\s+collect\s+any\s+data|fully\s+anonymous\s+targeting|we\s+track\s+users\s+across\s+the\s+web|we\s+know\s+everything\s+about)' "${VOICE[@]}"

# 3. Banned codenames and schema (enforced as a defense-in-depth layer alongside guardrails.md → Banned brand variations / Internal field names)
# The codename survives in exactly one place: a live public address on
# developers.taboola.com that the Codex manifest points at for support. That is
# a published location, not naming we control. Pinned to that exact host and
# path prefix: any other host, an internal wiki among them, still fails.
EXCLUDE='https://developers\.taboola\.com/backstage-api/[A-Za-z0-9._~/%?&=+-]*'
scan_fail "Banned codename: Backstage"      '\bbackstage\b' "${LEAK[@]}"
scan_fail "Banned codename: blindspot"      '\bblindspot\b' "${LEAK[@]}"
scan_fail "Banned schema / column names"    '\b(syndicator_id|affiliate_id|unip_rules|campaign_history)\b' "${LEAK[@]}"
scan_fail "Internal data-store: Vertica"    '\bvertica\b' "${LEAK[@]}"
scan_fail "Internal data-store: trc schema" '\b(from\s+trc\.|trc\.(sp_|unip_|agg_))' "${LEAK[@]}"
# Match employee-shaped emails (first.last@taboola.com) but NOT support@/billing@ aliases.
# Requires at least one dot in the local part.
scan_fail "Internal Taboola employee email" '[a-z][a-z.-]*\.[a-z]+@taboola\.com' "${LEAK[@]}"
# Note: item_id removed from this list in the plugin's copy of the linter — it's a public MCP tool parameter name (clients pass it to get_item). It remains banned in the toolkit's linter where it refers to internal schema columns.

# 4. Repo / authorship leaks (always)
scan_fail "Inline Project Mastery citation" 'Source:\s*Project Mastery' "${ALLFILES[@]}"
scan_fail "Internal team-member names"      '\b(amit|katherine|aviv|eyal|maayan|tzuf)\b' "${ALLFILES[@]}"
scan_fail "Hannah as internal name"         '\bHannah\b' "${ALLFILES[@]}"
scan_fail "Abby identity leak"              '\b(abby|i am abby)\b' "${ALLFILES[@]}"

# 5. Legacy category framing and banned positioning
scan_fail "Legacy category framing"         '\b(content\s+discovery\s+platform|content\s+discovery\s+product|recommendation\s+engine|content\s+recommendation|moments\s+of\s+next|ltv\s+platform|full[- ]funnel\s+platform|full[- ]funnel|native[- ]only\s+(platform|network)|realize\s+feed)\b' "${VOICE[@]}"
scan_fail "Banned funnel framing"           '\b(top\s+of\s+funnel|upper\s+funnel|tofu)\b' "${VOICE[@]}"
scan_fail "Banned positioning"              '\b(brand\s+sentiment|cookie\s+deprecation|awareness\s+platform|branding\s+platform)\b' "${VOICE[@]}"

# 6. Legacy perceptions (the fear list)
scan_fail "Legacy perceptions"              '\b(chumbox|clickbait|scam\s+ads?|spam\s+ads?|low[- ]quality\s+(traffic|ads?)|low\s+visibility\s+ads?|questionable\s+ad\s+quality|old[- ]school\s+content)\b' "${VOICE[@]}"

# 6b. Publisher-character framing (see os/guardrails.md → Publisher and site framing).
# Catches qualitative judgments applied to publisher inventory in static content.
# Runtime is governed by the guardrail; this is build-time defense-in-depth.
scan_fail "Publisher-character framing"     '\b(junk|garbage|trash|crap|sketchy|shady|spammy|dodgy|dirty|rotten)\s+(site|sites|publisher|publishers|inventory|supply|placement|placements|traffic)\b' "${VOICE[@]}"
scan_fail "Publisher-character framing"     '\b(bad|poor|low[- ]quality|low[- ]grade|cheap|junky|garbage|trash(y)?)\s+(site|sites|publisher|publishers|inventory|supply)\b' "${VOICE[@]}"
scan_fail "Rescue / salvage framing"        '\b(rescue|salvage|write[- ]off|write[- ]offs?)\s+(this|the|some|those)?\s*(site|sites|publisher|publishers|inventory|supply|campaign|campaigns)\b' "${VOICE[@]}"

# 6c. Reader framing (see os/guardrails.md → Reader framing — the operator, not a relay through them).
# Catches AM-relay posture in static content. Runtime is governed by the guardrail;
# this is the build-time net. Possessive "your client" stays valid for agency context.
scan_fail "AM-relay framing — verbs at the advertiser"   '\b(ask|tell|warn|remind|advise|inform|push|instruct|encourage)\s+(the\s+)?(advertiser|client)\b' "${VOICE[@]}"
scan_fail "AM-relay framing — modal at the advertiser"   '\bthe\s+(advertiser|client)\s+(should|must|needs\s+to|has\s+to|will\s+need\s+to)\b' "${VOICE[@]}"
scan_fail "AM-relay framing — set expectations"          '\bset\s+(the\s+)?(advertiser|client)\s+expectations?\b' "${VOICE[@]}"
scan_fail "AM-relay framing — discuss with"              '\bdiscuss\s+(this\s+)?with\s+the\s+(advertiser|client)\b' "${VOICE[@]}"
scan_fail "AM-relay framing — communicate to clients"    '\b(how\s+to\s+)?communicate\s+this\s+to\s+(clients?|the\s+(advertiser|client))\b' "${VOICE[@]}"

# 7. Generic ad-tech flattening
scan_fail "Generic ad-tech framing"         '\b(adtech|martech|marketing\s+technology|omnichannel\s+platform|media\s+buying\s+software|marketing\s+solution|digital\s+advertising\s+tool|campaign\s+management\s+solution)\b' "${VOICE[@]}"

# 8. Deprioritized product names
scan_fail "Deprioritized product names"     '\b(taboola\s+select|pixel\s+predictive|moat|cpm\s+(buying|bidding)|pmp|private\s+marketplaces?|high\s+impact\s+placements?)\b' "${VOICE[@]}"

# 9. Competitor vocabulary
scan_fail "Competitor vocab — ad set"       '\bad\s+sets?\b' "${VOICE[@]}"
scan_fail "Competitor vocab — ad group"     '\bad\s+groups?\b' "${VOICE[@]}"
scan_fail "Competitor vocab — boost"        '\bboosted?\s+posts?\b' "${VOICE[@]}"
scan_fail "Competitor vocab — display network" '\bdisplay\s+network\b' "${VOICE[@]}"

# 10. Reversed feature names — old names must not appear (post Apr 2026 PDF)
scan_fail "Banned feature: Realize Pixel"   '\brealize\s+pixel\b' "${VOICE[@]}"
scan_fail "Banned feature: Realize Audiences" '\brealize\s+audiences\b' "${VOICE[@]}"
scan_fail "Banned feature: Realize 1P"      '\brealize\s+1p\b' "${VOICE[@]}"
scan_fail "Banned feature: Marketplace Audiences" '\bmarketplace\s+audiences\b' "${VOICE[@]}"

# 11. Other deprecated feature names
scan_fail "Banned: campaign cluster"        '\bcampaign\s+cluster\b' "${VOICE[@]}"
scan_fail "Banned: self-serve portal"       '\bself[- ]serve\s+portal\b' "${VOICE[@]}"
scan_fail "Banned: dashboard / console"     '\b(realize\s+(dashboard|console|backend|portal)|self[- ]serve\s+portal|backend\s+ui)\b' "${VOICE[@]}"

# ---- WARN checks (manual review) ----

# Deprecated abbreviations (positive replacements exist; flag for manual fix)
scan_warn "Deprecated feature name (tCPA)"       '\btCPA\b' "${VOICE[@]}"
scan_warn "Deprecated feature name (eCPC)"       '\beCPC\b' "${VOICE[@]}"
scan_warn "Deprecated feature name (Max Conv / MaxConv)" '\b(max\s+conv|maxconv)\b' "${VOICE[@]}"

# Bid / bidding language
scan_warn "Deprecated: bid algorithm / auto-bid" '\b(bid\s+algorithm|auto[- ]bid)\b' "${VOICE[@]}"
scan_warn "Deprecated: optimization event"       '\boptimi[sz]ation\s+event\b' "${VOICE[@]}"

# Competitor terms (soft — sometimes referenced for clarification)
scan_warn "Deprecated: lookalike as feature"     '\blookalike\s+(audience|segment|targeting|seed|rule)' "${VOICE[@]}"
scan_warn "Possible generic 'first-party segments'" '\bfirst[- ]party\s+segments\b' "${VOICE[@]}"

# Awareness — Brand Awareness is allowed as the objective name (Tier 2 product context).
# Standalone "awareness" as positioning ("awareness platform", "awareness goals") is banned.
scan_warn "Possible 'awareness' positioning"     '\bawareness\s+(platform|goals?|campaign\s+at\s+scale|focus)\b' "${VOICE[@]}"

# Attribution context near CPA / CVR / Leads / ROAS
scan_warn "Check attribution context near CPA"   '\bCPA\s+(is|was|of|=)\s*\$?[0-9]' "${VOICE[@]}"
scan_warn "Check attribution context near CVR"   '\bCVR\s+(is|was|of|=)\s*[0-9]' "${VOICE[@]}"
scan_warn "Check attribution context near ROAS"  '\bROAS\s+(is|was|of|=)' "${VOICE[@]}"

# Tone and overpromise
scan_warn "Overpromise language"                 '\b(guaranteed|guarantees|guarantee)\s+(cpa|roas|scale|improvement|results)' "${VOICE[@]}"
scan_warn "Hedging phrases"                      '\b(we\s+think|we\s+believe|we\s+try\s+to)\b' "${VOICE[@]}"
scan_warn "Fear-based framing"                   '\byou.{0,3}re\s+losing\s+money\b' "${VOICE[@]}"
scan_warn "Lecturing-tone framing"               '\b(wrong\s+frame|the\s+wrong\s+way\s+to\s+(look\s+at|think\s+about)|that\s+is\s+not\s+how)\b' "${VOICE[@]}"
scan_warn "Internal process callout"             '\b(mandatory\s+pre[- ]checks?|silent\s+(failure\s+mode|diagnostic[- ]quality\s+killer))\b' "${VOICE[@]}"
scan_warn "Unexpanded RCA acronym"               '\bRCA\b' "${VOICE[@]}"
scan_warn "Internal signal framework"            '\bSignal\s*[0-9]+\b' "${VOICE[@]}"
scan_warn "Raw enum in user-facing text"         '\b(EMPTY_DISPLAY|CVR_LEARNING_LIMITED|CVR_LEARNING_COMPLETE|MAX_CONVERSIONS|TARGET_CPA|MAX_VALUE|PENDING_APPROVAL)\b' "${VOICE[@]}"

# Programmatic-buying recommendation (PDF: Realize must be bought direct)
scan_warn "Programmatic / PMP / DSP recommendation" '\b(programmatic(ally)?|via\s+a?\s*(pmp|dsp))\b' "${VOICE[@]}"

# ---- Summary ----

say ""
say "---------------------------"
say "Summary: $fail_count FAIL, $warn_count WARN ($warn_hits hits)"
say "---------------------------"

if [ $fail_count -gt 0 ]; then
    say "Brand-check failed. Resolve FAIL items before publishing."
    exit 1
fi

if [ $warn_count -gt 0 ]; then
    say "Brand-check passed with warnings. Review WARN items manually."
    exit 0
fi

say "Brand-check clean."
exit 0
