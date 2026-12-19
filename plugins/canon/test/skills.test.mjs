/**
 * The rules in a skill that decide whether code merges. A skill is prose, so these
 * pin the text: rewording it is fine, and dropping the rule fails here.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, describe, expect, it } from './helpers.mjs';

const skill = (name) => readFileSync(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');

describe('staging merges only on a success for the head commit', () => {
  const staging = skill('staging');

  it('reads every check run on the head SHA, not one that happens to have passed', () => {
    expect(staging).toContain(
      'sha=$(node "${CLAUDE_PLUGIN_ROOT}/scripts/gh-get.mjs" "repos/{owner}/{repo}/pulls/<number>" --jq .head.sha)'
    );
    expect(staging).toContain('commits/$sha/check-runs');
    // A failing call prints nothing, which must not read as nothing having run.
    expect(staging).toContain(
      '--jq ".check_runs[] | $buckets") \\\n  && if [ -z "$runs" ]; then echo none; else sort <<<"$runs" | uniq -c; fi'
    );
    expect(staging).toContain(
      'if .status != "completed" or .conclusion == "action_required" then "pending"'
    );
    expect(staging).toContain('elif .conclusion == "success" then "success"');
    // A run cancelled by a later one on the same head is superseded, not failing.
    expect(staging).toContain(
      'elif (.conclusion | IN("skipped", "neutral", "cancelled", "stale")) then "ignored"'
    );
    expect(staging).toContain('else "failing" end');
    // A query that only counts successes passes on one quick check beside a failing one.
    expect(staging).not.toContain('select(.conclusion == "success")] | length');
  });

  it('passes only on a success with nothing pending or failing', () => {
    expect(staging).toMatch(/Only a success on the head SHA is a pass/);
    expect(staging).toMatch(/missing run and a run that\s+ended `skipped` or `neutral` are not/);
    expect(staging).toMatch(
      /passes only when at least one is `success`, none is `pending` and none is `failing`/
    );
  });

  it('merges on the head CI verified', () => {
    expect(staging).toContain(
      'gh api -X PUT "repos/{owner}/{repo}/pulls/<number>/merge" \\\n  -f merge_method=merge -f sha="$sha"'
    );
    expect(staging).toMatch(/run step 6's check-run query on it once more first/);
  });
});

describe('staging starts CI on a head nothing has run on, once', () => {
  const staging = skill('staging');

  it("reads the configured workflow's runs on the head SHA", () => {
    expect(staging).toContain(
      'node "${CLAUDE_PLUGIN_ROOT}/scripts/gh-get.mjs" --paginate "repos/{owner}/{repo}/actions/workflows/<workflow>/runs?head_sha=$sha&per_page=100"'
    );
    expect(staging).toContain(
      '--jq ".workflow_runs[] | $buckets") \\\n  && if [ -z "$runs" ]; then echo none; else sort <<<"$runs" | uniq -c; fi'
    );
    expect(staging).toMatch(/A query that fails is not an empty answer/);
  });

  it('decides on dispatching before it watches the checks', () => {
    expect(staging.indexOf('/dispatches')).toBeLessThan(
      staging.indexOf('**Then wait for the checks**')
    );
    expect(staging.indexOf('sha=$(node')).toBeLessThan(staging.indexOf('head_sha=$sha'));
  });

  it("dispatches on the pull request's branch, with the base input when there is one", () => {
    expect(staging).toContain(
      "--jq 'select(.head.repo.full_name == .base.repo.full_name) | .head.ref')"
    );
    expect(staging).toMatch(/An empty `branch` is a pull request from a fork/);
    expect(staging).toContain('actions/workflows/<workflow>/dispatches');
    expect(staging).toContain('-f ref="$branch" -f "inputs[<baseInput>]=<integration>"');
    expect(staging).toMatch(/Leave out the `inputs` field when `<baseInput>` is null/);
  });

  it('refuses to dispatch on top of a run, or to retry a failure', () => {
    expect(staging).toMatch(/\*\*`success` or `pending`: do not dispatch\.\*\*/);
    expect(staging).toMatch(/\*\*`failing`: do not dispatch\.\*\*/);
    expect(staging).toMatch(/Never\s+dispatch a second time for the same head/);
    expect(staging).toMatch(/reported in one line and never retried/);
  });

  it('decides on fresh reads of the queries, not the watch or the read before the dispatch', () => {
    expect(staging).toMatch(/read the check-run query below every 30 seconds/);
    expect(staging).toMatch(/never from the read\s+before the dispatch/);
  });

  it('tells a moved head from a run that failed to start', () => {
    expect(staging).toMatch(/\*\*The head moved\*\*/);
    expect(staging).toMatch(/\*\*Otherwise the run failed to start:\*\*/);
  });

  it('stops on a dispatched run that skipped itself rather than waiting out the timeout', () => {
    expect(staging).toMatch(/the workflow\s+skipped itself on this head/);
  });

  it('waits for a late run only when step 5 could have started one', () => {
    expect(staging).toMatch(/up to 90 seconds before taking an empty\s+answer as final/);
    expect(staging).toMatch(/Otherwise one read is enough/);
  });

  it('still needs the configured workflow to succeed before it merges', () => {
    expect(staging).toMatch(/the configured workflow's\s+success is required too/);
  });
});

