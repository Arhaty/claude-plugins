import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  applyInitiatives,
  compute,
  diffAssumptions,
  expectedVsObserved,
  isIncluded,
  lockVersion,
  monthsBetween,
  run,
} from '../scripts/lib/engine.mjs';
import { assumptions, initiative, near, nearAll, structure } from './helpers.mjs';

const MONTHS = monthsBetween('2027-01', '2027-12');
const CPC = 'channels.search.inputs.cpc';
const SIGNUP = 'channels.search.rates.signup';
const cpc = (result) => result.assumptions.channels.search.inputs.cpc;

describe('a relative change', () => {
  it('ramps month by month over R = 2', () => {
    const out = applyInitiatives(assumptions(), [initiative()], MONTHS);
    nearAll(cpc(out).slice(0, 6), [2, 2, 2 * (1 - 0.1), 2 * (1 - 0.2), 2 * (1 - 0.3), 2 * 0.7]);
    assert.deepEqual(out.applied, ['cheaper_clicks']);
  });

  it('applies in full from the start month with R = 0', () => {
    const out = applyInitiatives(assumptions(), [initiative({ ramp: 0 })], MONTHS);
    nearAll(cpc(out).slice(0, 4), [2, 2, 1.4, 1.4]);
  });

  it('keeps ramping from before the period when it started earlier', () => {
    const out = applyInitiatives(assumptions(), [initiative({ start: '2026-12' })], MONTHS);
    nearAll(cpc(out).slice(0, 3), [2 * (1 - 0.2), 2 * 0.7, 2 * 0.7]);
  });

  it('has no effect when it starts after the period', () => {
    const out = applyInitiatives(assumptions(), [initiative({ start: '2028-01' })], MONTHS);
    nearAll(cpc(out), Array(12).fill(2));
  });

  it('never changes the assumptions it was given', () => {
    const a = assumptions();
    applyInitiatives(a, [initiative()], MONTHS);
    assert.equal(a.channels.search.inputs.cpc, 2);
  });
});

describe('an absolute change', () => {
  it('ramps the value from that month’s baseline to the target', () => {
    const lift = initiative({
      id: 'onboarding',
      driver: SIGNUP,
      change: { type: 'absolute', value: 0.13, from: 0.1 },
      start: '2027-01',
      ramp: 2,
    });
    const out = applyInitiatives(assumptions(), [lift], MONTHS);
    nearAll(out.assumptions.channels.search.rates.signup.slice(0, 4), [0.11, 0.12, 0.13, 0.13]);
  });
});

describe('stacking', () => {
  it('multiplies two relative changes on one driver and flags the overlap', () => {
    const a = initiative({ id: 'a', change: { type: 'relative', value: -0.1 }, ramp: 0 });
    const b = initiative({ id: 'b', change: { type: 'relative', value: -0.2 }, ramp: 0 });
    const out = applyInitiatives(assumptions(), [a, b], MONTHS);
    near(cpc(out)[2], 2 * 0.9 * 0.8);
    near(cpc(out)[1], 2);
    assert.deepEqual(out.overlaps[0], { driver: CPC, month: '2027-03', ids: ['a', 'b'] });
    assert.equal(out.overlaps.length, 10);
  });

  it('applies an absolute change first, then multiplies the relative one in', () => {
    const level = initiative({
      id: 'level',
      driver: SIGNUP,
      change: { type: 'absolute', value: 0.13 },
      start: '2027-01',
      ramp: 0,
    });
    const lift = initiative({
      id: 'lift',
      driver: SIGNUP,
      change: { type: 'relative', value: 0.1 },
      start: '2027-01',
      ramp: 0,
    });
    // Listed relative first: the order of the list doesn't matter.
    const out = applyInitiatives(assumptions(), [lift, level], MONTHS);
    near(out.assumptions.channels.search.rates.signup[0], 0.143);
  });

  it('refuses a second absolute change on the same driver', () => {
    const first = initiative({
      id: 'first',
      driver: SIGNUP,
      change: { type: 'absolute', value: 0.12 },
      start: '2027-02',
      ramp: 0,
    });
    const second = initiative({
      id: 'second',
      driver: SIGNUP,
      change: { type: 'absolute', value: 0.15 },
      start: '2027-04',
      ramp: 0,
    });
    const out = applyInitiatives(assumptions(), [second, first], MONTHS);
    assert.deepEqual(out.conflicts, [{ id: 'second', with: 'first', driver: SIGNUP }]);
    assert.deepEqual(out.applied, ['first']);
    near(out.assumptions.channels.search.rates.signup[5], 0.12);
  });
});

