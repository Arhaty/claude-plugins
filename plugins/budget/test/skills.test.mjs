/**
 * The skills: frontmatter, what each pre-approves, and that every budget.mjs command and file
 * they name exists. A grant in `allowed-tools` runs without a prompt, so each one is a reviewed
 * entry here: a new grant fails until it is added, and a broad one is refused. `seed` and
 * `clean` write files, so they are left to prompt.
 */

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { COMMANDS } from '../scripts/budget.mjs';
import { PLUGIN } from './helpers.mjs';

const SKILLS = join(PLUGIN, 'skills');

/** Every `allowed-tools` entry, inline or a YAML list, with quotes stripped. */
function grants(markdown) {
  const lines = markdown.split(/\n---\n/)[0].split('\n');
  const at = lines.findIndex((line) => line.startsWith('allowed-tools:'));
  if (at === -1) return [];
  const inline = lines[at].slice('allowed-tools:'.length).trim();
  const items = inline
    ? inline.split(',')
    : lines
        .slice(at + 1)
        .filter((line) => !/^\s*(#.*)?$/.test(line))
        .map((line) => line.match(/^\s*-\s+(.*)$/)?.[1])
        .filter((item, i, all) => item !== undefined && all.slice(0, i).every(Boolean));
  return items.map((item) => item.trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean);
}

const SCRIPT = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/budget.mjs"';
const ALLOWED = [
  ...['validate', 'summary', 'capabilities', 'fill', 'check-entry', 'initiative'].map(
    (c) => `Bash(${SCRIPT} ${c} *)`
  ),
  `Bash(${SCRIPT} page)`,
  'Read',
  'AskUserQuestion',
];

const names = readdirSync(SKILLS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const skill = (name) => readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');

describe('skills', () => {
  it('are setup and initiative', () => {
    assert.deepEqual(names.sort(), ['initiative', 'setup']);
  });

  for (const name of names) {
    it(`${name}: frontmatter names it and describes it in under 200 characters`, () => {
      const markdown = skill(name);
      assert.match(markdown, /^---\n/);
      assert.equal(markdown.match(/^name: (.*)$/m)?.[1], name);
      const description = markdown.match(/^description: (.*)$/m)?.[1] ?? '';
      assert.ok(description.length > 20 && description.length < 200, description);
    });

    it(`${name}: grants only listed, scoped tools`, () => {
      for (const grant of grants(skill(name))) assert.ok(ALLOWED.includes(grant), grant);
    });

    it(`${name}: every budget.mjs command it names exists`, () => {
      const used = [...skill(name).matchAll(/budget\.mjs"?\s+([a-z-]+)/g)].map((m) => m[1]);
      assert.ok(used.length > 0);
      for (const command of used) assert.ok(COMMANDS.includes(command), command);
    });

    it(`${name}: every relative link resolves`, () => {
      for (const [, target] of skill(name).matchAll(/\]\(([^)#]+\.md)\)/g)) {
        assert.ok(existsSync(join(SKILLS, name, target)), target);
      }
    });

    it(`${name}: no em dashes`, () => {
      assert.doesNotMatch(skill(name), /\u2014/);
    });
  }

  it('setup runs only by name: it publishes and writes a database', () => {
    assert.match(skill('setup'), /^disable-model-invocation: true$/m);
  });

  it('seed and clean are never pre-approved', () => {
    for (const name of names)
      for (const grant of grants(skill(name))) assert.doesNotMatch(grant, / (seed|clean)\b/);
  });

  for (const front of [
    'allowed-tools: Bash, Read',
    'allowed-tools: Read, Write',
    `allowed-tools:\n  - Read\n  - Bash(${SCRIPT} seed *)`,
    `allowed-tools:\n  - Read\n  - Bash(${SCRIPT} *)`,
    'allowed-tools:\n  - Read\n  - Edit',
  ]) {
    it(`refuses ${JSON.stringify(front)}`, () => {
      const found = grants(`---\nname: x\n${front}\n---\n`);
      assert.ok(found.length > 1, 'the grants were read');
      assert.ok(
        found.some((grant) => !ALLOWED.includes(grant)),
        'a broad grant passed'
      );
    });
  }
});

describe('reference.md', () => {
  const ref = readFileSync(join(SKILLS, 'setup', 'reference.md'), 'utf8');

  it('lists every driver input the engine knows', async () => {
    const { DRIVERS } = await import('../scripts/lib/engine.mjs');
    for (const [driver, { inputs }] of Object.entries(DRIVERS)) {
      assert.match(ref, new RegExp(`\`${driver}\``), driver);
      for (const input of inputs) assert.match(ref, new RegExp(`\`${input}\``), input);
    }
  });

  it('lists every global figure a connector can fill', async () => {
    const { GLOBAL_FIGURES } = await import('../scripts/lib/actuals.mjs');
    for (const f of GLOBAL_FIGURES) assert.match(ref, new RegExp(`\`global\\.${f}\``), f);
  });

  it('has no em dashes', () => {
    assert.doesNotMatch(ref, /\u2014/);
    assert.ok(dirname(SKILLS));
  });
});
