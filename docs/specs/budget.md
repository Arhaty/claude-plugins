# Spec: the `budget` plugin

**Status:** draft

A plugin that builds a marketing-driven business plan for a subscription business: a monthly
budget, actuals pulled from the company's own tools, a forecast, and the variance between them.
It is published as an interactive claude.ai dashboard. Claude runs setup and structural changes,
and people work in the dashboard after that.

Read `CLAUDE.md` and `CONTRIBUTING.md` before building. Their rules apply throughout: plugin code
imports `node:` built-ins only, every change ships with tests, no hand-edited versions or
CHANGELOGs, and the repository is public. No real company, product, person or figure may appear
anywhere in the plugin, its examples or its tests.

## 1. Users and surfaces

- **Who:** growth and marketing leads, founders and fractional CMOs. They are not developers.
  Skills ask in plain words and never show JSON unless asked.
- **Where:** setup runs in any Claude surface that loads plugin skills and can publish a
  claude.ai artifact (Cowork, the Claude desktop app, Claude Code signed in to claude.ai). The
  dashboard runs on claude.ai.
- **Requirement:** a claude.ai account with artifacts, artifact databases and connectors.
  Without them the plugin stops at the start of setup and says what is missing. The README says
  this in its first lines.
- **Business models:** v1 supports **subscription** businesses only: web, app or both. Setup says
  plainly that transactional, marketplace and usage-based models are not supported yet.

## 2. Architecture

```text
Claude session                          claude.ai dashboard (artifact)
-------------                           ------------------------------
/budget:setup  ── publishes page ─────► page HTML (engine + charts inlined)
               ── declares capabilities ► db, mcp, user, downloads
               ── seeds db ───────────► db: structure, mapping, version v1, ...
/budget:initiative ── writes db ──────► db: initiatives

                                        Refresh button ── viewer's connectors (mcp)
                                                        └► db: actuals/<month>
```

- **The dashboard holds all data** in its artifact database. There are no project files. A
  JSON export (the `downloads` capability) is the backup.
- **The dashboard refreshes actuals itself** through the viewer's own claude.ai connectors, on a
  Refresh button, never automatically on open. It stores what it pulls, so viewers without
  connectors still see the actuals.
- **Claude is needed only for structure:** creating the model, adding or removing a channel or
  connector, changing a driver, and creating initiatives in plain words. Everything else
  (hand-entered costs, new budget versions, scenarios, initiative edits) is done in the dashboard.
- **One engine, tested in node, inlined in the page.** All model maths lives in
  `scripts/lib/engine.mjs`: pure functions, no DOM, no I/O. `scripts/build.mjs` inlines it into
  `assets/dashboard.html`. Tests run the same file, so the numbers on screen are the numbers
  under test.
- **No third-party code in the page.** Charts are hand-written SVG; follow the `dataviz` skill.
  Text files stay under 256 KiB and readable (not minified), as the directory requires.

### Publishing

The setup skill publishes with whatever artifact tools the surface provides (the claude-artifacts
connector's `publish_files`, `declare_capabilities` and `db_write`, or the built-in Artifact
tool). Order, per the runtime contract: publish the page, then declare capabilities, then seed
the database. When a later change adds a connector tool, declare first, then publish.

Capabilities declared:

| Capability  | Why                                                                |
| ----------- | ------------------------------------------------------------------ |
| `db`        | All model data, with the rules in section 6                        |
| `mcp`       | The exact connector tools in the mapping, and nothing else         |
| `user`      | Who created a version or initiative, and the rules' `{self}` paths |
| `downloads` | JSON export of the whole model, and CSV export of any table        |

## 3. Concepts

