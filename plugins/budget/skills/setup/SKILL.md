---
name: setup
description: Build a subscription budget dashboard on claude.ai, map actuals to your connectors and lock Budget v1, or change an existing dashboard's channels and connectors
argument-hint: (none)
disable-model-invocation: true
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs" validate *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs" summary *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs" capabilities *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs" fill *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs" check-entry *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs" initiative *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs" page)
  - Read
  - AskUserQuestion
---

# Set up the budget dashboard

The budget lives in a claude.ai dashboard: an artifact whose database holds the model, the
locked versions, the initiatives and the actuals. This skill builds the model with the user,
maps the actuals to their connectors, publishes the dashboard and locks Budget v1. After that
the team works in the dashboard; Claude comes back only to change its structure.

The user is a marketer or a founder, not a developer. Ask in plain words, explain a term the
first time it matters, and never show JSON unless they ask. **The model format is in
[reference.md](reference.md): read it before writing the model.**

`budget.mjs` below is `node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs"`. Every check and every
database document comes from it: never write a database document by hand.

## Before you start

1. **Artifacts.** You need a way to publish an artifact with a database: the claude.ai
   artifacts connector (`publish_files`, `declare_capabilities`, `db_write_files`, `db_write`,
   `db_get`) or the built-in Artifact tool. Without either, stop and say so: the dashboard needs
   a claude.ai account with artifacts, and setup can run in the Claude desktop app, Cowork, or
   Claude Code signed in to claude.ai with the artifacts connector.
2. **Connectors.** List the connectors this session has (tools named
   `mcp__<connector>__<tool>`). Without any, setup still works: every actual then comes from
   CSV paste or hand entry in the dashboard. Say so once, and offer to stop so they can connect
   their ad, analytics and billing tools in claude.ai Settings, Connectors first.
3. **Node.** Run `budget.mjs page`. If Node isn't there (Node 20 or later), stop and say so:
   setup can't check the model or write its documents without it.
4. **New or existing.** Ask whether this is a new budget or a change to an existing dashboard.
   For an existing one, ask for its link, or find it with `list_artifacts` (query `budget`) and
   confirm which one. Then go to "Changing an existing dashboard".

Work in a folder named `budget-work/` in the working folder. **Never overwrite a file there
without saying which one and getting a yes.** It holds the user's figures: if the working folder
is a git repository, say so and keep `budget-work/` out of commits.

## Ask in short rounds

One round at a time, with `AskUserQuestion` where it is available and as a short message
otherwise. Never send every question at once. Offer sensible defaults so most answers are a
click.

1. **The business.** Only subscription businesses are supported. If theirs is transactional, a
   marketplace or usage-based, say that plainly and stop. Then: web, app or both; the currency;
   and a short name for the dashboard's title ("Acme budget").
2. **The period.** Start and end month, at least 12 months. A fiscal year is fine. A start in
   the past is fine too: past months get their actuals from the connectors.
3. **The funnel.** Propose the default steps from reference.md for web or app and let them
   rename, add or remove (two to six steps, the last is always paid). For each step ask for
   their own event name in analytics, if they know it.
