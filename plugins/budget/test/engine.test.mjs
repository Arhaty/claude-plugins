import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  allocateCosts,
  at,
  channelCost,
  ltv,
  monthOffset,
  monthsBetween,
  rampShare,
  ratio,
  run,
  variance,
} from '../scripts/lib/engine.mjs';
import { assumptions, near, nearAll, structure } from './helpers.mjs';

describe('months and series', () => {
  it('lists the months across a year end', () => {
    assert.deepEqual(monthsBetween('2026-11', '2027-02'), [
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
  });

  it('counts months between two months, negative when earlier', () => {
    assert.equal(monthOffset('2027-01', '2027-03'), 2);
    assert.equal(monthOffset('2027-01', '2026-12'), -1);
    assert.equal(monthOffset('2026-12', '2027-12'), 12);
  });

  it('reads a constant and a monthly series', () => {
    assert.equal(at(5, 3), 5);
    assert.equal(at([1, 2, 3], 1), 2);
    assert.equal(at(undefined, 0), 0);
  });

  it('answers null instead of dividing by zero', () => {
    assert.equal(ratio(1, 0), null);
    assert.equal(ratio(null, 2), null);
    assert.equal(ratio(3, 2), 1.5);
  });
});

describe('driver templates', () => {
  const first = (s, a, ch = 'search') => {
    const r = run(s, a);
    return { top: r.channels[ch].top[0], cost: r.channels[ch].driverCost[0], r };
  };

  it('media budget: budget ÷ CPC clicks, the budget is media cost', () => {
    const { top, cost } = first(structure(), assumptions());
    assert.equal(top, 500);
    assert.equal(cost, 1000);
  });

  it('partner count: partners × visits each, commission on the channel’s new MRR', () => {
    const s = structure({ channels: [{ id: 'aff', name: 'Affiliates', driver: 'partner_count' }] });
    const a = assumptions({
      channels: {
        aff: {
          inputs: { partners: 10, visits_per_partner: 30, commission_rate: 0.2 },
          rates: { signup: 0.1, active: 0.5, paid: 0.2 },
        },
      },
    });
    const { top, cost } = first(s, a, 'aff');
    assert.equal(top, 300);
    // 300 → 30 → 15 → 3 paid × 20 ARPU = 60 new MRR, × 20% commission
    near(cost, 12);
  });

  it('headcount: reps × meetings × meeting-to-lead, reps are team cost', () => {
    const s = structure({ channels: [{ id: 'out', name: 'Outbound', driver: 'headcount' }] });
    const a = assumptions({
      channels: {
        out: {
          inputs: { reps: 2, meetings_per_rep: 20, meeting_to_lead: 0.5, cost_per_rep: 5000 },
          rates: { signup: 1, active: 1, paid: 0.25 },
        },
      },
    });
    const { top, cost, r } = first(s, a, 'out');
    assert.equal(top, 20);
    assert.equal(cost, 10000);
    assert.equal(r.channels.out.driverCategory, 'team');
  });

  it('traffic: sessions enter the funnel at no driver cost', () => {
    const s = structure({ channels: [{ id: 'seo', name: 'SEO', driver: 'traffic' }] });
    const a = assumptions({
      channels: {
        seo: { inputs: { sessions: 1000 }, rates: { signup: 0.1, active: 0.5, paid: 0.2 } },
      },
    });
    const { top, cost } = first(s, a, 'seo');
    assert.equal(top, 1000);
    assert.equal(cost, 0);
  });

  it('existing base: paid users at the month’s start × referral rate, a reward each', () => {
    const s = structure({ channels: [{ id: 'ref', name: 'Referral', driver: 'existing_base' }] });
    const a = assumptions({
      channels: {
        ref: {
          inputs: { referral_rate: 0.01, reward_per_referral: 50 },
          rates: { signup: 1, active: 1, paid: 1 },
        },
      },
    });
    const { top, cost } = first(s, a, 'ref');
    assert.equal(top, 1);
    assert.equal(cost, 50);
  });
});

describe('funnel and cohort basis', () => {
  it('converts step by step in the same month without a lag', () => {
    const r = run(structure(), assumptions());
    const steps = r.channels.search.steps.action;
    assert.deepEqual(
      ['visit', 'signup', 'active', 'paid'].map((s) => steps[s][0]),
      [500, 50, 25, 5]
    );
    assert.equal(r.channels.search.steps.registration.paid[0], 5);
  });

  it('spreads conversions over the lag curve in action basis, not in registration basis', () => {
    const a = assumptions();
    a.channels.search.lags = { paid: [0.5, 0.5] };
    const r = run(structure(), a);
    nearAll(r.channels.search.steps.action.paid.slice(0, 3), [2.5, 5, 5]);
    nearAll(r.channels.search.steps.registration.paid.slice(0, 3), [5, 5, 5]);
  });

  it('weights a lagged conversion by the rate of the month the cohort entered', () => {
    const a = assumptions();
    a.channels.search.rates.paid = [0.2, 0.4, ...Array(10).fill(0.4)];
    a.channels.search.lags = { paid: [0, 1] };
    const r = run(structure(), a);
    // Month 1 converts month 0's 25 actives at month 0's 20%; month 2 converts month 1's at 40%.
    nearAll(r.channels.search.steps.action.paid.slice(0, 3), [0, 5, 10]);
  });
});

describe('paid users and revenue', () => {
  it('carries the paid-user stock: churn off the start, new paid on', () => {
    const r = run(structure(), assumptions());
    nearAll(r.global.paidStart.slice(0, 3), [100, 95, 90.5]);
    nearAll(r.global.churnedPaid.slice(0, 3), [10, 9.5, 9.05]);
    nearAll(r.global.paidEnd.slice(0, 3), [95, 90.5, 86.45]);
  });

  it('builds the MRR bridge: new, expansion, contraction, churn', () => {
    const r = run(structure(), assumptions());
    const g = r.global;
    nearAll(g.mrrStart.slice(0, 2), [2000, 1910]);
    nearAll(g.newMrr.slice(0, 2), [100, 100]);
    nearAll(g.expansion.slice(0, 2), [20, 19.1]);
    nearAll(g.contraction.slice(0, 2), [10, 9.55]);
    nearAll(g.churnedMrr.slice(0, 2), [200, 191]);
    nearAll(g.mrrEnd.slice(0, 2), [1910, 1828.55]);
    nearAll(g.revenue.slice(0, 2), [1910, 1828.55]);
  });
});

describe('costs and allocation', () => {
  const twoChannels = (allocation) =>
    structure({
      channels: [
        { id: 'a', name: 'A', driver: 'media_budget' },
        { id: 'b', name: 'B', driver: 'media_budget' },
      ],
      cost_lines: [
        {
          id: 'team',
          name: 'Team',
          channel: 'shared',
          category: 'team',
          source: 'manual',
          allocation,
        },
        { id: 'agency', name: 'Agency', channel: 'a', category: 'agencies', source: 'manual' },
        { id: 'hosting', name: 'Hosting', channel: 'shared', category: 'cogs', source: 'manual' },
      ],
    });
  const twoAssumptions = (budgetA, budgetB) =>
    assumptions({
      channels: {
        a: { inputs: { budget: budgetA, cpc: 2 }, rates: { signup: 0.1, active: 0.5, paid: 0.2 } },
        b: { inputs: { budget: budgetB, cpc: 2 }, rates: { signup: 0.1, active: 0.5, paid: 0.2 } },
      },
      costs: { team: 6000, agency: 500, hosting: 300 },
    });

  it('splits a shared line by fixed shares', () => {
    const s = twoChannels({ type: 'fixed', shares: { a: 0.5, b: 0.5 } });
    const r = run(s, twoAssumptions(1000, 3000));
    assert.equal(r.costs.byChannel.a.team[0], 3000);
    assert.equal(r.costs.byChannel.b.team[0], 3000);
    assert.equal(r.costs.byChannel.a.agencies[0], 500);
    assert.equal(channelCost(r.costs, 'a', 0), 1000 + 3000 + 500);
  });

  it('splits a shared line by each channel’s share of media spend', () => {
    const s = twoChannels({ type: 'media_share' });
    const r = run(s, twoAssumptions(1000, 3000));
    assert.equal(r.costs.byChannel.a.team[0], 1500);
    assert.equal(r.costs.byChannel.b.team[0], 4500);
  });

  it('leaves a media-share line unallocated in a month with no media spend', () => {
    const s = twoChannels({ type: 'media_share' });
    const r = run(s, twoAssumptions(0, 0));
    assert.equal(r.costs.shared.team[0], 6000);
    assert.equal(r.costs.byChannel.a.team, undefined);
  });

  it('puts COGS lines into COGS, not a channel', () => {
    const s = twoChannels({ type: 'fixed', shares: { a: 1, b: 0 } });
    const r = run(s, twoAssumptions(1000, 1000));
    assert.equal(r.costs.cogs[0], 300);
    // 20% of revenue plus the hosting line
    near(r.margin.cogs[0], r.global.revenue[0] * 0.2 + 300);
  });

  it('takes a closed month’s actual cost over the budgeted one', () => {
    const s = twoChannels({ type: 'fixed', shares: { a: 0.5, b: 0.5 } });
    const a = twoAssumptions(1000, 1000);
    const channels = run(s, a).channels;
    const actuals = { '2027-01': { closed: true, costs: { agency: 800 } } };
    const costs = allocateCosts(s, a, channels, monthsBetween('2027-01', '2027-12'), actuals);
    assert.equal(costs.byChannel.a.agencies[0], 800);
    assert.equal(costs.byChannel.a.agencies[1], 500);
  });
});

describe('margin and unit economics', () => {
  it('gross margin is revenue less COGS', () => {
    const r = run(structure(), assumptions());
    near(r.margin.amount[0], 1910 * 0.8);
    near(r.margin.pct[0], 0.8);
  });

  it('LTV is ARPU × margin × lifetime, capped at the horizon', () => {
    near(ltv(20, 0.8, 0.1, 36), 160);
    near(ltv(20, 0.8, 0.01, 36), 576);
    near(ltv(20, 0.8, 0, 36), 576);
    assert.equal(ltv(20, null, 0.1, 36), null);
  });

  it('CAC, ROI and payback per channel', () => {
    const r = run(structure(), assumptions());
    const m = r.units.byChannel.search.action[0];
    assert.equal(m.cost, 1000);
    near(m.cac, 200);
    near(m.ltv, 160);
    near(m.roi, (5 * 160 - 1000) / 1000);
    near(m.payback, 200 / (20 * 0.8));
  });

  it('uses blended churn and ARPU without first-touch data, and says so', () => {
    const a = assumptions();
    a.channels.search.churn = 0.02;
    const r = run(structure(), a);
    assert.equal(r.units.byChannel.search.blended, true);
    near(r.units.byChannel.search.action[0].ltv, 160);
  });

  it('uses the channel’s own churn with first-touch data', () => {
    const a = assumptions();
    a.channels.search.churn = 0.05;
    const r = run(structure({ attribution: { first_touch: true } }), a);
    assert.equal(r.units.byChannel.search.blended, false);
    near(r.units.byChannel.search.action[0].ltv, 20 * 0.8 * 20);
  });

  it('blended CAC counts every channel and the unallocated shared cost', () => {
    const s = structure({
      cost_lines: [
        {
          id: 'tools',
          name: 'Tools',
          channel: 'shared',
          category: 'tools',
          source: 'manual',
          allocation: { type: 'media_share' },
        },
      ],
    });
    const a = assumptions({ costs: { tools: 500 } });
    const r = run(s, a);
    near(r.units.blended.action[0].cac, 1500 / 5);
  });
});

describe('forecast from actuals', () => {
  const actuals = {
    '2027-01': {
      closed: true,
      channels: {
        search: {
          inputs: { budget: 1200, cpc: 2.4 },
          steps: { visit: 500, signup: 40, active: 20, paid: 4 },
        },
      },
      global: { paid_end: 120, mrr_end: 2500 },
    },
    '2027-02': { closed: false, global: { paid_end: 999 } },
  };

  it('uses closed months’ actuals and ignores open ones', () => {
    const r = run(structure(), assumptions(), actuals);
    assert.equal(r.global.paidEnd[0], 120);
    assert.equal(r.global.mrrEnd[0], 2500);
    assert.equal(r.channels.search.steps.action.paid[0], 4);
    assert.equal(r.channels.search.driverCost[0], 1200);
    assert.deepEqual(r.closed.slice(0, 2), [true, false]);
  });

  it('carries stocks on from the last closed month', () => {
    const r = run(structure(), assumptions(), actuals);
    assert.equal(r.global.paidStart[1], 120);
    near(r.global.paidEnd[1], 120 * 0.9 + 5);
    assert.equal(r.global.mrrStart[1], 2500);
  });

  it('has no registration-basis figure for a closed month without cohort data', () => {
    const r = run(structure(), assumptions(), actuals);
    assert.equal(r.channels.search.steps.registration.paid[0], null);
    assert.equal(r.units.byChannel.search.registration[0].cac, null);
    assert.equal(r.units.blended.registration[0].new_paid, null);
    assert.equal(r.channels.search.steps.registration.paid[1], 5);
  });

  it('uses cohort data for registration basis when a connector gives it', () => {
    const withCohort = structuredClone(actuals);
    withCohort['2027-01'].channels.search.cohort = { signup: 40, active: 22, paid: 6 };
    const r = run(structure(), assumptions(), withCohort);
    assert.equal(r.channels.search.steps.registration.paid[0], 6);
  });
});

describe('variance', () => {
  it('gives absolute and % difference, null where either side is missing', () => {
    const v = variance([110, null, 90], [100, 100, -100]);
    near(v[0].abs, 10);
    near(v[0].pct, 0.1);
    assert.deepEqual(v[1], { abs: null, pct: null });
    near(v[2].pct, 1.9);
  });
});

describe('ramp share', () => {
  it('is full at once with no ramp, and reaches full after R months with one', () => {
    assert.equal(rampShare(0, 0), 1);
    assert.deepEqual(
      [0, 1, 2, 3].map((k) => rampShare(k, 2)),
      [1 / 3, 2 / 3, 1, 1]
    );
    assert.equal(rampShare(-1, 2), 0);
  });
});