| Term              | Meaning                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------- |
| Period            | The months the model covers: a start and end month, at least 12. Fiscal years are allowed.    |
| Channel           | An acquisition channel: paid search, paid social, affiliates, SEO, outbound, referral...      |
| Driver            | The input at the top of a channel's waterfall: budget, partner count, headcount, traffic...   |
| Funnel            | The steps from first touch to paid user, the same for every channel: web or app (section 4.2) |
| Cost category     | Media, agencies, tools, content, team. Each cost line has a channel and a category.           |
| Global assumption | A driver not tied to a channel: churn, ARPU, expansion, contraction, COGS                     |
| Budget version    | A locked set of assumptions and initiatives: v1, v2... Never edited after it is saved.        |
| Scenario          | An unsaved what-if branched from a version. It can be saved as the next version.              |
| Initiative        | Planned work expected to move one driver (section 5)                                          |
| Actual            | A month's figures from connectors, CSV or hand entry                                          |
| Closed month      | A month whose actuals the user has marked final. Only closed months replace the forecast.     |
| Forecast          | Actuals for closed months, then a version's assumptions plus live initiatives (section 4.7)   |
| Baseline          | Any budget or forecast computed with no initiatives                                           |
| Cohort basis      | Registration or action: which month a lagged event is counted in (section 4.3)                |

## 4. The model

All maths is monthly. Every figure below is computed per channel, then summed for the business
plan, unless it says global. Currency is one per model, chosen at setup. The engine never rounds;
the page rounds for display only.

### 4.1 Drivers: from input to top of funnel

Each channel picks one driver template at setup, or defines a custom one as an input multiplied
by one or two rates.

| Template      | Inputs (per month)                     | Top-of-funnel volume           | Driver cost             |
| ------------- | -------------------------------------- | ------------------------------ | ----------------------- |
| Media budget  | budget, CPC                            | clicks = budget ÷ CPC          | media = budget          |
| Partner count | active partners, visits per partner    | visits = partners × visits/p   | commission (rate × rev) |
| Headcount     | reps, meetings per rep, meeting → lead | leads = reps × meetings × rate | team cost of the reps   |
| Traffic       | sessions                               | sessions                       | none                    |
| Existing base | base users, referral rate              | referred = base × rate         | reward per referral     |

The top-of-funnel volume enters the funnel's first step.

### 4.2 Funnel

Setup picks web, app or both, and maps the user's own event names to each step:

- **Web:** visit → signup → active → paid
- **App:** install → registration → active → paid

Each step after the first has a conversion rate per channel. The user can rename steps, and add
or remove one middle step. "Paid" is always the last step.

### 4.3 Cohort basis and lag

Conversion to a later step does not happen in the same month. Each conversion rate has a **lag
curve**: the share of the eventual conversions that happen in month 0, 1, 2... after the
earlier step, summing to 1. The default is all in month 0. Setup estimates it from history when
the connectors give cohort data.

- **Registration basis:** a conversion is counted in the month the user entered the earlier
  step: `paid[m] = signups[m] × rate`.
- **Action basis:** a conversion is counted in the month it happens:
  `paid[m] = Σk signups[m−k] × rate × lag[k]`.

The basis is a global switch in the header (section 7). It changes conversions only: new
users at each step after the first, CAC, ROI and payback. Spend, top-of-funnel volume, the
paid-user stock, MRR and revenue never change with it: they are calendar facts that must tie to
billing, so they always use action basis. The page says so beside the switch. Actuals in registration basis need cohort data from a connector; where
none is mapped, that metric shows "not available in registration basis" instead of a number.

### 4.4 Paid users and revenue (global)

```text
paid_end[m]      = paid_end[m−1] × (1 − churn[m]) + new_paid[m]
MRR_start[m]     = MRR_end[m−1]
new_MRR[m]       = new_paid[m] × ARPU_new[m]
expansion[m]     = MRR_start[m] × expansion_rate[m]
contraction[m]   = MRR_start[m] × contraction_rate[m]
churned_MRR[m]   = MRR_start[m] × churn[m]
MRR_end[m]       = MRR_start[m] + new_MRR + expansion − contraction − churned_MRR
revenue[m]       = MRR_end[m]  (monthly recognition; annual plans spread by month)
```