4. **Channels.** Offer the common list and let them add or remove: paid search, paid social,
   affiliates, SEO, referral, outbound sales, display, video, email. For each, propose the
   driver from reference.md and say what it means in one line ("paid search is driven by
   budget and cost per click"). They can override it.
5. **Costs beyond the drivers.** Per channel: agencies, tools, content, team. Ask whether each
   comes from a connector or is entered by hand each month. For team costs shared across
   channels, ask how to split them: fixed shares, or in proportion to media spend. Then the
   cost of goods sold, as a share of revenue or a cost per paid user. Then their task tool
   for initiatives: Linear, Jira, Asana, ClickUp, Monday, Notion, Trello, GitHub Issues,
   another, or none.
6. **Connectors.** See "Map the connectors" below.
7. **Starting assumptions.** See "Starting assumptions" below.
8. **Initiatives**, optional: "Any initiatives already planned that should be in the budget?"
   For each, follow `/budget:initiative`'s way of reading one, and check it with
   `budget.mjs initiative`.

## Map the connectors

For each figure in reference.md's "Figures a connector can fill" that the user's connectors
can provide, build one mapping entry and prove it with one test call. Start with the ones
that matter most: spend per paid channel, conversions per channel, then the billing figures
(new paid, churned, MRR). Ask the user which connector holds each figure when it isn't
obvious.

1. Pick a **read-only** tool of that connector that returns the figure for a date range.
   **Never call a tool that creates, changes, sends or deletes anything**, not even to learn
   its result. If the only tool that has the figure writes, skip the figure.
2. Write the entry's `input` with `{month_start}`, `{month_end}` or `{month}` where the dates
   go, and the filters it needs (the channel's campaigns, the event name). Prefer a tool or
   input that returns monthly totals over one that returns every record: the dashboard has to
   fetch the whole answer for each month.
3. Run `budget.mjs fill --entry '<entry json>' --month <the last full month>`, and call the
   tool yourself with that input.
4. Save the tool's JSON answer as it came, to `budget-work/test-result.json`. Choose `path`
   and `aggregate`, then run
   `budget.mjs check-entry --entry '<entry json>' --result budget-work/test-result.json`.
5. Tell the user the value it found, in words ("search spend for November: 12,480 EUR"), and
   ask whether it looks right. If it does, add the entry with `verified` set to today. If not,
   fix `path`, `aggregate` or `input` and try once more. After a second miss, leave the figure
   to CSV and say so.

- `server` is the connector's display name: for tools named `mcp__<connector>__<tool>`, usually
  `<connector>` with underscores read as spaces. If you can't tell, ask the user for the name
  shown in claude.ai Settings, Connectors.
- What a tool returns is the user's real data. Use it for the check only: never put it in the
  model, the page or an example.
- The dashboard stores monthly totals only. Never map a figure that would store a customer's
  name, email or id.
- **First touch.** If the billing or CRM connector's customer records carry the channel each
  customer first came from, set `attribution.first_touch`. If they don't, say that CAC, LTV and
  payback per channel will use the business-wide churn and ARPU.
- The page calls the same tools with the viewer's own connections. Its answer can differ in
  shape from the one you saw; the dashboard then shows that figure as failed in Settings, Data
  sources, and the user can come back here to fix it.

## Starting assumptions

Build `assumptions` per reference.md. Where a connector gave history, propose each value from
the last three to six months (spend, CPC, conversion rates, churn, ARPU, starting paid users
and MRR) and say where it came from. Where it didn't, ask, with a typical range as the hint.
Confirm each channel's numbers with the user before moving on; they own every number.

Write `budget-work/model.json` (reference.md has the shape), then:

1. `budget.mjs validate --model budget-work/model.json`. Fix every error, asking the user where
   the fix is a choice.
2. `budget.mjs summary --model budget-work/model.json`. Show the headline in a short table:
   revenue over the period, MRR and paid users at the end, new paid users, marketing spend,
   blended CAC, LTV/CAC, new paid users per channel. Ask whether it looks plausible; adjust
   and repeat until they say yes. If LTV/CAC is below 1, say plainly that each new customer
   costs more than they bring in over the LTV horizon: a plan can still be locked like that,
   but it should be on purpose.
3. Ask for the version's name and a one-line note ("Approved at the January planning
   review"), and write them to `version`.

## Publish

In this order, which the platform requires for a new page.

1. **Publish the page.** `budget.mjs page` gives the path of the dashboard. Publish that file,
   unchanged, as `index.html` of a new artifact titled "<name> budget", icon `chart`. With the
   artifacts connector use `publish_files`; with the built-in Artifact tool, publish the file's
   content. Never edit the page.
2. **Declare its capabilities.** `budget.mjs capabilities --model budget-work/model.json` gives
   the whole declaration: the database rules, `user`, `downloads`, and `mcp` with exactly the
   mapped connector tools. Read the declaration first (`read_declaration`), then
   `declare_capabilities` with it, unchanged.
3. **Seed the database.** Get the user's id with `db_whoami`. Run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs" seed --model budget-work/model.json --out budget-work/seed --author <id>`.
   Write every document it lists with `db_write_files`, op `set`, in calls of at most 50
   files, one call at a time. Without that tool, `db_write` each document's file content.
4. **Clean up.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs" clean --out budget-work/seed`.
   Keep `budget-work/model.json` only if the user wants a local copy; it holds their figures.
5. **Hand over.** Give the dashboard's link and say:
   - Share it from claude.ai. Viewers read. People who can interact edit the draft, scenarios,
     initiatives and actuals. Only editors lock a new version.
   - Each viewer's Refresh uses their own connectors: someone without them sees the stored
     actuals.
   - Every month: Refresh actuals, paste or type what no connector reports, check the figures,
     then close the month in Settings.
   - `/budget:initiative` adds planned work in plain words.
   - Locked versions are kept unchanged by the dashboard's own code. Editors of the artifact
     could still change them through other tools, so the lock is a team rule, not a platform
     guarantee.

## Changing an existing dashboard

Read `model/structure`, `model/mapping`, `drafts/main` and the `versions` and `initiatives`
collections with `db_get` and `db_list`, keeping each document's version. Write them into
`budget-work/model.json`: the structure, the mapping, the draft's assumptions (or the latest
version's, if there is no draft) as `assumptions`, the initiatives, and no `version`.

What can change:

- **Add a channel.** Ask for its driver and starting assumptions, and add them to the draft.
  Locked versions show it at zero.
- **Map, remap or drop a connector figure**, with a test call as above.
- **Add or change a cost line**, the task tool, the LTV horizon, or first touch.

What can't, and what to offer instead:

- **Removing a channel or a cost line** hides its history from every version and month.
  Offer to set its budget to zero from a month in the draft instead.
- **Changing a channel's driver, the funnel steps, the period or the currency** breaks the
  locked versions. Offer a new dashboard for the new plan.

Then:

1. `budget.mjs validate` as above.
2. If the mapping now uses a connector tool the declaration lacks, declare first with
   `budget.mjs capabilities`, then publish the page as a new version of the same artifact.
   Otherwise publish first, then declare. Publish the page again even when only the data
   changed: the plugin's page may be newer than the one live.
3. Run `seed` with `--update --base <the latest version number>`. It writes the structure, the
   mapping and the draft only: never a version, an actual or an initiative. Write each with
   `db_write_files`, giving `ifVersion` from your read for each document that exists.
4. `clean`, then tell the user what changed and that the change is in the draft: it reaches a
   version when someone locks the next one in Settings.