describe('which initiatives count', () => {
  it('counts planned, in progress and shipped; not idea or dropped', () => {
    const statuses = ['idea', 'planned', 'in_progress', 'shipped', 'dropped'];
    assert.deepEqual(
      statuses.map((status) => isIncluded(initiative({ status }))),
      [false, true, true, true, false]
    );
  });

  it('lets a scenario include an idea, leave out a planned one, and change an estimate', () => {
    const idea = initiative({
      id: 'idea',
      status: 'idea',
      ramp: 0,
      change: { type: 'relative', value: -0.5 },
    });
    const planned = initiative({ id: 'planned', ramp: 0 });
    const toggles = {
      idea: { include: true, change: { type: 'relative', value: -0.25 } },
      planned: { include: false },
    };
    const out = applyInitiatives(assumptions(), [idea, planned], MONTHS, { toggles });
    assert.deepEqual(out.applied, ['idea']);
    near(cpc(out)[2], 1.5);
  });

  it('keeps only high-confidence initiatives under the filter', () => {
    const high = initiative({ id: 'high', ramp: 0 });
    const low = initiative({
      id: 'low',
      confidence: 'low',
      ramp: 0,
      change: { type: 'relative', value: -0.5 },
    });
    const out = applyInitiatives(assumptions(), [high, low], MONTHS, { highOnly: true });
    assert.deepEqual(out.applied, ['high']);
    near(cpc(out)[2], 1.4);
  });
});

describe('versions', () => {
  const meta = { number: 1, name: 'Budget 2027', date: '2027-01-01' };

  it('freezes the initiatives it included, so later edits don’t reach it', () => {
    const live = [initiative({ ramp: 0 }), initiative({ id: 'later', status: 'idea' })];
    const version = lockVersion(meta, assumptions(), live);
    assert.deepEqual(
      version.initiatives.map((x) => x.id),
      ['cheaper_clicks']
    );
    const before = compute(structure(), version, 'budget').global.mrrEnd;

    live[0].change.value = -0.9;
    live[1].status = 'planned';
    const after = compute(structure(), version, 'budget').global.mrrEnd;
    assert.deepEqual(after, before);
    assert.equal(version.initiatives[0].change.value, -0.3);
    assert.throws(() => {
      version.assumptions.global.churn = 0;
    }, TypeError);
  });

  it('locks a scenario with the initiatives it includes and the estimates it changed', () => {
    const idea = initiative({ id: 'idea', status: 'idea', ramp: 0 });
    const planned = initiative({ id: 'planned', ramp: 0 });
    const toggles = {
      idea: { include: true, change: { type: 'relative', value: -0.5 } },
      planned: { include: false },
    };
    const version = lockVersion(meta, assumptions(), [idea, planned], toggles);
    assert.deepEqual(
      version.initiatives.map((x) => x.id),
      ['idea']
    );
    assert.equal(version.initiatives[0].change.value, -0.5);
    assert.equal(version.initiatives[0].status, 'planned');
    near(compute(structure(), version, 'budget').channels.search.top[2], 1000);
  });

  it('budget uses the version’s initiatives; forecast uses the live list', () => {
    const version = lockVersion(meta, assumptions(), [initiative({ ramp: 0 })]);
    const live = [initiative({ ramp: 0, change: { type: 'relative', value: -0.5 } })];
    const budget = compute(structure(), version, 'budget', { live });
    const forecast = compute(structure(), version, 'forecast', { live });
    // CPC 1.4 → 714.28 visits; CPC 1 → 1000 visits in March
    near(budget.channels.search.top[2], 1000 / 1.4);
    near(forecast.channels.search.top[2], 1000);
  });

  it('shows any budget or forecast as baseline, without initiatives', () => {
    const version = lockVersion(meta, assumptions(), [initiative({ ramp: 0 })]);
    const baseline = compute(structure(), version, 'budget', { withInitiatives: false });
    assert.equal(baseline.channels.search.top[2], 500);
    assert.deepEqual(baseline.initiatives.applied, []);
  });

  it('keeps only what a draft changes as a scenario’s overrides', () => {
    const base = assumptions();
    const draft = assumptions();
    draft.channels.search.inputs.budget = [2000, ...Array(11).fill(1000)];
    draft.global.churn = 0.08;
    const overrides = diffAssumptions(base, draft);
    assert.deepEqual(Object.keys(overrides).sort(), [
      'channels.search.inputs.budget',
      'global.churn',
    ]);
    const version = lockVersion(meta, base, []);
    const r = compute(structure(), version, 'budget', {
      scenario: { name: 's', base: 1, overrides },
    });
    assert.deepEqual(r, compute(structure(), lockVersion(meta, draft, []), 'budget'));
  });

  it('applies a scenario’s overrides on top of its base version', () => {
    const version = lockVersion(meta, assumptions(), []);
    const scenario = {
      name: 'More budget',
      base: 1,
      overrides: { 'channels.search.inputs.budget': 2000 },
    };
    const r = compute(structure(), version, 'budget', { scenario });
    assert.equal(r.channels.search.top[0], 1000);
    assert.equal(version.assumptions.channels.search.inputs.budget, 1000);
  });

  it('forecast takes closed months from actuals', () => {
    const version = lockVersion(meta, assumptions(), []);
    const actuals = { '2027-01': { closed: true, global: { paid_end: 120, mrr_end: 2500 } } };
    const r = compute(structure(), version, 'forecast', { actuals });
    assert.equal(r.global.mrrEnd[0], 2500);
    assert.equal(compute(structure(), version, 'budget', { actuals }).global.mrrEnd[0], 1910);
  });
});

