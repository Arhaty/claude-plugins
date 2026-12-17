/**
 * Actuals from connectors and CSV: placeholders, result paths, aggregates, where each figure
 * goes, which months a refresh pulls, and a pull against a fake connector.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  GLOBAL_FIGURES,
  aggregate,
  capabilitiesFor,
  figureTarget,
  fillInput,
  mergeMonth,
  monthBounds,
  parseCsv,
  pullMonth,
  readPath,
  refreshMonths,
  splitLine,
  toNumber,
} from '../scripts/lib/actuals.mjs';
import { DRIVERS } from '../scripts/lib/engine.mjs';
import { PLUGIN, schema, structure } from './helpers.mjs';

const s = structure({
  cost_lines: [{ id: 'agency', name: 'Search agency', category: 'agencies', channel: 'search' }],
});
const entry = (over = {}) => ({
  metric: 'channels.search.inputs.budget',
  server: 'Ads',
  tool: 'report',
  input: { from: '{month_start}', to: '{month_end}' },
  path: 'rows[*].cost',
  aggregate: 'sum',
  unit: 'money',
  ...over,
});
const noWait = async () => {};

describe('placeholders and paths', () => {
  it('knows the first and last day of each month, leap years included', () => {
    assert.deepEqual(monthBounds('2028-02'), {
      month: '2028-02',
      month_start: '2028-02-01',
      month_end: '2028-02-29',
    });
    assert.equal(monthBounds('2027-12').month_end, '2027-12-31');
  });

  it('fills placeholders at any depth and leaves everything else alone', () => {
    assert.deepEqual(
      fillInput({ range: ['{month_start}', '{month_end}'], label: 'm={month}', n: 3 }, '2027-04'),
      { range: ['2027-04-01', '2027-04-30'], label: 'm=2027-04', n: 3 }
    );
  });

  it('reads keys, indices and every item of an array', () => {
    const p = { rows: [{ cost: 10 }, { cost: '5.5' }], totals: [{ v: 7 }] };
    assert.deepEqual(readPath(p, 'rows[*].cost'), [10, '5.5']);
    assert.deepEqual(readPath(p, 'totals[0].v'), [7]);
    assert.deepEqual(readPath(p, 'rows[5].cost'), []);
    assert.deepEqual(readPath(p, 'missing.key'), []);
    assert.deepEqual(readPath(42, ''), [42]);
  });

  it('reads no inherited property', () => {
    assert.deepEqual(readPath({}, 'constructor'), []);
    assert.deepEqual(readPath({ a: {} }, 'a.__proto__'), []);
  });
});

describe('aggregates', () => {
  it('sums, averages and picks, from numbers and numeric strings', () => {
    assert.equal(aggregate([1, '2', '1,000'], 'sum'), 1003);
    assert.equal(aggregate([2, 4], 'mean'), 3);
    assert.equal(aggregate([2, 4], 'first'), 2);
    assert.equal(aggregate([2, 4], 'last'), 4);
    assert.equal(aggregate([], 'count'), 0);
    assert.equal(toNumber('12.5%'), 0.125);
  });

  it('refuses an empty path and a value that isn’t a number', () => {
    assert.throws(() => aggregate([], 'sum'), { code: 'empty' });
    assert.throws(() => aggregate(['n/a'], 'sum'), { code: 'not_number' });
    assert.throws(() => aggregate([{}], 'last'), { code: 'not_number' });
  });
});

describe('figures', () => {
  it('lists the same global figures as the schema', () => {
    assert.deepEqual(
      [...GLOBAL_FIGURES].sort(),
      Object.keys(schema.$defs.actuals_month.properties.global.properties).sort()
    );
  });

  it('sends each figure to the right document, checked against the model', () => {
    assert.deepEqual(figureTarget('global.mrr_end', s, DRIVERS), {
      doc: 'actuals',
      keys: ['global', 'mrr_end'],
    });
    assert.deepEqual(figureTarget('channels.search.steps.paid', s, DRIVERS).doc, 'actuals');
    assert.deepEqual(figureTarget('channels.search.inputs.cpc', s, DRIVERS).doc, 'actuals');
    const line = s.cost_lines[0].id;
    assert.deepEqual(figureTarget(`costs.${line}`, s, DRIVERS), { doc: 'costs', keys: [line] });
  });

  it('refuses a figure the model doesn’t have', () => {
    for (const bad of [
      'global.customer_email',
      'channels.nowhere.steps.paid',
      'channels.search.inputs.partners',
      'channels.search.steps.lunch',
      'costs.nothing',
      'everything',
    ])
      assert.ok(figureTarget(bad, s, DRIVERS).error, bad);
  });
});

describe('CSV paste', () => {
  it('splits on tabs, then semicolons, then commas, and keeps quoted separators', () => {
    assert.deepEqual(splitLine('2026-12;global.revenue;"1,200"'), [
      '2026-12',
      'global.revenue',
      '1,200',
    ]);
    assert.deepEqual(splitLine('a\tb;c\td'), ['a', 'b;c', 'd']);
    assert.deepEqual(splitLine('a,"say ""hi""",c'), ['a', 'say "hi"', 'c']);
  });

  it('reads commas as thousands only, and refuses a decimal comma', () => {
    assert.equal(toNumber('1,200'), 1200);
    assert.equal(toNumber('1,234,567.5'), 1234567.5);
    assert.equal(toNumber('12%'), 0.12);
    assert.equal(toNumber('1,5'), null);
    assert.equal(toNumber('12,34'), null);
  });

  it('reads commas, semicolons and tabs, skips a header, and says why a line is refused', () => {
    const { rows, refused } = parseCsv(
      [
        'month,figure,value',
        '2027-01,global.mrr_end,74200',
        '2027-01;channels.search.steps.paid;71',
        '2027-01\tchannels.search.inputs.cpc\t1.9',
        '2027-13,global.mrr_end,1',
        '2027-01,global.secret,1',
        '2027-01,global.mrr_end,lots',
        '2027-01,global.mrr_end,1,extra',
      ].join('\n'),
      s,
      DRIVERS
    );
    assert.deepEqual(
      rows.map((r) => [r.metric, r.value]),
      [
        ['global.mrr_end', 74200],
        ['channels.search.steps.paid', 71],
        ['channels.search.inputs.cpc', 1.9],
      ]
    );
    assert.deepEqual(
      refused.map((r) => r.reason),
      [
        'the month isn’t YYYY-MM',
        'there is no global figure secret',
        'the value isn’t a number',
        'more than three columns',
      ]
    );
  });
});

describe('which months a refresh pulls', () => {
  const months = ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05'];
  const actuals = { '2027-01': { closed: true }, '2027-02': { closed: true } };

  it('pulls the last closed month and every open month that has begun', () => {
    assert.deepEqual(refreshMonths(months, actuals, '2027-04'), ['2027-02', '2027-03', '2027-04']);
  });

  it('pulls nothing from the future, and a closed month only when asked', () => {
    assert.deepEqual(refreshMonths(months, {}, '2026-12'), []);
    assert.deepEqual(refreshMonths(months, actuals, '2027-04', ['2027-01', '2027-05']), [
      '2027-01',
    ]);
  });
});

describe('pulling a month', () => {
  it('asks a connector that cannot answer only once in a run, and keeps the rest', async () => {
    const calls = [];
    const call = async (server, tool) => {
      calls.push(`${server} ${tool}`);
      if (server === 'Billing')
        throw Object.assign(new Error('not connected'), { code: 'server_not_connected' });
      return { payload: { rows: [{ cost: 5 }] } };
    };
    const entries = [
      entry({ metric: 'global.mrr_end', server: 'Billing', tool: 'mrr', path: 'mrr' }),
      entry({ metric: 'global.new_paid', server: 'Billing', tool: 'subs', path: 'n' }),
      entry(),
    ];
    const blocked = new Map();
    const first = await pullMonth(call, entries, '2027-01', {
      sleep: noWait,
      parallel: 1,
      blocked,
    });
    const second = await pullMonth(call, entries, '2027-02', {
      sleep: noWait,
      parallel: 1,
      blocked,
    });
    assert.deepEqual(calls, ['Billing mrr', 'Ads report', 'Ads report']);
    for (const out of [first, second]) {
      assert.deepEqual(
        out.errors.map((e) => [e.metric, e.code]),
        [
          ['global.mrr_end', 'server_not_connected'],
          ['global.new_paid', 'server_not_connected'],
        ]
      );
      assert.equal(out.values.length, 1);
    }
  });

  it('keeps calling a connector after a failure that is the tool’s own', async () => {
    let n = 0;
    const call = async () => {
      n++;
      throw Object.assign(new Error('bad input'), { code: 'tool_error' });
    };
    const blocked = new Map();
    await pullMonth(call, [entry(), entry({ metric: 'channels.search.steps.visit' })], '2027-01', {
      sleep: noWait,
      blocked,
    });
    assert.equal(n, 2);
    assert.equal(blocked.size, 0);
  });

  it('calls each entry with the month filled in and aggregates the result', async () => {
    const calls = [];
    const call = async (server, tool, input) => {
      calls.push([server, tool, input]);
      return { payload: { rows: [{ cost: 100 }, { cost: 250 }] } };
    };
    const out = await pullMonth(call, [entry()], '2027-02', { sleep: noWait });
    assert.deepEqual(out, {
      values: [{ metric: 'channels.search.inputs.budget', value: 350 }],
      errors: [],
    });
    assert.deepEqual(calls, [['Ads', 'report', { from: '2027-02-01', to: '2027-02-28' }]]);
  });

  it('reads every text block when a tool answers in several', async () => {
    const call = async () => ({
      content: [
        { type: 'text', text: '{"cost": 3}' },
        { type: 'text', text: '{"cost": 4}' },
      ],
    });
    const out = await pullMonth(call, [entry({ path: '[*].cost' })], '2027-02', {
      sleep: noWait,
    });
    assert.equal(out.values[0].value, 7);
  });

  it('keeps a failure with its figure and pulls the rest', async () => {
    const call = async (server) => {
      if (server === 'Billing')
        throw Object.assign(new Error('not connected'), { code: 'server_not_connected' });
      return { payload: { rows: [] } };
    };
    const out = await pullMonth(
      call,
      [
        entry({ server: 'Billing', metric: 'global.mrr_end', path: 'mrr' }),
        entry({ metric: 'channels.search.steps.visit', path: 'rows', aggregate: 'count' }),
        entry({ metric: 'channels.search.inputs.cpc', path: 'rows[*].cpc' }),
      ],
      '2027-02',
      { sleep: noWait }
    );
    assert.deepEqual(out.values, [{ metric: 'channels.search.steps.visit', value: 0 }]);
    assert.deepEqual(
      out.errors.map((e) => [e.metric, e.code]),
      [
        ['global.mrr_end', 'server_not_connected'],
        ['channels.search.inputs.cpc', 'empty'],
      ]
    );
  });

  it('retries a retryable error once, after its wait, and nothing else', async () => {
    let n = 0;
    const waits = [];
    const flaky = async () => {
      n++;
      if (n === 1)
        throw Object.assign(new Error('busy'), {
          code: 'server_unavailable',
          retryable: true,
          retryAfterMs: 1200,
        });
      return { payload: { rows: [{ cost: 1 }] } };
    };
    const out = await pullMonth(flaky, [entry()], '2027-02', {
      sleep: async (ms) => waits.push(ms),
    });
    assert.equal(out.values[0].value, 1);
    assert.deepEqual(waits, [1200]);

    let m = 0;
    const denied = async () => {
      m++;
      throw Object.assign(new Error('expired'), { code: 'needs_reauth' });
    };
    const refused = await pullMonth(denied, [entry()], '2027-02', { sleep: noWait });
    assert.equal(m, 1);
    assert.equal(refused.errors[0].code, 'needs_reauth');

    let k = 0;
    const down = async () => {
      k++;
      throw Object.assign(new Error('down'), { code: 'server_unavailable', retryable: true });
    };
    await pullMonth(down, [entry()], '2027-02', { sleep: noWait });
    assert.equal(k, 2);
  });

  it('runs at most the parallel limit at once', async () => {
    let running = 0;
    let most = 0;
    const call = async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 2));
      running--;
      return { payload: { rows: [] } };
    };
    const entries = Array.from({ length: 9 }, () => entry({ aggregate: 'count', path: 'rows' }));
    await pullMonth(call, entries, '2027-02', { parallel: 3 });
    assert.equal(most, 3);
  });
});

describe('merging a month', () => {
  it('writes new figures over stored ones and keeps the rest, the closed flag included', () => {
    const line = s.cost_lines[0].id;
    const out = mergeMonth(
      { closed: true, global: { mrr_end: 1, revenue: 2 }, costs: { stray: 1 } },
      { [line]: 50 },
      [
        { metric: 'global.mrr_end', value: 9 },
        { metric: `costs.${line}`, value: 70 },
        { metric: 'global.secret', value: 1 },
      ],
      s,
      DRIVERS,
      '2027-03-02T08:00:00Z'
    );
    assert.deepEqual(out.actuals, {
      closed: true,
      global: { mrr_end: 9, revenue: 2 },
      fetched_at: '2027-03-02T08:00:00Z',
    });
    assert.deepEqual(out.costs, { [line]: 70 });
  });
});

describe('the capability declaration', () => {
  it('names each connector once, with the tools the mapping calls', () => {
    const caps = capabilitiesFor({
      entries: [
        entry({ server: 'Billing', tool: 'mrr' }),
        entry({ tool: 'report' }),
        entry({ tool: 'campaigns' }),
        entry({ tool: 'report' }),
      ],
    });
    assert.deepEqual(caps.mcp.servers, [
      { server: 'Ads', tools: ['campaigns', 'report'] },
      { server: 'Billing', tools: ['mrr'] },
    ]);
  });

  it('without a mapping, matches the declaration shipped with the dashboard', () => {
    const shipped = JSON.parse(readFileSync(join(PLUGIN, 'assets', 'capabilities.json'), 'utf8'));
    assert.deepEqual(capabilitiesFor({ entries: [] }), shipped);
  });
});
