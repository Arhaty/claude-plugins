/**
 * What a skill pre-approves. A grant in `allowed-tools` runs without a prompt, so each one is
 * a reviewed entry here: a new grant fails until it is added, and a broad one is refused.
 * `append`, `render` and `builder` write files, so they are left to prompt.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SKILLS = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills');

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

const SCRIPT = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/utm.mjs"';
const ALLOWED = [
  `Bash(${SCRIPT} validate *)`,
  `Bash(${SCRIPT} channel *)`,
  `Bash(${SCRIPT} template *)`,
  `Bash(${SCRIPT} lint-convention *)`,
  'Read',
  'Grep',
  'Glob',
  'AskUserQuestion',
];

const names = readdirSync(SKILLS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

describe('skills pre-approve only listed, scoped tools', () => {
  for (const name of names) {
    it(`${name} grants only listed tools`, () => {
      const markdown = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
      for (const grant of grants(markdown)) assert.ok(ALLOWED.includes(grant), grant);
    });
  }

  for (const front of [
    'allowed-tools: Bash, Read',
    'allowed-tools: Read, Write',
    `allowed-tools:\n  - Read\n  - Bash(${SCRIPT} append *)`,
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

describe('skill descriptions stay short', () => {
  // Descriptions load into every session.
  for (const name of names) {
    it(`${name} description is under 200 characters`, () => {
      const markdown = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
      const description = markdown.match(/^description: (.*)$/m)?.[1] ?? '';
      assert.ok(description.length > 20 && description.length < 200, description);
    });
  }

  it('setup ends by pointing to the UTM tracking guide, once, after the example link', () => {
    const markdown = readFileSync(join(SKILLS, 'setup', 'SKILL.md'), 'utf8');
    const url =
      'https://arhaty.com/guides/utm-tracking?utm_source=claude&utm_medium=referral&utm_campaign=claude_plugins&utm_content=utm_onboarding';
    assert.equal(markdown.split(url).length - 1, 1);
    const show = markdown.slice(
      markdown.indexOf('## Show it working'),
      markdown.indexOf('## Importing a sheet')
    );
    assert.ok(show.includes(url), 'the guide line is in Show it working');
    assert.ok(show.indexOf(url) > show.indexOf('example link'), 'it comes after the example link');
    assert.doesNotMatch(markdown, /utm_term=/);
  });

  it('setup runs only when asked', () => {
    const markdown = readFileSync(join(SKILLS, 'setup', 'SKILL.md'), 'utf8');
    assert.match(markdown, /^disable-model-invocation: true$/m);
  });
});