The revenue bridge (the Business plan tab's first section) shows these five lines. Starting
paid users and MRR come from the last closed month of actuals before the period, or are entered
at setup.

### 4.5 Costs, margin and unit economics

- **Cost lines.** Every cost has a channel (or "shared"), a category (media, agencies, tools,
  content, team, COGS, other) and a source: driver (computed), connector, or hand entry.
- **Team allocation.** A team cost line is split across channels by fixed percentages set in
  Settings, or by each channel's share of media spend that month. One rule per line.
- **Gross margin** = revenue − COGS. COGS is a % of revenue, a cost per paid user per month, or
  hand-entered lines.
- **Unit economics:**
  - CAC (per channel) = fully loaded channel cost ÷ new paid users
  - Blended CAC = all acquisition cost ÷ all new paid users
  - Cost per active user and per paid user = total cost ÷ users
  - LTV = ARPU × gross margin % ÷ churn, capped at the LTV horizon (default 36 months, Settings)
  - ROI (per channel) = (new paid × LTV − fully loaded cost) ÷ fully loaded cost
  - Payback = CAC ÷ (ARPU × gross margin %), in months
- **Attribution warning.** Per-channel churn, LTV and ROI need a first-touch channel on customer
  records. Setup checks for it. Without it, those figures use blended churn and ARPU, and every
  place they appear carries a visible "blended" marker.

### 4.6 What a version holds

A version is a complete, frozen input to the engine: every driver input, rate, lag curve and
global assumption per month, the budgeted cost lines, and the snapshot of included initiatives
(section 5). Budget vN = the engine run on version N's assumptions with its frozen initiatives.

### 4.7 Forecast

```text
forecast[m] = actual[m]                                      if m is closed
            = engine(version N assumptions + live initiatives)[m]   otherwise
```

- The forecast uses the version picked in the header (default: the latest) and the **live**
  initiative list, not the version's frozen snapshot. The gap between Forecast and Budget is
  then actual performance plus changes to the initiative plan since the version was locked.
- Stocks carry over: the first open month starts from the last closed month's actual paid users
  and MRR.
- **With or without initiatives.** Every budget and forecast can be shown as baseline (no
  initiatives) or with initiatives. The gap is how much the plan depends on work not yet done.
- **High-confidence filter.** A switch shows the forecast with high-confidence initiatives only.

## 5. Initiatives

An initiative is planned work expected to move one driver. The model computes its effect on
users, revenue and margin. The user never types an impact figure.

### 5.1 Fields

| Field      | Notes                                                                                 |
| ---------- | ------------------------------------------------------------------------------------- |
| Name       | Plain text                                                                            |
| Channel    | One channel, or "all" for a global assumption                                         |
| Driver     | One driver input or funnel rate of that channel, or one global assumption             |
| Change     | Relative (−10%) or absolute (target value, e.g. 3.5%). The "from" value is shown only |
| Start      | Month the change begins                                                               |
| Ramp       | Months until full effect. 0 means full effect in the start month                      |
| Confidence | Low, medium or high. A label, plus the high-only filter (section 4.7)                 |
| Status     | Idea, planned, in progress, shipped, dropped                                          |
| Owner      | Optional plain text                                                                   |
| Task link  | Optional https URL to an issue in the team's task tool                                |

**Included** in budgets and forecasts: status planned, in progress or shipped. Idea and dropped
are listed but excluded. A scenario can include or exclude any initiative and edit its change.

### 5.2 Maths

For month index `k = m − start` (`k ≥ 0`) and ramp `R`:

```text
f(k) = 1                      if R = 0
     = min(1, (k + 1) / (R + 1))  otherwise
```

So R = 2 gives 1/3, 2/3, then 1. Before the start month the initiative has no effect.

- **Relative change c:** `driver × (1 + c × f(k))`. The percentage ramps.
- **Absolute target T:** `baseline + (T − baseline) × f(k)`. The value ramps from that month's
  baseline value.
- **Order in a month:** absolute changes apply first and set the level, then relative changes
  multiply: `level × Π(1 + cᵢ × fᵢ)`.
- **Conflict:** two included absolute changes on the same driver in the same month are an error.
  The page refuses to include the second and says which initiative conflicts.
- **Overlap flag:** any driver with more than one included initiative in a month is flagged in
  the Initiatives tab and on the Channels waterfall. Overlapping estimates are where plans go
  wrong.

### 5.3 Expected vs observed

From the start month, for each closed month, the page compares the driver's actual value with
the version's baseline value for that month:

- **Expected:** `c × f(k)` (relative) or the ramped target (absolute).
- **Observed:** `actual ÷ baseline − 1` (relative) or the actual value (absolute).

It is always labelled "observed", never "caused by": the plugin can't prove the initiative moved
the number. Where another initiative overlaps the same driver and month, the row says so and does
not split the observed change between them.

### 5.4 Versions

Locking a version copies the included initiatives into it, with their fields as they are. Later
edits change the live list only, which moves the forecast but never the locked version.

## 6. Data storage (artifact database)

One document per item, so concurrent edits never overwrite each other.

| Path                | Holds                                                                   | Write    |
| ------------------- | ----------------------------------------------------------------------- | -------- |
| `model/structure`   | Business model, period, currency, funnel, channels, drivers, cost lines | admin    |
| `model/mapping`     | Connector mapping per metric (section 8)                                | admin    |
| `versions/{id}`     | One locked version (section 4.6), with number, name, note, author, date | admin    |
| `drafts/{id}`       | Assumptions being edited for the next version                           | interact |
| `scenarios/{id}`    | Base version, overrides, initiative inclusions                          | interact |
| `initiatives/{id}`  | One live initiative                                                     | interact |
| `actuals/{yyyy-mm}` | One month's actuals per channel and metric, source, fetched-at, closed  | interact |
| `costs/{yyyy-mm}`   | One month's hand-entered actual costs                                   | interact |

- Everyone signed in who can open the artifact reads. Viewers never write.
- **Versions are append-only by code:** the page never updates or deletes a `versions/` document.
  Database rules can't stop the owner or an editor from changing one through other code, so the
  README says that locking is enforced by the dashboard, not by the platform.
- Every value read from the database or a connector is data, not markup: `textContent`, or
  escaped before it joins SVG.
- **Aggregates only.** The page may receive customer-level records from a billing connector. It
  aggregates them in memory and stores only monthly totals. No customer identifier is ever
  written to the database.

## 7. Dashboard

### Header (applies to every tab)

- **View:** Actual · Budget · Forecast · Compare. Compare offers actual vs budget, forecast vs
  budget, and version vs version, each with absolute and % variance.
- **Version** picker (default the latest) and **scenario** picker (default none).
- **Cohort basis:** Registration · Action, with the note that spend doesn't change.
- **Initiatives:** with · baseline, and the high-confidence-only switch.
- **Refresh** button and the time actuals were last pulled.

### Tabs

1. **Overview.** The headline numbers and charts only, no inputs: revenue, MRR, paid users, gross
   margin, blended CAC, LTV/CAC, payback; the forecast with and without initiatives against the
   budget; spend by channel; variance of the latest closed month.
2. **Business plan.** Laid out like a P&L, month by month across the period with a total column:
   the revenue bridge (new, existing, expansion, contraction, churn), gross margin, costs by
   category, users and cost per user, CAC, LTV and ROI for all channels added up.
3. **Channels.** One section per channel: the driver waterfall from driver to paid users and
   churn, costs by category, CAC, ROI and payback. Each waterfall step an initiative affects is
   marked and links to it, with the overlap flag where it applies.
4. **Initiatives.** The list, with inline editing of every field; a timeline grouped by channel
   (one SVG bar per initiative from start to full effect, shaded by confidence); expected vs
   observed per initiative; overlap and conflict flags.
5. **Settings.** Default assumptions for the next version, each channel's driver inputs and
   rates, lag curves, cost lines and the team allocation rule, LTV horizon, hand-entered actual
   costs, CSV paste for actuals, closing a month, "Save as version N+1", and the JSON export.
   Editing here never changes a locked version.

## 8. Connectors and actuals

Connector tool names and result shapes differ between users and providers, so nothing about a
connector is hardcoded. Setup builds a **mapping**, one entry per metric:

```json
{
  "metric": "paid_search.clicks",
  "server": "<connector display name>",
  "tool": "<exact tool name>",
  "input": { "date_from": "{month_start}", "date_to": "{month_end}" },
  "path": "<where the value sits in the result>",
  "aggregate": "sum",
  "unit": "count"
}
```

- **Verified at setup.** Setup lists the user's connected tools, proposes a mapping for each
  metric, and makes one real test call per entry. An entry that fails or returns nothing is not
  saved: that metric falls back to CSV or hand entry, and setup says which.
- **Designed and tested against** four source types: ad platforms (spend, clicks, CPC),
  analytics (sessions, signups, funnel events, cohorts), billing (subscriptions, MRR movements,
  churn) and app stores (installs, trials, subscriptions). Any other source works through CSV
  paste or hand entry.
- **Billing is the heaviest pull** and may not expose monthly aggregates. CSV paste for the
  revenue bridge is a first-class path, not a fallback buried in Settings.
- **Refresh** pulls every open month and the last closed month, writes `actuals/{month}`, and
  shows per-metric errors without blocking the rest. Retries only errors the platform marks
  retryable. A closed month is re-pulled only on explicit request.
- **CSV paste** takes `month,figure,value` lines separated by commas, semicolons or tabs, with
  double quotes around a field that holds the separator. A comma inside a number is read only
  as a thousands separator: `1,5` is refused, never read as 15. Refused lines stay in the box
  with their reason. A "Paste actuals" button in the header opens it from any tab.
- **Viewers without connectors** see stored actuals and a disabled Refresh button that says why.

## 9. Skills

### `/budget:setup`

Asks in short rounds, one at a time, with `AskUserQuestion` where available:

1. Check requirements: artifact publishing available, or stop with a plain message. Without
   connectors setup goes on, with every actual from CSV or hand entry, and says so.
2. Business model and product: subscription, web, app or both. Currency.
3. Period: start and end month.
4. Funnel steps and the event names for each.
5. Channels, and the driver template for each.
6. Cost lines per channel and category, and which come from a connector or hand entry. Team
   allocation rule.
7. Connectors: map each metric (section 8), with a test call per entry. Check for first-touch
   channel on customer records and warn if missing.
8. Starting assumptions, from history where connectors provide it, confirmed by the user.
9. Optional: "Any initiatives already planned?" (section 5).
10. Publish, declare, seed, and lock Budget v1. End with the dashboard link and what to do
    monthly: refresh, check, close the month.

Re-running setup on an existing dashboard changes its structure (add or remove a channel,
remap a connector) and never touches locked versions or actuals.

### `/budget:initiative`

Adds, edits or closes one initiative in plain words, for example "cut paid search CPC 10% from
March over two months". It confirms the parsed fields before writing.

- **Task tools, tool-agnostic.** Setup asks which tool the team uses, from a list that includes
  Linear, Jira, Asana, ClickUp, Monday, Notion, Trello and GitHub Issues, or none. If that tool
  is connected, the skill can create the issue through whatever create-issue or create-task tool
  the connector offers, and stores the returned link. It stores the link only: no task state is
  synced and no board is built. If the tool isn't connected, the user can paste a link.
- Nothing in the skill names one tool's API. The README lists "the task tool you connect" as a
  data destination.

## 10. Plugin layout

```text
plugins/budget/
  .claude-plugin/plugin.json      name, description, author, version, license, keywords,
                                  privacyPolicyUrl, metadata.setupCommand
  skills/setup/SKILL.md
  skills/initiative/SKILL.md
  schemas/model.schema.json       structure, mapping, version, initiative
  skills/setup/reference.md       the working model's format, for the setup skill
  scripts/budget.mjs              CLI: validate, summarise, seed, capabilities, connector and
                                  initiative checks
  scripts/lib/engine.mjs          all model maths (section 4 and 5)
  scripts/lib/schema.mjs          validation with node built-ins only
  scripts/build.mjs               inlines engine.mjs into the page
  assets/dashboard.html           template, under 256 KiB, no third-party code
  README.md                       at least 40 words; requirements; data destinations; privacy
  CHANGELOG.md                    empty
  test/
```

Follow "Adding a plugin" in `CLAUDE.md`: `marketplace.json` (category `marketing`),
`release-please-config.json` with `"initial-version": "0.1.0"`, the manifest at `0.0.0`, and a
row in the root README catalogue.

## 11. Directory compliance

From the [pre-submission checklist](https://claude.com/docs/plugins/pre-submission-checklist):

- README declares every data destination: the claude.ai artifact and its database, the
  connectors the user maps (read only, except the task tool), and the task tool's issue creation.
- No hardcoded credentials, no reading environment credentials, no symlinks, text files only.
- Source readable, not minified. No file over 256 KiB.
- Submit form answers: aggregate business figures only, no personal data stored, retention is
  the artifact's lifetime, not for people under 18.
- The name `budget` may be held as generic. Run the portal's Validate before the first release;
  if it is flagged, rename to `arhaty-budget` then.

## 12. Tests

All against literal values, no snapshots of computed output.

- **Engine:** each driver template; a funnel with a lag curve in both cohort bases; the paid-user
  and MRR stock over three months; the revenue bridge; team allocation both ways; CAC, LTV with
  the horizon cap, ROI, payback; blended fallback without first-touch data.
- **Initiatives:** a ramped relative change month by month (R = 0 and R = 2); an absolute change
  ramping from baseline; two stacked relative changes on one driver; absolute then relative in
  the same month; the absolute-absolute conflict refused; an initiative toggled in a scenario; a
  locked version unchanged after the live initiative is edited; expected vs observed with and
  without an overlap.
- **Forecast:** closed months from actuals, open months from the engine, stock carried over;
  forecast vs budget; baseline vs with initiatives; the high-confidence filter.
- **Schema:** valid and invalid structure, mapping, version and initiative documents.
- **Page:** the built page is under 256 KiB, contains the engine verbatim, loads no external
  script, and renders from an empty database without throwing.
- **Skills and plugin:** frontmatter, `builtins.test.mjs`, and `claude plugin validate --strict`.

## 13. Out of scope for v1

Non-subscription business models; task management, Kanban boards or task-state sync; causal
attribution; impact estimates suggested by Claude; risk-weighted forecasts; multi-currency;
automatic scheduled refresh.

## 14. To verify during the build

1. Which surfaces can publish an artifact with `db` and `mcp` capabilities from a plugin skill,
   and on which plans. The README states the answer.
2. Whether common billing and analytics connectors return monthly aggregates and cohort data, or
   only raw records. This decides how much of the revenue bridge and registration basis comes
   from connectors in v1.
3. The artifact database's document size limit, against one month's actuals for many channels.
4. Whether autocomplete matches `/setup` to `/budget:setup`, for the README's usage line.

## 15. Build order

1. Engine and schema, with the engine and initiative tests.
2. Page: layout, header controls, the five tabs from a fixture model, SVG charts.
3. Database layer and Settings editing, versions and scenarios.
4. Connector mapping, Refresh and CSV paste.
5. `setup` skill, then `initiative` skill.
6. README, marketplace and release-please entries, validation, directory checks.
