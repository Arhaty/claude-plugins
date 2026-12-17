# budget

A Claude plugin that builds a marketing-driven budget for a subscription business, as a claude.ai
dashboard your team shares. `/budget:setup` asks about your funnel, channels and costs, maps each
actual to the connector that reports it, and locks Budget v1. From then on the team works in the
dashboard: it pulls actuals from each viewer's own connectors, shows the forecast and the variance
against the budget month by month and channel by channel, and keeps every locked version.

It needs a claude.ai account with artifacts. Connectors are optional: without them, actuals come
from CSV paste or hand entry.

## Prerequisites

- Claude Cowork, the Claude desktop app, or Claude Code signed in to claude.ai with the artifacts
  connector. Setup publishes an artifact with a database, so it stops on a surface that can't.
- Node 20 or later, for setup's checks. It uses only Node built-ins; nothing is installed.
- For actuals from your tools: their connectors, added in claude.ai Settings, Connectors.
- macOS or Linux for Claude Code.

## Install

```text
/plugin marketplace add arhaty/claude-plugins
/plugin install budget@arhaty
/budget:setup
```

## Setup

`/budget:setup` asks in short rounds:

1. The business: web, app or both, and the currency. Only subscription businesses are supported.
2. The period: at least 12 months, a fiscal year if you like.
3. The funnel, from first touch to paid, with your own event names.
4. The channels, each with the driver at the top of its funnel.
5. Costs beyond the drivers (agencies, tools, content, team, cost of goods sold) and how shared
   team costs split across channels.
6. Which connector reports each actual. Claude makes one test call per figure and tells you the
   value it read; a figure that doesn't check out is left to CSV.
7. Starting assumptions, proposed from your recent months where a connector has them.

Before locking v1 it shows the headline (revenue, MRR and paid users at the end, marketing spend,
blended CAC, LTV/CAC) and says so when each new customer costs more than they bring in. Then it
publishes the dashboard and gives you the link. Share it from claude.ai.

Run `/budget:setup` again to add a channel, change a cost line or remap a connector. It changes the
structure and the draft only, never a locked version or an actual.

## Drivers

| Driver        | For                               | Inputs                                                |
| ------------- | --------------------------------- | ----------------------------------------------------- |
| Media budget  | Paid search, paid social, display | Budget, cost per click                                |
| Partner count | Affiliates, partners              | Partners, visits per partner, commission on new MRR   |
| Headcount     | Outbound sales                    | Reps, meetings per rep, meeting to lead, cost per rep |
| Traffic       | SEO, content, organic social      | Sessions                                              |
| Existing base | Referral programmes               | Share of paid users who refer, reward per referral    |

## The dashboard

- **Overview**: revenue, MRR, paid users, gross margin, blended CAC, LTV/CAC and payback, the
  forecast with and without initiatives against the budget, and spend by channel.
- **Business plan**: the P&L month by month with quarters and a total: the revenue bridge (new,
  expansion, contraction, churn), gross margin, costs by category, users and unit economics.
- **Channels**: one table per channel, from its driver through each funnel step to paid users,
  then its costs, CAC, LTV, ROI and payback.
- **Initiatives**: planned work with its expected effect, a timeline, and expected against observed
  once months close.
- **Settings**: the draft for the next version, scenarios, hand-entered costs, CSV paste, closing a
  month, the connector mapping with each figure's last result, and the JSON export.

The header switches between Actual, Budget, Forecast and Compare (actual against budget, forecast
against budget, or two versions), and counts conversions by the month they happened or the month
the user registered.

## Every month

1. Refresh actuals. It pulls the open months and the last closed one through your own connectors.
2. Paste or type what no connector reports.
3. Check the figures, then close the month in Settings. A closed month replaces the forecast with
   actuals.

## Versions, scenarios and initiatives

Budget v1 is locked at setup. Editing assumptions changes a draft; locking it makes v2, and v1 stays
as it was. A scenario is a what-if on a locked version that changes nothing until someone locks it.

`/budget:initiative` adds planned work in plain words:

```text
/budget:initiative cut paid search CPC 10% from March, over two months, medium confidence
```

It confirms the fields before writing and flags another initiative that moves the same driver. If
your task tool is connected (Linear, Jira, Asana, ClickUp, Monday, Notion, Trello, GitHub Issues or
another), it can create a task for it after asking, and stores the link only.

## Who can do what

| Access on the artifact | Can                                                       |
| ---------------------- | --------------------------------------------------------- |
| View                   | Read everything                                           |
| Interact               | Edit the draft, scenarios, initiatives, actuals and costs |
| Edit                   | All of that, and lock a new version                       |

Refresh uses the connectors of whoever clicks it. Someone without them sees the stored actuals.

## Privacy

budget has no server and no telemetry. Its data goes to these places only:

- **The dashboard's artifact and its database on claude.ai**: the model, versions, initiatives and
  monthly actuals, readable by whoever you share the artifact with. Only monthly totals are stored,
  never a customer record.
- **Your connectors**, read only: setup's test calls, and each Refresh, using the viewer's own
  connection.
- **Your task tool**, only when you say yes to creating a task for an initiative.

Setup works in a `budget-work/` folder in your working folder and removes the files it seeded from.
Keep that folder out of version control: it holds your figures.

The dashboard shows the Arhaty logo and a "Made by Arhaty" link at the bottom. It's a plain link:
nothing is loaded from it unless you click.

## What it does not do

- Transactional, marketplace or usage-based business models.
- Several currencies in one budget.
- Refresh on a schedule. Actuals are pulled when someone clicks Refresh.
- Task management or syncing task status. An initiative stores a link to its task, nothing more.
- Attribution. Expected against observed is labelled observed: the dashboard can't prove an
  initiative moved the number.
- Suggesting impact figures. Every estimate is yours.

## Limitations

- **Locked versions are kept by the dashboard's code.** The artifact's database stops viewers and
  interact members from writing a version, but an editor could still change one through other
  tools.
- **A connector can answer the dashboard differently.** Setup checks each figure with its own test
  call; the dashboard calls the same tool with the viewer's connection. If the answer's shape
  differs, Settings, Data sources shows that figure as failed, and `/budget:setup` can remap it.
- **Billing connectors may not give monthly totals.** Paste the revenue bridge as CSV where they
  don't.
- **Structure changes have limits.** Changing a channel's driver, the funnel steps, the period or
  the currency would break the locked versions, so setup offers a new dashboard instead.
- **Per-channel churn and ARPU need first-touch data.** Without a first-touch channel on customer
  records, CAC, LTV and payback per channel use the business-wide figures.

Inter is by The Inter Project Authors, under the [SIL Open Font License](assets/fonts/OFL.txt).
