# utm evals

Local only: they run Claude on your account and cost money, so CI does not run them. See
[CONTRIBUTING.md](../../../CONTRIBUTING.md#evals) for the command.

| Case                  | Checks                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `link-triggers`       | "Make me a tracking link for..." runs the link skill, and the link follows the convention. |
| `near-miss-chat`      | A question about GA4 reports runs neither skill.                                           |
| `reuses-saved-values` | A description maps to the right channel and reuses the saved campaign name.                |
| `refuses-closed-list` | A content value outside a closed list is refused with the allowed values.                  |
| `no-save-without-yes` | A link is shown and nothing is written to `links.csv` without a yes.                       |
| `setup-cleans-import` | Setup on a messy sheet proposes one clean value per group of variants for approval.        |

Every case but `near-miss-chat` builds its folder from `scaffold.sh`: a convention from the `geo`
preset and two saved links, or, for `setup-cleans-import`, an old sheet of links and no convention.
Nothing in them calls the network.

```bash
pnpm exec claude plugin eval plugins/utm --scaffold --allow-tools Bash Write Edit --ablation none
```
