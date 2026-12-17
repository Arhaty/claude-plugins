# The working model

`/budget:setup` builds one JSON file, `budget-work/model.json` in the working folder, checks it
with `budget.mjs validate`, and seeds the dashboard's database from it. The schema is
`schemas/model.schema.json` in this plugin; `dashboard/sample.json` is a complete model for an
invented company. This page is the short version.

```json
{
  "structure": { ... },
  "mapping": { "entries": [ ... ] },
  "assumptions": { ... },
  "initiatives": [ ... ],
  "version": { "name": "Budget 2027", "note": "First budget" }
}
```

On a first setup `assumptions` become v1. On a re-run they are the draft for the next version,
and `version` is left out.

## Conventions

- **Ids** are lowercase letters, digits and `_`, starting with a letter, at most 40
  characters: `search`, `paid_social`, `agency_fee`.
- **Months** are `YYYY-MM`.
- **Rates are fractions:** 3% is `0.03`, a 10% cut is `-0.1`.
- **Money** is in the model's one currency, per month, without the symbol.
- **A series** is a number, used in every month, or an array with exactly one number per month
  of the period. Use an array only when the user gives month-by-month values (seasonality, a
  budget that steps up).

## structure

| Field          | Notes                                                                                  |
| -------------- | -------------------------------------------------------------------------------------- |
| `version`      | Always `1`                                                                             |
| business_model | Always `"subscription"`                                                                |
| `product`      | `"web"`, `"app"` or `"both"`                                                           |
| `currency`     | ISO 4217 code: `"EUR"`, `"USD"`                                                        |
| `period`       | `{ "start": "2027-01", "end": "2027-12" }`, at least 12 months                         |
| `funnel`       | `{ "type": "web" or "app", "steps": [{ "id", "label", "event" }] }`; last id is `paid` |
| `channels`     | `[{ "id", "name", "driver" }]`, driver from the table below                            |
| `cost_lines`   | `[{ "id", "name", "channel", "category", "source", "allocation"? }]`                   |
| `ltv_horizon`  | Months an LTV may count at most. Default 36                                            |
| `attribution`  | `{ "first_touch": true }` when customer records carry their first-touch channel        |
| `task_tool`    | The team's task tool, display name only: `"Linear"`, `"Jira"`, `"none"`                |

**Funnel defaults.** Web: `visit`, `signup`, `active`, `paid`. App: `install`, `signup`,
`active`, `paid`. Two to six steps. `event` is the user's own event name for the step, used to
map analytics.