describe('GitHub calls work in a cloud session, which refuses GraphQL', () => {
  // Every `gh pr` subcommand but `ready` reads or writes through GraphQL. `ready` is the one
  // allowed outside the cloud: REST has no ready endpoint.
  const GRAPHQL = /gh pr (?!ready\b)[a-z]/;

  it.each(['staging', 'build', 'ship', 'production'])('%s runs no gh pr call but ready', (name) => {
    const code = [...skill(name).matchAll(/```bash\n([^]*?)```/g)].map((m) => m[1]).join('\n');
    expect(code).not.toMatch(GRAPHQL);
    expect(code).not.toMatch(/gh api graphql/);
  });

  it.each(['staging', 'build'])('%s marks ready through the proxy in the cloud', (name) => {
    const text = skill(name);
    expect(text).toContain('`printenv CLAUDE_CODE_REMOTE` prints `true`');
    // A compound command no longer matches the `gh pr ready` grant.
    expect(text).not.toMatch(/if \[ "\$CLAUDE_CODE_REMOTE"/);
    expect(text).toContain(
      'gh api -X POST "repos/{owner}/{repo}/pulls/<number>/ccr/ready_for_review"'
    );
  });

  it.each(['staging', 'production'])('%s reads GitHub through the GET-only script', (name) => {
    const code = [...skill(name).matchAll(/```bash\n([^]*?)```/g)].map((m) => m[1]).join('\n');
    // A `gh api` with no -X is a read, or a POST once a field is given: neither belongs here.
    expect(code).not.toMatch(/gh api (?!-X )/);
    expect(code).toContain('node "${CLAUDE_PLUGIN_ROOT}/scripts/gh-get.mjs" "repos/');
  });

  it('deletes the branch after the merge unless the config says not to, and warns on a 403', () => {
    const staging = skill('staging');
    expect(staging).toContain('gh api -X DELETE "repos/{owner}/{repo}/git/refs/heads/<branch>"');
    expect(staging).toMatch(/unless `branches\.deleteAfterMerge` is `false`/);
    expect(staging).toMatch(/A failure here is a warning, never a failed merge/);
    expect(staging).not.toContain('--delete-branch');
  });

  it('never names the pull request by a shell variable, which protect-merge refuses', () => {
    const staging = skill('staging');
    expect(staging).not.toMatch(/\bnumber=\$\(|\$number\b|pulls\/\$/);
    expect(staging).toMatch(/Write the number into every later command as a literal/);
  });
});

describe('skills pre-approve only scoped tools', () => {
  /** Every `allowed-tools` entry, inline or a YAML list at any indent, with quotes stripped. */
  const grants = (markdown) => {
    const lines = markdown.split(/\n---\n/)[0].split('\n');
    const at = lines.findIndex((line) => line.startsWith('allowed-tools:'));
    if (at === -1) return [];
    const inline = lines[at].slice('allowed-tools:'.length).trim();
    const items = [];
    if (inline) {
      // Split on commas outside parentheses: a grant can hold `%(refname)`.
      let depth = 0;
      let item = '';
      for (const char of `${inline},`) {
        if (char === ',' && depth === 0) {
          if (item.trim()) items.push(item.trim());
          item = '';
          continue;
        }
        if (char === '(') depth += 1;
        if (char === ')') depth -= 1;
        item += char;
      }
    } else {
      for (const line of lines.slice(at + 1)) {
        if (/^\s*(#.*)?$/.test(line)) continue;
        const item = line.match(/^\s*-\s+(.*)$/);
        if (!item) break;
        items.push(item[1]);
      }
    }
    return items.map((item) => item.trim().replace(/^(['"])(.*)\1$/, '$2'));
  };

  // A wildcard after one of these adds only arguments the command reads: no write, no upload,
  // no command it runs. `gh pr ready` takes only `--undo` besides the number.
  // `git diff` and `git log` take `--output=<file>`; that write is accepted for read-only skills
  // that would otherwise prompt on every diff.
  const READ_ONLY = [
    'git diff ',
    'git for-each-ref ',
    'git log ',
    'git ls-tree ',
    'git ls-files ',
    'git merge-base --is-ancestor ',
    'git rev-parse --verify --quiet ',
    'git status --porcelain ',
    'gh pr view ',
    'gh pr list ',
    'gh pr checks ',
    'gh run list ',
  ];
  // Plugin scripts whose every subcommand under the wildcard only reads, or writes only to the
  // tracker the skill is there to move. `scaffold.mjs apply` writes the project, so only `plan`.
  // An exact command passes only from this list, so a new one is a reviewed change here, not a
  // line that slips into a skill's frontmatter.
  const EXACT = [
    'git branch --show-current',
    'git check-ignore -q .env.local',
    'git config user.name',
    'git fetch --prune origin',
    'git fetch --quiet --prune origin',
    'git fetch origin',
    'git pull --ff-only',
    'git push -u origin HEAD',
    'sort -u',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/canon-index.mjs"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/canon-index.mjs" --check',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/config.mjs"',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/pickup.mjs"',
  ];
  const SAFE_WILDCARDS = [
    'gh pr ready *',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/tracker.mjs" *',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/gh-get.mjs" *',
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/scaffold.mjs" plan *',
    // `claim` and `block` write only to the tracker the skill is there to move.
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/pickup.mjs" *',
  ];
  const PLAIN_TOOLS = ['Read', 'Grep', 'Glob', 'AskUserQuestion'];

  const scoped = (grant) => {
    if (PLAIN_TOOLS.includes(grant)) return true;
    const bash = grant.match(/^Bash\((.+)\)$/);
    if (bash) {
      const command = bash[1];
      if (command.includes('..')) return false;
      // Claude Code ends the parenthesised part at the first `)`, so the rest of the grant is lost.
      if (command.includes(')')) return false;
      // A second command chained after a granted prefix rides on its approval.
      if (/[;&|`$<>\n]/.test(command.replaceAll('${CLAUDE_PLUGIN_ROOT}', ''))) return false;
      if (EXACT.includes(command) || SAFE_WILDCARDS.includes(command)) return true;
      return READ_ONLY.some((prefix) => command.startsWith(prefix));
    }
    const file = grant.match(/^(?:Edit|Write)\((.+)\)$/);
    // Under `.claude/` only the domain map: a grant on the settings would let a skill widen its own
    // permissions without a prompt.
    return (
      Boolean(file) &&
      /^\.\/(docs\/[^*]|\.claude\/canon-domains\.json$)/.test(file[1]) &&
      !file[1].includes('..')
    );
  };

  it.each(
    readdirSync(join(ROOT, 'skills'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  )('%s grants only listed exact commands, read-only commands and project paths', (name) => {
    for (const grant of grants(skill(name))) expect(scoped(grant), grant).toBe(true);
  });

  it.each([
    ['inline', 'allowed-tools: Read, Bash'],
    ['unindented list', 'allowed-tools:\n- Read\n- Bash'],
    ['deep list', 'allowed-tools:\n    - Read\n    - Bash'],
    ['quoted item', 'allowed-tools:\n  - Read\n  - "Bash"'],
    ['comment line', 'allowed-tools:\n  - Read\n  # shell\n  - Bash'],
    ['blank line', 'allowed-tools:\n  - Read\n\n  - Bash'],
  ])('reads a %s, so a reformatted grant is still checked', (_, front) => {
    expect(grants(`---\nname: x\n${front}\n---\n`)).toEqual(['Read', 'Bash']);
  });

  it('keeps an inline grant whole when it holds parentheses', () => {
    const front =
      "allowed-tools: Read, Bash(git for-each-ref --format='%(refname)' refs/remotes/origin)";
    expect(grants(`---\nname: x\n${front}\n---\n`)).toEqual([
      'Read',
      "Bash(git for-each-ref --format='%(refname)' refs/remotes/origin)",
    ]);
  });

  it.each([
    'Bash',
    'Bash(*)',
    'Bash(:*)',
    'Bash(git *)',
    'Bash(gh *)',
    'Bash(gh api *)',
    'Bash(git fetch *)',
    'Bash(git commit *)',
    'Bash(node *)',
    'Bash(gh pr edit * --body-file *)',
    'Edit',
    'Edit(**)',
    'Write(/**)',
    'Write(./**)',
    'Edit(./docs/../src/**)',
    'Edit(./.claude/settings.json)',
    'Write(./.claude/settings.local.json)',
    'Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/../../x.mjs" *)',
    'Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/../../x.mjs")',
    'Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/scaffold.mjs" *)',
    'Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config.mjs" *)',
    'Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/scaffold.mjs" apply)',
    'Bash(git push --force origin HEAD)',
    'Bash(git reset --hard)',
    'Bash(gh pr merge --admin --squash)',
    'Bash(git status --porcelain * && git push --force origin HEAD)',
    'Bash(gh pr view *; gh pr merge --admin --squash)',
    'Bash(gh pr list * | sh)',
    'Bash(git ls-tree $(rm -rf .))',
    "Bash(git for-each-ref --format='%(refname)' refs/remotes/origin)",
  ])('refuses %s', (grant) => {
    expect(scoped(grant), grant).toBe(false);
  });
});

describe("review runs the project's own checks", () => {
  it('runs each extra skill on the same scope and folds its findings in under the same bar', () => {
    const review = skill('review');
    expect(review).toMatch(
      /With `review\.extraSkills` in the config, run each one on the same scope/
    );
    expect(review).toMatch(/never a wider one/);
    expect(review).toMatch(/under the bar above/);
  });
});

describe('the build step and the required check', () => {
  const staging = skill('staging');
  const gate = readFileSync(join(ROOT, 'references/gate.md'), 'utf8');

  it('runs the build last, with its env, and skips it only when requires fails', () => {
    expect(gate).toMatch(/typecheck, lint, format, test, build/);
    expect(gate).toContain('env NAME=value ... <command>');
    expect(gate).toMatch(/\*\*Exit 0: run the build\.\*\*/);
    expect(gate).toMatch(/never skip it when there is no `requires`/);
    expect(gate).toMatch(/A skipped build is not a pass/);
    for (const name of ['build', 'staging', 'review']) {
      expect(skill(name), name).toContain('${CLAUDE_PLUGIN_ROOT}/references/gate.md');
    }
  });

  it('merges only on a success of the required check, and never dispatches it twice', () => {
    expect(staging).toContain('commits/$sha/check-runs?check_name=<check>&per_page=100');
    expect(staging).toMatch(/a `success` or `pending` run of `<check>` means do not\s+dispatch/);
    expect(staging).toMatch(/A skipped or absent `<check>` is not\s+a pass/);
  });
});

describe('the autonomous flow', () => {
  const define = skill('define');
  const setup = skill('setup');

  it('reviews the spec in define only with autonomy.specReview on, and otherwise hands over as before', () => {
    expect(define).toMatch(/\*\*Review the spec, only when `autonomy\.specReview` is `true`\.\*\*/);
    expect(define).toMatch(/With it `false` or left out,\s+skip to step 7/);
    expect(define).toMatch(/After step 6 only, one more line: \*\*Review\.\*\*/);
    // The hand-over that step 7 makes is the one every project got before.
    expect(define).toMatch(
      /7\. \*\*Stop with the spec written, the frontier empty and the status `draft`\.\*\*/
    );
  });

  it("gives the reviewer the spec's path and the branch, never the conversation, and caps it at two rounds", () => {
    expect(define).toMatch(/One `canon:reviewer` subagent/);
    expect(define).toMatch(/Give it the\s+spec's path and the branch, never this conversation/);
    expect(define).toMatch(/\*\*Round 2, only if round 1 changed the spec\*\*/);
    expect(define).toMatch(/reviews only what\s+`diff -u <copy> <spec>` changes/);
    expect(define).toMatch(/\*\*Never a round 3\.\*\*/);
  });

  it('fixes what is settled, asks on a decision, and dismisses style', () => {
    expect(define).toMatch(/- \*\*Fix\*\*: a gap whose answer follows from the canon/);
    expect(define).toMatch(/- \*\*Ask the owner\*\*: the finding would overturn a Decisions row/);
    expect(define).toMatch(/- \*\*Dismiss\*\*: wording, naming, formatting, preference/);
    expect(define).toMatch(/dismissed as\s+oscillation/);
    expect(define).toMatch(/Answering it does not add a review round/);
  });

  it('asks in setup whether specs take the issue name, only with a tracker', () => {
    const setup = skill('setup');
    expect(setup).toMatch(
      /\*\*Whether specs take the issue's name\*\* \(`specs\.naming`: `"issue"`\)/
    );
    expect(setup).toMatch(/Specs\s+already numbered keep their names/);
  });

  it('asks about the flow in setup with no as the default, and pickup only with a tracker', () => {
    expect(setup).toMatch(
      /\*\*Whether Claude reviews specs and builds approved issues on its own\.\*\* Default no/
    );
    expect(setup).toMatch(/\*\*Pickup\*\* \(`autonomy\.pickup`\), \*\*only with a tracker\*\*/);
    expect(setup).toMatch(/Leave `autonomy`\s+out when the owner said no to both switches/);
    expect(setup).toMatch(/\*\*Offer the schedule, only when `autonomy\.pickup` is on\.\*\*/);
    expect(setup).toContain('`/canon:pickup --unattended` every 2 hours (`0 */2 * * *`)');
    expect(setup).toMatch(/needs the tracker's API key/);
    expect(setup).toMatch(/What it costs when there is nothing to build/);
  });

  it('runs a step the model cannot invoke by reading its file, and keeps the owner-only commands unreachable', () => {
    const ship = skill('ship');
    expect(ship).toContain('Read ${CLAUDE_PLUGIN_ROOT}/skills/<name>/SKILL.md and follow it');
    // A command fills these in throughout its own file, so a prompt that names them by their
    // variables would read as the path and the arguments twice over.
    for (const name of ['ship', 'pickup']) {
      expect(skill(name), name).not.toMatch(/`?\$\{CLAUDE_PLUGIN_ROOT\}`? in (it|that file) is/);
      expect(skill(name), name).not.toMatch(/with `?\$ARGUMENTS`? set to/);
    }
    expect(ship).not.toMatch(/`Run \/canon:build/);
    expect(skill('pickup')).toContain('`${CLAUDE_PLUGIN_ROOT}/skills/ship/SKILL.md`');
    for (const name of ['approve', 'production', 'define', 'setup', 'pickup', 'ship', 'build']) {
      expect(skill(name), name).toMatch(/^disable-model-invocation: true$/m);
    }
    for (const name of ['ship', 'pickup']) {
      expect(skill(name), name).not.toMatch(/skills\/(approve|production)\/SKILL\.md/);
    }
  });

  it('never asks in the chat when unattended: it blocks on the issue and ends', () => {
    const ship = skill('ship');
    expect(ship).toMatch(/\*\*Unattended, never ask in the chat and never guess\.\*\*/);
    expect(ship).toMatch(/post the report with its \*\*Stopped\.\*\* line, and end the run/);
    expect(ship).toMatch(/Pass it on to\s+`\/canon:build`/);
    expect(skill('build')).toMatch(/including "ask whether to resume", is\s+then a stop/);
    expect(skill('staging')).toMatch(
      /\*\*Under `\/canon:ship`, neither question is asked here\*\*/
    );
  });

  it('picks with the script, one issue a run, and blocks a dead run before going on', () => {
    const pickup = skill('pickup');
    expect(pickup).toMatch(
      /\*\*It must have a `tracker` block and `autonomy\.pickup` set to `true`\*\*/
    );
    const steps = pickup.slice(pickup.indexOf('## Steps'));
    expect(steps.indexOf('git fetch --prune origin')).toBeGreaterThanOrEqual(0);
    expect(steps.indexOf('git fetch --prune origin')).toBeLessThan(
      steps.indexOf('node "${CLAUDE_PLUGIN_ROOT}/scripts/pickup.mjs"')
    );
    expect(pickup).toMatch(/never pick an issue by reading the board yourself/);
    expect(pickup).toContain('node "${CLAUDE_PLUGIN_ROOT}/scripts/pickup.mjs" block <ID>');
    // A pipe is a compound command, which an unattended run could stall on.
    const code = [...pickup.matchAll(/```bash\n([^]*?)```/g)].map((m) => m[1]).join('\n');
    expect(code).not.toMatch(/\|/);
    expect(pickup).toMatch(/One line, `Nothing to build\.`/);
    expect(pickup).toMatch(/\*\*One issue per run\.\*\* Never loop back to step 1/);
    // Moving back to approved would carry on from the dead branch, not start over.
    expect(pickup).not.toMatch(/back to approved to start over/);
  });

  it('claims the picked issue before shipping, and notes each step so the run stays live', () => {
    const pickup = skill('pickup');
    const claim = pickup.indexOf('pickup.mjs" claim <ID>');
    expect(claim).toBeGreaterThanOrEqual(0);
    expect(claim).toBeLessThan(pickup.indexOf('Run `/canon:ship` on it'));
    expect(pickup).toMatch(/`--picked approved` or `--picked blocked`/);
    const ship = skill('ship');
    expect(ship).toMatch(/Read a `building` issue\s+then as the role named/);
    expect(pickup).toMatch(/\*\*`claimed: false` means another run has it\*\*/);
    expect(ship).toMatch(/\*\*With `autonomy\.pickup` on, note each step on the issue\*\*/);
    expect(ship).toMatch(/note each step on the issue\*\*[^]*?attended or not/);
    expect(ship).toMatch(/\*\*A refusal while picked is a stop, not a plain refusal\*\*/);
    expect(skill('build')).toMatch(
      /let no hour pass without a\s+push or a one-line `comment <ID>`/
    );
    expect(skill('build')).toMatch(
      /moved it to `building` as its claim: read it as the role named/
    );
  });

  it('says an unattended run needs its permissions granted up front', () => {
    expect(skill('pickup')).toMatch(/\*\*Unattended means no permission prompts either\.\*\*/);
    expect(skill('setup')).toMatch(/\*\*Nobody is there to approve a permission prompt\.\*\*/);
  });
});

describe('the flags never reach a lookup', () => {
  it.each(['ship', 'build'])(
    '%s looks up the spec and the issue by <target>, not the arguments',
    (name) => {
      const text = skill(name);
      expect(text).toMatch(/\*\*`<target>` below is the spec number or issue alone\*\*/);
      expect(text).not.toMatch(/docs\/specs\/\$ARGUMENTS/);
      expect(text).not.toMatch(/\/canon:review \$ARGUMENTS/);
      expect(text).not.toMatch(/`\$ARGUMENTS` is then the issue's identifier/);
    }
  );
});
