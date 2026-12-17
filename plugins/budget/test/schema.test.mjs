import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  driverPaths,
  lintAssumptions,
  lintDocument,
  lintInitiative,
  lintStructure,
} from '../scripts/lib/schema.mjs';
import { assumptions, clone, initiative, schema, structure } from './helpers.mjs';

const has = (errors, text) =>
  assert.ok(
    errors.some((e) => e.includes(text)),
    `expected "${text}" in ${JSON.stringify(errors)}`
  );

describe('structure', () => {
  it('accepts the fixture', () => {
    assert.deepEqual(lintStructure(structure(), schema), []);
  });

  it('refuses a period under twelve months', () => {
    has(
      lintStructure(structure({ period: { start: '2027-01', end: '2027-11' } }), schema),
      'at least 12 months'
    );
  });

  it('refuses a business model other than subscription', () => {
    has(lintStructure(structure({ business_model: 'marketplace' }), schema), 'business_model');
  });

  it('refuses a funnel that doesn’t end in paid', () => {
    const s = structure();
    s.funnel.steps.pop();
    has(lintStructure(s, schema), 'last step must be paid');
  });

  it('refuses an unknown driver and a duplicated channel', () => {
    has(
      lintStructure(structure({ channels: [{ id: 'x', name: 'X', driver: 'magic' }] }), schema),
      'driver'
    );
    const twice = [
      { id: 'x', name: 'X', driver: 'traffic' },
      { id: 'x', name: 'Y', driver: 'traffic' },
    ];
    has(lintStructure(structure({ channels: twice }), schema), 'x appears twice');
  });

  it('refuses fixed shares that don’t add up to 100%', () => {
    const s = structure({
      cost_lines: [
        {
          id: 'team',
          name: 'Team',
          channel: 'shared',
          category: 'team',
          source: 'manual',
          allocation: { type: 'fixed', shares: { search: 0.8 } },
        },
      ],
    });
    has(lintStructure(s, schema), 'add up to 100%');
  });

  it('refuses a shared line without an allocation, and a channel line with one', () => {
    const s = structure({
      cost_lines: [
        { id: 'team', name: 'Team', channel: 'shared', category: 'team', source: 'manual' },
        {
          id: 'tools',
          name: 'Tools',
          channel: 'search',
          category: 'tools',
          source: 'manual',
          allocation: { type: 'media_share' },
        },
      ],
    });
    const errors = lintStructure(s, schema);
    has(errors, 'needs an allocation');
    has(errors, 'only a shared line');
  });

  it('refuses a cost line for a channel that doesn’t exist', () => {
    const s = structure({
      cost_lines: [{ id: 'x', name: 'X', channel: 'tv', category: 'media', source: 'manual' }],
    });
    has(lintStructure(s, schema), 'no channel tv');
  });
});

describe('assumptions', () => {
  it('accepts the fixture', () => {
    assert.deepEqual(lintAssumptions(assumptions(), structure(), schema), []);
  });

  it('refuses a series that isn’t one value per month', () => {
    const a = assumptions();
    a.channels.search.inputs.budget = [1, 2, 3];
    has(lintAssumptions(a, structure(), schema), 'has 3 months, the period has 12');
  });

  it('refuses a missing driver input and a missing rate', () => {
    const a = assumptions();
    delete a.channels.search.inputs.cpc;
    delete a.channels.search.rates.paid;
    const errors = lintAssumptions(a, structure(), schema);
    has(errors, 'missing cpc');
    has(errors, 'missing paid');
  });

  it('refuses a lag curve that doesn’t add up to 100%', () => {
    const a = assumptions();
    a.channels.search.lags = { paid: [0.5, 0.4] };
    has(lintAssumptions(a, structure(), schema), 'lags.paid: must add up to 100%');
  });

  it('refuses assumptions for a channel the structure doesn’t have', () => {
    const a = assumptions();
    a.channels.tv = clone(a.channels.search);
    has(lintAssumptions(a, structure(), schema), 'no channel tv');
  });

  it('refuses a budgeted cost for an unknown line', () => {
    has(
      lintAssumptions(assumptions({ costs: { ghost: 10 } }), structure(), schema),
      'no cost line ghost'
    );
  });
});

describe('initiatives', () => {
  it('accepts the fixture', () => {
    assert.deepEqual(lintInitiative(initiative(), structure(), schema), []);
  });

  it('refuses a driver the model doesn’t have', () => {
    has(
      lintInitiative(
        initiative({ driver: 'channels.search.inputs.sessions' }),
        structure(),
        schema
      ),
      'not a driver'
    );
  });

  it('offers per-channel churn as a driver only with first-touch data', () => {
    assert.ok(!driverPaths(structure()).includes('channels.search.churn'));
    assert.ok(
      driverPaths(structure({ attribution: { first_touch: true } })).includes(
        'channels.search.churn'
      )
    );
  });

  it('refuses a from value on a relative change, and a cut of 100% or more', () => {
    const withFrom = initiative({ change: { type: 'relative', value: -0.1, from: 2 } });
    has(lintInitiative(withFrom, structure(), schema), 'only an absolute change');
    has(
      lintInitiative(initiative({ change: { type: 'relative', value: -1 } }), structure(), schema),
      'above -100%'
    );
  });

  it('refuses a link that isn’t https, and an unknown status', () => {
    has(lintInitiative(initiative({ link: 'http://example.com/1' }), structure(), schema), 'link');
    has(lintInitiative(initiative({ status: 'done' }), structure(), schema), 'status');
  });
});

describe('other documents', () => {
  it('checks a mapping entry', () => {
    const entry = {
      metric: 'channels.search.inputs.budget',
      server: 'Ads',
      tool: 'get_spend',
      input: { from: '{month_start}', to: '{month_end}' },
      path: 'rows[0].cost',
      aggregate: 'sum',
      unit: 'money',
    };
    assert.deepEqual(lintDocument({ entries: [entry] }, 'mapping', schema), []);
    has(
      lintDocument({ entries: [{ ...entry, aggregate: 'median' }] }, 'mapping', schema),
      'aggregate'
    );
  });

  it('refuses an unknown figure in a month of actuals', () => {
    assert.deepEqual(
      lintDocument({ closed: true, global: { mrr_end: 10 } }, 'actuals_month', schema),
      []
    );
    has(
      lintDocument({ global: { customer_email: 'x' } }, 'actuals_month', schema),
      'unknown key customer_email'
    );
  });

  it('checks a scenario', () => {
    assert.deepEqual(lintDocument({ name: 'More budget', base: 1 }, 'scenario', schema), []);
    has(lintDocument({ name: 'No base' }, 'scenario', schema), 'missing base');
  });

  it('checks a draft and a month of hand-entered costs', () => {
    assert.deepEqual(lintDocument({ base: 1, assumptions: assumptions() }, 'draft', schema), []);
    has(lintDocument({ assumptions: assumptions() }, 'draft', schema), 'missing base');
    assert.deepEqual(lintDocument({ agency: 1200, tools: 0 }, 'costs_month', schema), []);
    assert.ok(lintDocument({ agency: 'a lot' }, 'costs_month', schema).length > 0);
    assert.ok(lintDocument({ agency: -5 }, 'costs_month', schema).length > 0);
  });
});