describe('expected vs observed', () => {
  const cut = initiative({ start: '2027-01', ramp: 0, change: { type: 'relative', value: -0.2 } });
  const actualCpc = { '2027-01': 1.7, '2027-02': 1.5 };

  it('compares the actual driver with the version’s baseline in each closed month', () => {
    const rows = expectedVsObserved(cut, assumptions(), (m) => actualCpc[m] ?? null, MONTHS);
    assert.equal(rows.length, 2);
    near(rows[0].expected, -0.2);
    near(rows[0].observed, 1.7 / 2 - 1);
    near(rows[1].observed, 1.5 / 2 - 1);
    assert.equal(rows[0].overlap, false);
  });

  it('marks a month where another initiative moves the same driver', () => {
    const other = initiative({
      id: 'other',
      start: '2027-02',
      ramp: 0,
      change: { type: 'relative', value: -0.1 },
    });
    const { overlaps } = applyInitiatives(assumptions(), [cut, other], MONTHS);
    const rows = expectedVsObserved(
      cut,
      assumptions(),
      (m) => actualCpc[m] ?? null,
      MONTHS,
      overlaps
    );
    assert.deepEqual(
      rows.map((r) => r.overlap),
      [false, true]
    );
  });

  it('shows the actual value against a ramped target for an absolute change', () => {
    const lift = initiative({
      driver: SIGNUP,
      start: '2027-01',
      ramp: 1,
      change: { type: 'absolute', value: 0.14 },
    });
    const rows = expectedVsObserved(
      lift,
      assumptions(),
      (m) => (m === '2027-01' ? 0.115 : null),
      MONTHS
    );
    near(rows[0].expected, 0.12);
    near(rows[0].observed, 0.115);
  });

  it('carries an initiative’s effect through to paid users and revenue', () => {
    const base = run(structure(), assumptions());
    const out = applyInitiatives(assumptions(), [initiative({ ramp: 0 })], MONTHS);
    const r = run(structure(), out.assumptions);
    near(r.channels.search.steps.action.paid[2], (1000 / 1.4) * 0.1 * 0.5 * 0.2);
    assert.ok(r.global.mrrEnd[11] > base.global.mrrEnd[11]);
  });
});