**Cost lines.** `category` is `agencies`, `tools`, `content`, `team`, `cogs`, `media` or
`other`. `source` is `connector` or `manual`. `channel` is a channel id, or `shared` for a line
split across channels: a shared line needs an `allocation`, either
`{ "type": "fixed", "shares": { "search": 0.6, "social": 0.4 } }` (shares add up to 1) or
`{ "type": "media_share" }` (split by each channel's media spend that month). A shared `cogs`
line needs no allocation. **Never add a media line for a channel whose driver already costs
media** (`media_budget`, `partner_count`, `existing_base`): the driver's cost is counted
already, and the line would count it twice.

## Drivers

Each channel has one driver: the input at the top of its funnel.

| Driver          | For                                      | Inputs in `assumptions.channels.<id>.inputs`                                   | Cost it carries                     |
| --------------- | ---------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------- |
| `media_budget`  | Paid search, paid social, display, video | `budget` (money), `cpc` (money per click)                                      | Media: the budget                   |
| `partner_count` | Affiliates, partners, resellers          | `partners`, `visits_per_partner`, `commission_rate` (share of new MRR)         | Media: commission on new MRR        |
| `headcount`     | Outbound sales, field marketing          | `reps`, `meetings_per_rep`, `meeting_to_lead` (rate), `cost_per_rep` (money)   | Team: reps times cost per rep       |
| `traffic`       | SEO, content, direct, organic social     | `sessions`                                                                     | None: add cost lines for the effort |
| `existing_base` | Referral programme                       | `referral_rate` (share of paid users who refer a month), `reward_per_referral` | Media: rewards paid                 |

## assumptions

```json
{
  "start": { "paid": 1200, "mrr": 48000 },
  "global": {
    "churn": 0.035,
    "arpu_new": 39,
    "expansion_rate": 0.01,
    "contraction_rate": 0.004,
    "cogs_pct": 0.12
  },
  "channels": {
    "search": {
      "inputs": { "budget": 12000, "cpc": 1.8 },
      "rates": { "signup": 0.06, "active": 0.45, "paid": 0.18 },
      "lags": { "paid": [0.6, 0.3, 0.1] }
    }
  },
  "costs": { "agency_fee": 2500 }
}
```

- `start`: paid users and MRR at the end of the month before the period.
- `global`: `churn` (monthly share of paid users lost), `arpu_new` (MRR per new paid user),
  `expansion_rate` and `contraction_rate` (monthly share of MRR), and `cogs_pct` or
  `cogs_per_paid`.
- `channels.<id>.rates`: conversion into each funnel step after the first, keyed by step id.
- `channels.<id>.lags` (optional): per step, the share of its conversions that happen in the
  same month, the next, and so on. Adds up to 1. Without it, everything converts in the month.
- `channels.<id>.churn` and `arpu_new` (optional): only with `attribution.first_touch`.
- `costs`: the budgeted amount for each cost line, as a series.

## mapping

One entry per figure pulled from a connector:

```json
{
  "metric": "channels.search.inputs.budget",
  "server": "Example Ads",
  "tool": "get_campaign_report",
  "input": { "date_from": "{month_start}", "date_to": "{month_end}" },
  "path": "rows[*].cost",
  "aggregate": "sum",
  "unit": "money",
  "verified": "2027-01-04"
}
```

| Field       | Notes                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| `metric`    | A figure, from the list below                                                                         |
| `server`    | The connector's display name, as in claude.ai Settings, Connectors                                    |
| `tool`      | The tool's exact name                                                                                 |
| `input`     | The tool's input. `{month_start}`, `{month_end}` (`YYYY-MM-DD`) and `{month}` are filled in per month |
| `path`      | Where the value sits in the result: dot keys, `[0]` for one item, `[*]` for every item                |
| `aggregate` | `sum`, `count`, `mean`, `first` or `last` of what the path finds. `count` of a list counts its items  |
| `unit`      | `money`, `count` or `rate`                                                                            |
| `verified`  | The date the test call passed, `YYYY-MM-DD`                                                           |

**Figures a connector can fill:**

| Metric                         | What                                                          |
| ------------------------------ | ------------------------------------------------------------- |
| `channels.<id>.inputs.<input>` | A driver input: spend as `budget`, `sessions`, `partners`     |
| `channels.<id>.steps.<step>`   | Conversions into a funnel step that month, by action month    |
| `channels.<id>.cohort.<step>`  | The same, counted in the month the user registered            |
| `channels.<id>.driver_cost`    | What the driver actually cost: commissions, rewards paid      |
| `global.new_paid`              | New paid users                                                |
| `global.churned_paid`          | Paid users lost                                               |
| `global.paid_end`              | Paid users at the end of the month                            |
| `global.new_mrr`               | MRR from new paid users                                       |
| `global.expansion`             | MRR added by existing customers                               |
| `global.contraction`           | MRR lost to downgrades                                        |
| `global.churned_mrr`           | MRR lost to cancellations                                     |
| `global.mrr_end`               | MRR at the end of the month                                   |
| `global.revenue`               | Revenue recognised in the month                               |
| `global.cogs`                  | Cost of goods sold                                            |
| `global.churn`                 | Churn rate, when the source reports it rather than the counts |
| `costs.<line>`                 | A cost line with `source: "connector"`                        |

## initiatives

```json
{
  "id": "landing_tests",
  "name": "Landing page tests",
  "driver": "channels.search.rates.signup",
  "change": { "type": "relative", "value": 0.15 },
  "start": "2027-03",
  "ramp": 2,
  "confidence": "medium",
  "status": "planned",
  "owner": "Growth",
  "link": "https://..."
}
```

`driver` is `channels.<id>.inputs.<input>`, `channels.<id>.rates.<step>`, `global.<assumption>`,
or, with first-touch data, `channels.<id>.churn` or `channels.<id>.arpu_new`. A relative
`value` is a fraction (`-0.1` for 10% down); an absolute `value` is the target, with `from`, the
value it replaces, taken from `budget.mjs initiative`. `ramp` is the months until full effect,
`0` for full effect in the start month. `status` is `idea`, `planned`, `in_progress`, `shipped`
or `dropped`; only planned, in progress and shipped count in budgets and forecasts.
