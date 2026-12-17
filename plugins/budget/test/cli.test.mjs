/**
 * budget.mjs as the skills run it: JSON in, JSON out, exit codes, the documents a setup seeds,
 * and what a re-run must never write.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { PLUGIN, assumptions, initiative, structure } from './helpers.mjs';

const SCRIPT = join(PLUGIN, 'scripts', 'budget.mjs');
const dir = mkdtempSync(join(tmpdir(), 'budget-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const entry = (overrides = {}) => ({
  metric: 'channels.search.inputs.budget',
  server: 'Example Ads',
  tool: 'get_report',
  input: { from: '{month_start}', to: '{month_end}' },
  path: 'rows[*].cost',
  aggregate: 'sum',
  unit: 'money',
  verified: '2027-01-04',
  ...overrides,
});

function model(overrides = {}) {
  return {
    structure: structure({
      cost_lines: [
        {
          id: 'agency',
          name: 'Search agency',
          channel: 'search',
          category: 'agencies',
          source: 'manual',
        },
      ],
    }),
    mapping: { entries: [entry()] },
    assumptions: assumptions({ costs: { agency: 500 } }),
    initiatives: [
      initiative(),
      initiative({ id: 'idea_only', name: 'Just an idea', status: 'idea' }),
    ],
    version: { name: 'Budget 2027', note: 'First budget' },
    ...overrides,
  };
}

let n = 0;
function file(value) {
  const path = join(dir, `in-${n++}.json`);
  writeFileSync(path, JSON.stringify(value));
  return path;
}

function cli(...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
}

describe('budget.mjs validate', () => {
  it('passes a whole model, exit 0', () => {
    const r = cli('validate', '--model', file(model()));
    assert.equal(r.code, 0);
    assert.deepEqual(r.out, { ok: true, errors: [] });
  });

  it('names each broken part, exit 1', () => {
    const m = model({
      mapping: {
        entries: [
          entry(),
          entry(),
          entry({ metric: 'channels.social.inputs.budget' }),
          entry({ metric: 'global.profit' }),
        ],
      },
      initiatives: [initiative({ driver: 'channels.search.inputs.reach' })],
      version: { name: ' ' },
    });
    const r = cli('validate', '--model', file(m));
    assert.equal(r.code, 1);
    const text = r.out.errors.join('\n');
    assert.match(text, /entries\[1\] channels\.search\.inputs\.budget: mapped twice/);
    assert.match(text, /entries\[2\].*social/);
    assert.match(text, /entries\[3\].*profit/);
    assert.match(text, /initiatives\.cheaper_clicks: driver: .*reach/);
    assert.match(text, /version\.name/);
  });

  it('stops at the structure when it is broken', () => {
    const m = model();
    m.structure.funnel.steps.pop();
    const r = cli('validate', '--model', file(m));
    assert.equal(r.code, 1);
    assert.ok(r.out.errors.every((e) => e.startsWith('structure: ')));
  });

  it('refuses a mapping entry marked verified with a boolean', () => {
    const r = cli(
      'validate',
      '--model',
      file(model({ mapping: { entries: [entry({ verified: true })] } }))
    );
    assert.equal(r.code, 1);
  });
});

describe('budget.mjs summary', () => {
  it('gives the headline over the period', () => {
    // 1000 a month at CPC 2: 5 paid a month. Churn 10% from 100: 50 + 50 × 0.9^12 at the end.
    const r = cli('summary', '--model', file(model({ initiatives: [], mapping: undefined })));
    assert.equal(r.code, 0);
    assert.equal(r.out.months, 12);
    assert.equal(r.out.period, '2027-01 to 2027-12');
    assert.equal(r.out.new_paid, 60);
    assert.equal(r.out.paid_end, 64.12);
    assert.equal(r.out.marketing_spend, 18000, 'media 1000 and agency 500 a month');
    assert.equal(r.out.blended_cac, 300);
    // LTV: ARPU 20 × margin 80% × 1 / churn 10% = 160, over CAC 300.
    assert.equal(r.out.ltv_cac, 0.53);
    assert.deepEqual(r.out.channels, { search: { new_paid: 60 } });
  });

  it('counts the initiatives v1 would include', () => {
    const without = cli('summary', '--model', file(model({ initiatives: [] }))).out;
    const withIt = cli('summary', '--model', file(model())).out;
    assert.ok(withIt.new_paid > without.new_paid, 'cheaper clicks bring more paid users');
  });

  it('refuses a model that does not validate', () => {
    const r = cli('summary', '--model', file(model({ assumptions: undefined })));
    assert.equal(r.code, 1);
    assert.equal(r.out.ok, false);
  });
});

describe('budget.mjs capabilities', () => {
  it('declares only the mapped connector tools', () => {
    const m = model({
      mapping: {
        entries: [
          entry(),
          entry({ metric: 'channels.search.steps.visit', tool: 'get_clicks' }),
          entry({ metric: 'global.mrr_end', server: 'Billing', tool: 'mrr' }),
        ],
      },
    });
    const r = cli('capabilities', '--model', file(m));
    assert.deepEqual(r.out.mcp, {
      servers: [
        { server: 'Billing', tools: ['mrr'] },
        { server: 'Example Ads', tools: ['get_clicks', 'get_report'] },
      ],
    });
    assert.deepEqual(Object.keys(r.out).sort(), ['db', 'downloads', 'mcp', 'user']);
  });

  it('declares no connector without a mapping', () => {
    const r = cli('capabilities', '--model', file(model({ mapping: undefined })));
    const shipped = JSON.parse(readFileSync(join(PLUGIN, 'assets', 'capabilities.json'), 'utf8'));
    assert.deepEqual(r.out, shipped);
  });
});

describe('budget.mjs seed and clean', () => {
  it('writes the first setup: structure, mapping, v1, draft and initiatives', () => {
    const out = join(dir, 'seed-new');
    const r = cli(
      'seed',
      '--model',
      file(model()),
      '--out',
      out,
      '--author',
      'u_1',
      '--date',
      '2027-01-04'
    );
    assert.equal(r.code, 0);
    assert.deepEqual(
      r.out.documents.map((d) => d.path),
      [
        'model/structure',
        'model/mapping',
        'versions/v1',
        'drafts/main',
        'initiatives/cheaper_clicks',
        'initiatives/idea_only',
      ]
    );
    const read = (path) =>
      JSON.parse(readFileSync(r.out.documents.find((d) => d.path === path).file_path, 'utf8'));
    const v1 = read('versions/v1');
    assert.equal(v1.number, 1);
    assert.equal(v1.name, 'Budget 2027');
    assert.equal(v1.note, 'First budget');
    assert.equal(v1.author, 'u_1');
    assert.equal(v1.date, '2027-01-04');
    assert.deepEqual(
      v1.initiatives.map((x) => x.id),
      ['cheaper_clicks'],
      'an idea is not locked in'
    );
    assert.deepEqual(read('drafts/main'), { base: 1, assumptions: model().assumptions });
    assert.equal(read('initiatives/idea_only').status, 'idea');
  });

  it('a re-run writes the structure, the mapping and the draft only', () => {
    const out = join(dir, 'seed-update');
    const r = cli('seed', '--model', file(model()), '--out', out, '--update', '--base', '3');
    assert.equal(r.code, 0);
    assert.deepEqual(
      r.out.documents.map((d) => d.path),
      ['model/structure', 'model/mapping', 'drafts/main']
    );
    const draft = JSON.parse(readFileSync(r.out.documents[2].file_path, 'utf8'));
    assert.equal(draft.base, 3);
  });

  it('a re-run without the latest version number is refused, exit 2', () => {
    const out = join(dir, 'seed-nobase');
    const r = cli('seed', '--model', file(model()), '--out', out, '--update');
    assert.equal(r.code, 2);
    assert.match(r.err, /--base/);
  });

  it('refuses a model that does not validate, writing nothing', () => {
    const out = join(dir, 'seed-bad');
    const r = cli('seed', '--model', file(model({ assumptions: undefined })), '--out', out);
    assert.equal(r.code, 1);
    assert.equal(existsSync(out), false);
  });

  it('clean removes only what seed wrote', () => {
    const out = join(dir, 'seed-clean');
    cli('seed', '--model', file(model()), '--out', out);
    writeFileSync(join(out, 'notes.txt'), 'keep me');
    const r = cli('clean', '--out', out);
    assert.equal(r.code, 0);
    assert.equal(r.out.removed.length, 6);
    assert.equal(readFileSync(join(out, 'notes.txt'), 'utf8'), 'keep me');
    assert.equal(existsSync(join(out, 'seed.json')), false);
  });

  it('clean removes the folder once it is empty, and is safe to run twice', () => {
    const out = join(dir, 'seed-empty');
    cli('seed', '--model', file(model()), '--out', out);
    assert.equal(cli('clean', '--out', out).code, 0);
    assert.equal(existsSync(out), false);
    assert.deepEqual(cli('clean', '--out', out).out, { removed: [] });
  });

  it('clean never removes a file outside the folder, whatever the index says', () => {
    const out = join(dir, 'seed-tampered');
    mkdirSync(out);
    const outside = join(dir, 'outside.txt');
    writeFileSync(outside, 'mine');
    writeFileSync(join(out, 'seed.json'), JSON.stringify({ documents: [{ file_path: outside }] }));
    assert.deepEqual(cli('clean', '--out', out).out, { removed: [] });
    assert.equal(readFileSync(outside, 'utf8'), 'mine');
  });
});

describe('budget.mjs connector checks', () => {
  it('fill puts the month into the input', () => {
    const r = cli('fill', '--entry', JSON.stringify(entry()), '--month', '2027-02');
    assert.deepEqual(r.out, { input: { from: '2027-02-01', to: '2027-02-28' } });
  });

  it('check-entry reads the value the dashboard would', () => {
    const result = file({ rows: [{ cost: 100.5 }, { cost: '1,200' }] });
    const r = cli('check-entry', '--entry', JSON.stringify(entry()), '--result', result);
    assert.equal(r.code, 0);
    assert.deepEqual(r.out, { ok: true, value: 1300.5 });
  });

  it('check-entry says why a path finds nothing, exit 1', () => {
    const result = file({ data: [] });
    const r = cli('check-entry', '--entry', JSON.stringify(entry()), '--result', result);
    assert.equal(r.code, 1);
    assert.equal(r.out.ok, false);
    assert.equal(r.out.code, 'empty');
  });
});

describe('budget.mjs initiative', () => {
  const m = () => model({ initiatives: [initiative()] });

  it('passes a new initiative and gives the value an absolute change replaces', () => {
    const x = initiative({
      id: 'better_signup',
      driver: 'channels.search.rates.signup',
      change: { type: 'absolute', value: 0.12 },
    });
    const r = cli('initiative', '--model', file(m()), '--input', JSON.stringify(x));
    assert.equal(r.code, 0);
    assert.equal(r.out.from, 0.1);
    assert.deepEqual(r.out.overlaps, []);
  });

  it('collapses overlaps to one row per other initiative', () => {
    const x = initiative({ id: 'more_cuts', start: '2027-06' });
    const r = cli('initiative', '--model', file(m()), '--input', JSON.stringify(x));
    assert.equal(r.code, 0);
    assert.deepEqual(r.out.overlaps, [
      {
        id: 'cheaper_clicks',
        driver: 'channels.search.inputs.cpc',
        from: '2027-06',
        to: '2027-12',
      },
    ]);
  });

  it('refuses a second absolute change on the same driver', () => {
    const first = initiative({ change: { type: 'absolute', value: 1.5 } });
    const second = initiative({ id: 'other_target', change: { type: 'absolute', value: 1.2 } });
    const r = cli(
      'initiative',
      '--model',
      file(model({ initiatives: [first] })),
      '--input',
      JSON.stringify(second)
    );
    assert.equal(r.code, 1);
    assert.match(r.out.errors.join(), /cheaper_clicks also sets channels\.search\.inputs\.cpc/);
  });

  it('refuses a start outside the period and a driver the model lacks', () => {
    for (const x of [
      initiative({ start: '2028-01' }),
      initiative({ start: '2026-12' }),
      initiative({ driver: 'channels.social.inputs.cpc' }),
    ]) {
      const r = cli('initiative', '--model', file(m()), '--input', JSON.stringify(x));
      assert.equal(r.code, 1, x.start + x.driver);
    }
  });

  it('checks an edit against the others, not against itself', () => {
    const edit = initiative({ ramp: 0 });
    const r = cli('initiative', '--model', file(m()), '--input', JSON.stringify(edit));
    assert.equal(r.code, 0);
    assert.deepEqual(r.out.overlaps, []);
  });
});

describe('budget.mjs usage', () => {
  it('exit 2 on an unknown command, a missing flag or bad JSON', () => {
    assert.equal(cli('frobnicate').code, 2);
    assert.equal(cli('validate').code, 2);
    assert.equal(cli('fill', '--entry', '{', '--month', '2027-01').code, 2);
    assert.equal(cli('fill', '--entry', '{}', '--month', '2027-13').code, 2);
    assert.equal(cli('validate', '--model', join(dir, 'missing.json')).code, 2);
  });

  it('page names the built dashboard', () => {
    const r = cli('page');
    assert.equal(r.out.path, join(PLUGIN, 'assets', 'dashboard.html'));
    assert.ok(existsSync(r.out.path));
  });
});
