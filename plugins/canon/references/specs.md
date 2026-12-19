# Where the spec lives, and how it ends

Read this when `.claude/canon.json` has a `specs` block. Each setting left out is the behaviour
the skills describe, and the whole block left out is all of them: `naming` `"number"`, `archive`
`"repo"` and `commitWhileDrafting` `true`.

## The file: `specs.naming`

- **`number`**: `docs/specs/NNN-<slug>.md`, as the skills describe.
- **`branch`**: `docs/specs/<branch>.md`, named after the branch the spec is on, with each `/` in
  the branch name as `-`: `docs/specs/abc-123-rate-limit-reset.md`, or
  `docs/specs/feat-rate-limit.md` for `feat/rate-limit`. There is no number:
  - **Finding the branch's spec** is that one path, never the `'docs/specs/[0-9]*.md'` lookup:
    `spec="docs/specs/$(git branch --show-current | tr / -).md"`. It exists, committed, staged or
    untracked, or the branch has no spec. Where a skill reads "the one active spec the branch
    adds", it is this file.
  - **Wherever a skill says `NNN`**, in a commit subject, a `Spec: NNN` body line or a hand-back,
    use the file name without `.md`.
  - **`/canon:define` takes no number** and runs no slug check: the branch is new, so its file
    name is too. A file of that name already on another remote branch is a stop.
  - **A command that takes a spec number** (`/canon:build`, `/canon:ship`, `/canon:review`) takes
    the issue identifier with a tracker, and the branch name without one.
- **`issue`**, which needs a `tracker` block: `docs/specs/<id>-<slug>.md`, named after the
  spec's issue, where `<id>` is the identifier in lowercase and `<slug>` is what the branch
  carries after it. `feat/abc-123-rate-limit-reset`, `abc-123-rate-limit-reset` and
  `user/abc-123-rate-limit-reset` all write `docs/specs/abc-123-rate-limit-reset.md`: no number,
  no prefix and no user name. The tracker gives each identifier out once, so two specs drafted at
  the same time never get the same name. There is no number:
  - **Finding the branch's spec** is that one path, never the `'docs/specs/[0-9]*.md'` lookup,
    with `<id>` from the issue, or from the branch name when no issue was given:
    `branch=$(git branch --show-current); spec="docs/specs/<id>${branch#*<id>}.md"`. It exists,
    committed, staged or untracked, or the branch has no spec. Where a skill reads "the one
    active spec the branch adds", it is this file. **A branch cut before the switch** keeps its
    numbered spec: when that path does not exist and the branch adds one
    `docs/specs/[0-9]*.md`, that file is its spec, and no command renames it.
  - **Wherever a skill says `NNN`**, in a commit subject, a `Spec: NNN` body line, the spec's H1
    or a hand-back, use the identifier as the tracker writes it: `docs: approve spec ABC-123`,
    `Spec: ABC-123`, `# ABC-123 — <Change name>`. The spec still carries its `**Issue:**` line.
  - **`/canon:define` takes no number** and runs no slug check: the identifier is the name. A
    spec for the same identifier anywhere else is a stop, naming the file and the branch it is
    on:

    ```bash
    git fetch --prune origin
    for ref in $(git for-each-ref --format='%(refname:short)' refs/remotes/origin); do
      git ls-tree -r --name-only "$ref" -- docs/specs | sed "s|^|$ref: |"
    done | grep -E ": docs/specs/(archive/)?<id>[-.]"
    ```

  - **A command that takes a spec number** (`/canon:build`, `/canon:ship`, `/canon:review`) takes
    the issue identifier, as it does with any tracker.

## Drafting: `specs.commitWhileDrafting`

- **`true`**: `/canon:define` commits and pushes the spec every round, as it describes.
- **`false`**: the spec stays uncommitted while it is drafted.
  - **`/canon:define`** writes the spec, and any `docs/canon/` edit the owner asks for, and
    commits and pushes nothing, in any round. The branch it cuts has no upstream. A revision round
    edits the file in place; there is never a commit or push owed. Say in the hand-back that the
    draft is on this machine only, until `/canon:approve`.
  - **`/canon:approve`** expects the uncommitted spec: changes no commit holds, in the spec or in
    `docs/canon/`, are not a refusal. Every other check stands. It commits the spec, with its
    status line set when it has one, as `docs: approve spec NNN`; a `docs/canon/` edit as a commit
    of its own; and then pushes with `git push -u origin HEAD`. That push is the first.

## When it ships: `specs.archive`

- **`repo`**: `/canon:staging` marks the spec `shipped` and moves it to `docs/specs/archive/`.
- **`tracker`**, which needs a `tracker` block: the issue is the archive, and `docs/specs/` holds
  only work in flight. `/canon:staging` step 4 is instead:

  ```bash
  printf '%s' "$(cat "$spec")" | node "${CLAUDE_PLUGIN_ROOT}/scripts/tracker.mjs" comment <ID>
  git rm -q -- "$spec"
  git commit -m "docs: archive spec to <ID>" -m "Part of <ID>"
  ```

  **Post first, and stop if the post fails.** Never delete a spec that was not posted: the comment
  is the only copy that outlives the branch. The deletion is a commit on the branch, so it merges
  with the work and the integration branch never carries the spec. The status line, if any, is
  not set to `shipped` first: the issue says it. The hand-back names the issue the spec was
  posted to instead of an archived path, and `/canon:production` counts a spec deleted from
  `docs/specs/` in the release as one that shipped.

- **Numbers, with `archive` `"tracker"` and `naming` `"number"`.** A shipped spec leaves `docs/specs/`, so the
  files alone would give its number out again. `/canon:define` step 3 takes the highest
  three-digit prefix ever committed under `docs/specs/`, on any branch, plus one:

  ```bash
  git -c core.quotePath=false log --all --format= --name-only -- docs/specs \
    | grep -oE '^docs/specs/[0-9]{3}-' | grep -oE '[0-9]{3}' | sort -n | tail -1
  ```

  In a shallow clone (`git rev-parse --is-shallow-repository` prints `true`), run
  `git fetch --unshallow origin` first: the history is the record.

- **Abandoned, with `archive` `"tracker"`.** On the owner's instruction only, post the spec to its issue,
  stopping if the post fails, then delete its branch unmerged:

  ```bash
  { printf 'Abandoned.\n\n'; cat "$spec"; } | node "${CLAUDE_PLUGIN_ROOT}/scripts/tracker.mjs" comment <ID>
  ```

  The status line is not set: the integration branch never held the spec, and the comment is the
  only copy. The owner cancels the issue in the tracker. With the branch gone, the spec's number
  can be given out again; none of its commits reached `<integration>`, so nothing there collides.
