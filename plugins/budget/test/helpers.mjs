import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLUGIN = fileURLToPath(new URL('../', import.meta.url));
export const schema = JSON.parse(
  readFileSync(join(PLUGIN, 'schemas', 'model.schema.json'), 'utf8')
);
export const clone = (value) => structuredClone(value);

/** Equal within floating-point noise; null must match null. */
export function near(actual, expected, message) {
  if (expected === null) return assert.equal(actual, null, message);
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) < 1e-9,
    `${message ?? ''} expected ${expected}, got ${actual}`
  );
}

/** Each value of a series, within floating-point noise. */
export function nearAll(actual, expected, message) {
  assert.equal(actual.length, expected.length, `${message ?? ''} length`);
  expected.forEach((value, i) => near(actual[i], value, `${message ?? ''}[${i}]`));
}

/** A web funnel with one paid search channel, twelve months of 2027. Invented figures. */
export function structure(overrides = {}) {
  return {
    version: 1,
    business_model: 'subscription',
    product: 'web',
    currency: 'EUR',
    period: { start: '2027-01', end: '2027-12' },
    funnel: {
      type: 'web',
      steps: [
        { id: 'visit', label: 'Visit' },
        { id: 'signup', label: 'Signup' },
        { id: 'active', label: 'Active' },
        { id: 'paid', label: 'Paid' },
      ],
    },
    channels: [{ id: 'search', name: 'Paid search', driver: 'media_budget' }],
    cost_lines: [],
    ltv_horizon: 36,
    ...overrides,
  };
}

/** 1000 budget at CPC 2: 500 visits, 50 signups, 25 active, 5 paid a month. */
export function assumptions(overrides = {}) {
  return {
    start: { paid: 100, mrr: 2000 },
    global: {
      churn: 0.1,
      arpu_new: 20,
      expansion_rate: 0.01,
      contraction_rate: 0.005,
      cogs_pct: 0.2,
    },
    channels: {
      search: {
        inputs: { budget: 1000, cpc: 2 },
        rates: { signup: 0.1, active: 0.5, paid: 0.2 },
      },
    },
    costs: {},
    ...overrides,
  };
}

export function initiative(overrides = {}) {
  return {
    id: 'cheaper_clicks',
    name: 'Cheaper clicks',
    driver: 'channels.search.inputs.cpc',
    change: { type: 'relative', value: -0.3 },
    start: '2027-03',
    ramp: 2,
    confidence: 'high',
    status: 'planned',
    ...overrides,
  };
}
