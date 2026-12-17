---
name: initiative
description: Add, edit or close an initiative in the budget dashboard from plain words, such as "cut paid search CPC 10% from March over two months"
argument-hint: <the initiative, in plain words>
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs" initiative *)
  - Read
  - AskUserQuestion
---

# Add an initiative

An initiative is planned work expected to move one driver of the budget: a cost per click, a
conversion rate, churn. The user says what they plan in plain words; the dashboard works out
what it does to users, revenue and margin. **The user never types an impact figure, and you
never suggest one**: the change is their estimate.

`budget.mjs` below is `node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs"`. The fields and the
driver paths are in the setup skill's [reference.md](../setup/reference.md), under
"initiatives".

## Find the dashboard

Use the dashboard link the user gives, or find it with `list_artifacts` (query `budget`) and
confirm which one when there are several. Read `model/structure`, `drafts/main` (or the latest
of `versions` if there is no draft) and the `initiatives` collection with `db_get` and
`db_list`. Write them to `budget-work/initiative-model.json` as
`{ "structure", "assumptions", "initiatives" }`. If there is no dashboard yet, say that
`/budget:setup` builds it first.

## Read what they said

From the user's words, fill in:

| Field        | How                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------- |
| `name`       | A short name, in their words                                                                                      |
| `driver`     | The one driver it moves, from the model's channels and funnel steps                                               |
| `change`     | "10% lower": relative `-0.1`. "To 3.5%": absolute `0.035`. "Add 20 partners": absolute, the current value plus 20 |
| `start`      | The month it starts. A month without a year is the next one to come                                               |
| `ramp`       | Months until full effect. "Over two months" is 1: half in the first month, all in the second. Immediate is 0      |
| `confidence` | Low, medium or high. Ask if they didn't say                                                                       |
| `status`     | Planned unless they say idea, in progress, shipped or dropped                                                     |
| `owner`      | Optional, plain text: a team or role is enough                                                                    |
| `id`         | Lowercase letters, digits and `_`, unique among the initiatives                                                   |

- When the words fit more than one driver ("improve conversion" on a four-step funnel), ask
  which step, offering the model's own step names.
- One initiative moves one driver. "Cut CPC and raise budget" is two initiatives: say so and
  offer both.
- Run `budget.mjs initiative --model budget-work/initiative-model.json --input '<json>'`. Fix
  any error with the user. For an absolute change, store its `from` as `change.from`.

## Confirm before writing

Say it back in one or two plain sentences, for example: "Paid search, cost per click: 10% lower
from March 2027, full effect by April. Medium confidence, planned." Then:

- **Conflict.** If the check names a conflict, another initiative already sets the same driver
  to a value in those months. It can't be included alongside: ask which one to keep, or to
  change one to a relative change.
- **Overlap.** If it names overlaps, say which initiatives also move this driver, and when.
  Both count, multiplied; the dashboard can't tell later which one moved the number.

Write only after a yes.

## Write it

- **New:** `db_write` op `set` on `initiatives/<id>`, no `ifVersion`.
- **Edit:** read the document first, then `db_write` op `update` with only the changed fields
  and its `ifVersion`. Never change its `id`.
- **Close:** set `status` to `shipped` or `dropped`, as the user says. Delete an initiative
  only when the user asks: dropped keeps it in the list, out of the forecast.

Locked versions keep their own copy of each initiative. Never write to `versions/`: an edit
here moves the forecast, and reaches a budget only when someone locks the next version.

## Task link

The model's `structure.task_tool` names the team's task tool. If it has one and this session
has a connector for it, offer to create a task for the initiative with that connector's create
issue or create task tool, named after the initiative. **Ask before creating it**: it writes
to another system. Store the link it returns as `link` if it starts with `https://`. Store
nothing else from the tool: no task state, no assignee. Without a connector, the user can
paste a link instead. Never name or assume one tool's API: use what the connector offers.

Then remove `budget-work/initiative-model.json` if the user doesn't want to keep it, and say
the initiative is in the dashboard's Initiatives tab.
