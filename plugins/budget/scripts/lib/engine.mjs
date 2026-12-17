/**
 * The budget model's maths: pure functions, no DOM, no I/O, no imports.
 *
 * This file runs in node (tests and the CLI) and, inlined by scripts/build.mjs, in the
 * dashboard page. The numbers on screen are the numbers under test, so nothing here may
 * depend on where it runs. The engine never rounds: the page rounds for display only.
 *
 * Shapes (validated by schemas/model.schema.json):
 *
 *   structure   what the business looks like: period, funnel, channels, cost lines
 *   assumptions one version's inputs: driver inputs, rates, lags, global rates, budgeted costs
 *   initiative  planned work that changes one driver (applyInitiatives)
 *   actuals     { 'YYYY-MM': month } with closed months replacing the forecast (run)
 *
 * A series is a number (the same every month) or an array with one value per month.
 */

// ---------------------------------------------------------------- months and series

/** The months from start to end inclusive, as 'YYYY-MM'. */
export function monthsBetween(start, end) {
  const [sy, sm] = start.split('-').map(Number);
  const [ey, em] = end.split('-').map(Number);
  const out = [];
  for (let y = sy, m = sm; y < ey || (y === ey && m <= em); m === 12 ? (y++, (m = 1)) : m++) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return out;
}

/** Months from `from` to `to`, both 'YYYY-MM': negative when `to` is earlier. */
export function monthOffset(from, to) {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

/** A series' value in month index i. */
export function at(series, i) {
  if (series === undefined || series === null) return 0;
  if (Array.isArray(series)) return series[i] ?? 0;
  return series;
}

/** A series as an array of n values. */
export function expand(series, n) {
  return Array.from({ length: n }, (_, i) => at(series, i));
}

const sum = (values) => values.reduce((a, b) => a + b, 0);

/** Division that answers null instead of Infinity or NaN. */
export function ratio(a, b) {
  if (a === null || b === null || b === 0) return null;
  return a / b;
}

// ---------------------------------------------------------------- driver templates

/**
 * Each template turns its inputs into the volume entering the funnel's first step and the
 * cost the driver itself creates. `ctx` carries what a template needs from outside the channel.
 */
export const DRIVERS = {
  media_budget: {
    inputs: ['budget', 'cpc'],
    top: (v) => ratio(v.budget, v.cpc) ?? 0,
    cost: (v) => ({ category: 'media', amount: v.budget }),
  },
  partner_count: {
    inputs: ['partners', 'visits_per_partner', 'commission_rate'],
    top: (v) => v.partners * v.visits_per_partner,
    cost: (v, ctx) => ({ category: 'media', amount: v.commission_rate * ctx.newMrr }),
  },
  headcount: {
    inputs: ['reps', 'meetings_per_rep', 'meeting_to_lead', 'cost_per_rep'],
    top: (v) => v.reps * v.meetings_per_rep * v.meeting_to_lead,
    cost: (v) => ({ category: 'team', amount: v.reps * v.cost_per_rep }),
  },
  traffic: {
    inputs: ['sessions'],
    top: (v) => v.sessions,
    cost: () => ({ category: 'media', amount: 0 }),
  },
  existing_base: {
    inputs: ['referral_rate', 'reward_per_referral'],
    top: (v, ctx) => ctx.paidStart * v.referral_rate,
    cost: (v, ctx) => ({ category: 'media', amount: ctx.top * v.reward_per_referral }),
  },
};

// ---------------------------------------------------------------- initiatives

/** The share of an initiative's change that applies k months after its start. */
export function rampShare(k, ramp) {
  if (k < 0) return 0;
  if (!ramp) return 1;
  return Math.min(1, (k + 1) / (ramp + 1));
}

/** Statuses that count in budgets and forecasts unless a scenario says otherwise. */
export const INCLUDED_STATUSES = ['planned', 'in_progress', 'shipped'];

/** Whether an initiative counts, after a scenario's toggles and the high-confidence filter. */
export function isIncluded(initiative, { toggles = {}, highOnly = false } = {}) {
  const toggle = toggles[initiative.id];
  const included =
    toggle && 'include' in toggle ? toggle.include : INCLUDED_STATUSES.includes(initiative.status);
  if (!included) return false;
  return !highOnly || initiative.confidence === 'high';
}

/** Read and write a driver by its path, such as 'channels.paid_search.rates.signup'. */
function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function setPath(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const parent = keys.reduce((o, k) => (o[k] ??= {}), obj);
  parent[last] = value;
}

/**
 * Apply initiatives to a copy of the assumptions.
 *
 * In each month, absolute changes apply first and set the level, then relative changes
 * multiply: level × Π(1 + cᵢ × fᵢ). Two absolute changes on the same driver in the same month
 * are a conflict: the later one (by start month, then list order) is left out and reported.
 * Any driver with more than one initiative in a month is reported as an overlap.
 *
 * Returns { assumptions, applied, conflicts, overlaps }, where `applied` lists the initiatives
 * that took effect and `overlaps` is [{ driver, month, ids }].
 */
export function applyInitiatives(assumptions, initiatives, months, options = {}) {
  const n = months.length;
  const out = structuredClone(assumptions);
  const toggles = options.toggles ?? {};
  const active = initiatives
    .map((initiative, order) => ({ initiative, order }))
    .filter(({ initiative }) => isIncluded(initiative, options))
    .map(({ initiative, order }) => {
      const change = toggles[initiative.id]?.change ?? initiative.change;
      return { ...initiative, change, order, startIndex: monthOffset(months[0], initiative.start) };
    })
    .sort((a, b) => a.start.localeCompare(b.start) || a.order - b.order);

  const conflicts = [];
  const applied = [];
  const byDriver = new Map();
  for (const item of active) {
    const list = byDriver.get(item.driver) ?? [];
    if (item.change.type === 'absolute') {
      const clash = list.find(
        (other) => other.change.type === 'absolute' && overlapsInPeriod(other, item, n)
      );
      if (clash) {
        conflicts.push({ id: item.id, with: clash.id, driver: item.driver });
        continue;
      }
    }
    list.push(item);
    byDriver.set(item.driver, list);
    applied.push(item.id);
  }

  const overlaps = [];
  for (const [driver, list] of byDriver) {
    const baseline = expand(getPath(assumptions, driver), n);
    const values = baseline.map((base, i) => {
      const live = list.filter((item) => effectiveFrom(item, n) <= i);
      if (live.length > 1) overlaps.push({ driver, month: months[i], ids: live.map((x) => x.id) });
      let level = base;
      for (const item of live.filter((x) => x.change.type === 'absolute')) {
        level = base + (item.change.value - base) * rampShare(i - item.startIndex, item.ramp);
      }
      for (const item of live.filter((x) => x.change.type === 'relative')) {
        level *= 1 + item.change.value * rampShare(i - item.startIndex, item.ramp);
      }
      return level;
    });
    setPath(out, driver, values);
  }
  return { assumptions: out, applied, conflicts, overlaps };
}

/** The first month index an initiative affects: 0 if it started earlier, n if it starts later. */
function effectiveFrom(item, n) {
  return Math.min(Math.max(item.startIndex, 0), n);
}

/** Absolute changes last from their start to the end of the period, so any two overlap. */
function overlapsInPeriod(a, b, n) {
  return effectiveFrom(a, n) < n && effectiveFrom(b, n) < n;
}

/**
 * Expected and observed change for one initiative, per closed month from its start.
 * Observed compares the driver's actual value with the version's baseline value. It is never
 * attribution: where another initiative overlaps the same driver and month, `overlap` is true.
 */
export function expectedVsObserved(initiative, baseline, actualDriver, months, overlaps = []) {
  const start = monthOffset(months[0], initiative.start);
  if (start >= months.length) return [];
  const series = expand(getPath(baseline, initiative.driver), months.length);
  const rows = [];
  for (let i = Math.max(start, 0); i < months.length; i++) {
    const actual = actualDriver(months[i]);
    if (actual === null || actual === undefined) continue;
    const share = rampShare(i - start, initiative.ramp);
    const base = series[i];
    const relative = initiative.change.type === 'relative';
    rows.push({
      month: months[i],
      expected: relative
        ? initiative.change.value * share
        : base + (initiative.change.value - base) * share,
      observed: relative ? ratio(actual, base) - 1 : actual,
      overlap: overlaps.some(
        (o) => o.month === months[i] && o.driver === initiative.driver && o.ids.length > 1
      ),
    });
  }
  return rows;
}

// ---------------------------------------------------------------- the engine

/**
 * Run the model.
 *
 * `structure` and `assumptions` describe the plan. `actuals` maps 'YYYY-MM' to a month of
 * actuals; only months with `closed: true` replace computed values, and stocks carry on from
 * them. Without actuals the result is the budget; with them it is the forecast.
 *
 * Both cohort bases are computed together. `action` counts a conversion in the month it
 * happens and drives paid users and revenue, which are calendar facts. `registration` counts it
 * in the month the user entered the earlier step, for conversions, CAC, ROI and payback.
 */
export function run(structure, assumptions, actuals = {}) {
  const months = monthsBetween(structure.period.start, structure.period.end);
  const n = months.length;
  const steps = structure.funnel.steps.map((s) => s.id);
  const g = assumptions.global ?? {};
  const closed = months.map((m) => actuals[m]?.closed === true);
  const actual = (i) => (closed[i] ? actuals[months[i]] : null);

  const channels = {};
  for (const ch of structure.channels) {
    channels[ch.id] = {
      inputs: {},
      top: Array(n).fill(0),
      steps: { action: {}, registration: {} },
      driverCost: Array(n).fill(0),
      driverCategory: null,
    };
    for (const step of steps) {
      channels[ch.id].steps.action[step] = Array(n).fill(0);
      channels[ch.id].steps.registration[step] = Array(n).fill(0);
    }
  }

  const global = {
    paidStart: Array(n).fill(0),
    newPaid: Array(n).fill(0),
    churnedPaid: Array(n).fill(0),
    paidEnd: Array(n).fill(0),
    mrrStart: Array(n).fill(0),
    newMrr: Array(n).fill(0),
    expansion: Array(n).fill(0),
    contraction: Array(n).fill(0),
    churnedMrr: Array(n).fill(0),
    mrrEnd: Array(n).fill(0),
    revenue: Array(n).fill(0),
  };

  let paidEnd = assumptions.start?.paid ?? 0;
  let mrrEnd = assumptions.start?.mrr ?? 0;

  for (let i = 0; i < n; i++) {
    const act = actual(i);
    global.paidStart[i] = paidEnd;
    global.mrrStart[i] = mrrEnd;

    // Funnel, channel by channel. Driver costs that depend on revenue are settled below.
    let newPaid = 0;
    for (const ch of structure.channels) {
      const c = channels[ch.id];
      const a = assumptions.channels?.[ch.id] ?? {};
      const driver = DRIVERS[ch.driver];
      const actCh = act?.channels?.[ch.id];
      const inputs = {};
      for (const key of driver.inputs) {
        inputs[key] = actCh?.inputs?.[key] ?? at(a.inputs?.[key], i);
        (c.inputs[key] ??= Array(n).fill(0))[i] = inputs[key];
      }
      const top = actCh?.steps?.[steps[0]] ?? driver.top(inputs, { paidStart: paidEnd });
      c.top[i] = top;
      c.steps.action[steps[0]][i] = top;
      c.steps.registration[steps[0]][i] = top;

      for (let s = 1; s < steps.length; s++) {
        const step = steps[s];
        const prev = steps[s - 1];
        const rate = (j) => at(a.rates?.[step], j);
        const lag = a.lags?.[step] ?? [1];
        // Action basis: this month's conversions from every earlier cohort still converting.
        const computed = lag.reduce(
          (total, share, k) =>
            i - k < 0 ? total : total + c.steps.action[prev][i - k] * rate(i - k) * share,
          0
        );
        c.steps.action[step][i] = actCh?.steps?.[step] ?? computed;
        // Registration basis: this cohort's eventual conversions. Unknown for a closed month
        // whose connector gave no cohort figure.
        const prevReg = c.steps.registration[prev][i];
        c.steps.registration[step][i] = act
          ? (actCh?.cohort?.[step] ?? null)
          : prevReg === null
            ? null
            : prevReg * rate(i);
      }
      newPaid += c.steps.action[steps.at(-1)][i];
    }

    // Paid users and MRR, in calendar time.
    const churn = at(g.churn, i);
    const arpu = at(g.arpu_new, i);
    const ga = act?.global ?? {};
    global.newPaid[i] = ga.new_paid ?? newPaid;
    global.churnedPaid[i] = ga.churned_paid ?? paidEnd * churn;
    global.paidEnd[i] = ga.paid_end ?? paidEnd - global.churnedPaid[i] + global.newPaid[i];
    global.newMrr[i] = ga.new_mrr ?? global.newPaid[i] * arpu;
    global.expansion[i] = ga.expansion ?? mrrEnd * at(g.expansion_rate, i);
    global.contraction[i] = ga.contraction ?? mrrEnd * at(g.contraction_rate, i);
    global.churnedMrr[i] = ga.churned_mrr ?? mrrEnd * churn;
    global.mrrEnd[i] =
      ga.mrr_end ??
      mrrEnd +
        global.newMrr[i] +
        global.expansion[i] -
        global.contraction[i] -
        global.churnedMrr[i];
    global.revenue[i] = ga.revenue ?? global.mrrEnd[i];

    // Driver costs, now that each channel's new MRR is known.
    for (const ch of structure.channels) {
      const c = channels[ch.id];
      const inputs = Object.fromEntries(Object.entries(c.inputs).map(([k, v]) => [k, v[i]]));
      const channelNewMrr = c.steps.action[steps.at(-1)][i] * arpu;
      const cost = DRIVERS[ch.driver].cost(inputs, {
        newMrr: channelNewMrr,
        top: c.top[i],
        paidStart: paidEnd,
      });
      c.driverCategory = cost.category;
      c.driverCost[i] = act?.channels?.[ch.id]?.driver_cost ?? cost.amount;
    }

    paidEnd = global.paidEnd[i];
    mrrEnd = global.mrrEnd[i];
  }

  const costs = allocateCosts(structure, assumptions, channels, months, actuals);
  const margin = grossMargin(structure, assumptions, global, costs, months, actuals);
  const units = unitEconomics(structure, assumptions, channels, global, costs, margin, steps);

  return { months, closed, channels, global, costs, margin, units };
}

// ---------------------------------------------------------------- costs

/**
 * Every cost line's monthly amount, split across channels.
 *
 * Returns { byChannel: { id: { category: [..] } }, shared: { category: [..] }, cogs: [..] }.
 * A team line is split by fixed shares, or by each channel's share of media spend that month;
 * a month with no media spend leaves a media-share line in `shared`.
 */
export function allocateCosts(structure, assumptions, channels, months, actuals = {}) {
  const n = months.length;
  const zero = () => Array(n).fill(0);
  const byChannel = {};
  for (const ch of structure.channels) {
    byChannel[ch.id] = {};
    const c = channels[ch.id];
    if (c.driverCategory) byChannel[ch.id][c.driverCategory] = [...c.driverCost];
  }
  const shared = {};
  const cogs = zero();
  const add = (bucket, category, i, amount) => {
    (bucket[category] ??= zero())[i] += amount;
  };

  for (const line of structure.cost_lines ?? []) {
    for (let i = 0; i < n; i++) {
      const act = actuals[months[i]];
      const amount =
        act?.closed && act.costs?.[line.id] !== undefined
          ? act.costs[line.id]
          : at(assumptions.costs?.[line.id], i);
      if (line.category === 'cogs') {
        cogs[i] += amount;
        continue;
      }
      if (line.channel && line.channel !== 'shared') {
        add(byChannel[line.channel], line.category, i, amount);
        continue;
      }
      const shares = sharesFor(line.allocation, structure, byChannel, i);
      if (!shares) {
        add(shared, line.category, i, amount);
        continue;
      }
      for (const [id, share] of Object.entries(shares))
        add(byChannel[id], line.category, i, amount * share);
    }
  }
  return { byChannel, shared, cogs };
}

/** A shared line's split in month i, or null when it can't be split. */
function sharesFor(allocation, structure, byChannel, i) {
  if (!allocation) return null;
  if (allocation.type === 'fixed') return allocation.shares;
  if (allocation.type === 'media_share') {
    const media = Object.fromEntries(
      structure.channels.map((ch) => [ch.id, byChannel[ch.id].media?.[i] ?? 0])
    );
    const total = sum(Object.values(media));
    if (total === 0) return null;
    return Object.fromEntries(Object.entries(media).map(([id, v]) => [id, v / total]));
  }
  return null;
}

/** A channel's fully loaded cost in month i: every category, its driver's included. */
export function channelCost(costs, id, i) {
  return sum(Object.values(costs.byChannel[id]).map((series) => series[i]));
}

// ---------------------------------------------------------------- margin and unit economics

/** Revenue less COGS, where COGS is a % of revenue, a cost per paid user, and COGS lines. */
export function grossMargin(structure, assumptions, global, costs, months, actuals = {}) {
  const g = assumptions.global ?? {};
  const cogs = months.map((m, i) => {
    const act = actuals[m];
    if (act?.closed && act.global?.cogs !== undefined) return act.global.cogs;
    return (
      global.revenue[i] * at(g.cogs_pct, i) +
      global.paidEnd[i] * at(g.cogs_per_paid, i) +
      costs.cogs[i]
    );
  });
  const amount = months.map((_, i) => global.revenue[i] - cogs[i]);
  const pct = months.map((_, i) => ratio(amount[i], global.revenue[i]));
  return { cogs, amount, pct };
}

/**
 * Lifetime value of one paid user: ARPU × gross margin % × expected lifetime in months, where
 * the lifetime is 1 ÷ monthly churn capped at the horizon.
 */
export function ltv(arpu, marginPct, churn, horizon) {
  if (marginPct === null) return null;
  const lifetime = churn > 0 ? Math.min(1 / churn, horizon) : horizon;
  return arpu * marginPct * lifetime;
}

/**
 * CAC, LTV, ROI and payback per channel and blended, in both cohort bases.
 *
 * Per-channel churn and ARPU are used only when structure.attribution.first_touch is true and
 * the channel sets them; otherwise the channel uses the global figures and `blended` is true.
 */
export function unitEconomics(structure, assumptions, channels, global, costs, margin, steps) {
  const n = global.revenue.length;
  const g = assumptions.global ?? {};
  const horizon = structure.ltv_horizon ?? 36;
  const firstTouch = structure.attribution?.first_touch === true;
  const last = steps.at(-1);

  const measure = (cost, newPaid, arpu, churn, i) => {
    const value = ltv(arpu, margin.pct[i], churn, horizon);
    const cac = ratio(cost, newPaid);
    return {
      cost,
      new_paid: newPaid,
      cac,
      ltv: value,
      roi: newPaid === null || value === null ? null : ratio(newPaid * value - cost, cost),
      payback: margin.pct[i] === null ? null : ratio(cac, arpu * margin.pct[i]),
    };
  };

  const byChannel = {};
  for (const ch of structure.channels) {
    const a = assumptions.channels?.[ch.id] ?? {};
    const own = firstTouch && a.churn !== undefined;
    const series = { action: [], registration: [], blended: !own };
    for (let i = 0; i < n; i++) {
      const churn = own ? at(a.churn, i) : at(g.churn, i);
      const arpu = firstTouch && a.arpu_new !== undefined ? at(a.arpu_new, i) : at(g.arpu_new, i);
      const cost = channelCost(costs, ch.id, i);
      for (const basis of ['action', 'registration']) {
        series[basis].push(measure(cost, channels[ch.id].steps[basis][last][i], arpu, churn, i));
      }
    }
    byChannel[ch.id] = series;
  }

  const blended = { action: [], registration: [] };
  for (let i = 0; i < n; i++) {
    const sharedCost = sum(Object.values(costs.shared).map((s) => s[i]));
    const cost = sum(structure.channels.map((ch) => channelCost(costs, ch.id, i))) + sharedCost;
    for (const basis of ['action', 'registration']) {
      const counts = structure.channels.map((ch) => channels[ch.id].steps[basis][last][i]);
      const newPaid = counts.includes(null) ? null : sum(counts);
      blended[basis].push(measure(cost, newPaid, at(g.arpu_new, i), at(g.churn, i), i));
    }
  }
  return { byChannel, blended };
}

// ---------------------------------------------------------------- versions, scenarios, views

/**
 * Lock a version: a deep, frozen copy of the assumptions with the initiatives included at the
 * moment of locking. Later edits to the live list never reach it. `toggles` are a scenario's:
 * locking a scenario keeps the initiatives it includes, with its changed estimates.
 */
export function lockVersion(
  { number, name, note, author, date },
  assumptions,
  initiatives,
  toggles = {}
) {
  const included = initiatives
    .filter((x) => isIncluded(x, { toggles }))
    .map((x) => {
      const change = toggles[x.id]?.change ?? x.change;
      // Frozen in, so it counts in this version whatever its status later says.
      return { ...x, change, status: INCLUDED_STATUSES.includes(x.status) ? x.status : 'planned' };
    });
  return deepFreeze(
    structuredClone({ number, name, note, author, date, assumptions, initiatives: included })
  );
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/**
 * The overrides that turn `base` assumptions into `changed` ones: { path: value } for every
 * number or array that differs, so a scenario stores only what it changes.
 */
export function diffAssumptions(base, changed, prefix = '') {
  const out = {};
  const keys = new Set([...Object.keys(base ?? {}), ...Object.keys(changed ?? {})]);
  for (const key of keys) {
    const path = prefix ? `${prefix}.${key}` : key;
    const a = base?.[key];
    const b = changed?.[key];
    if (b === undefined) continue;
    const leaf = typeof b !== 'object' || Array.isArray(b) || b === null;
    if (leaf) {
      if (JSON.stringify(a) !== JSON.stringify(b)) out[path] = b;
    } else Object.assign(out, diffAssumptions(a, b, path));
  }
  return out;
}

/** A scenario's assumptions: its base version's, with its overrides set by driver path. */
export function scenarioAssumptions(version, scenario = {}) {
  const out = structuredClone(version.assumptions);
  for (const [path, value] of Object.entries(scenario.overrides ?? {})) setPath(out, path, value);
  return out;
}

/**
 * The budget of a version (its frozen initiatives) or the forecast (the live initiatives and
 * the actuals), with or without initiatives.
 *
 * view: 'budget' | 'forecast'
 * options: { scenario, live, actuals, withInitiatives = true, highOnly = false }
 */
export function compute(structure, version, view, options = {}) {
  const months = monthsBetween(structure.period.start, structure.period.end);
  const scenario = options.scenario ?? {};
  const base = scenarioAssumptions(version, scenario);
  const list = view === 'forecast' ? (options.live ?? []) : version.initiatives;
  const applied =
    options.withInitiatives === false
      ? { assumptions: base, applied: [], conflicts: [], overlaps: [] }
      : applyInitiatives(base, list, months, {
          toggles: scenario.initiatives ?? {},
          highOnly: options.highOnly ?? false,
        });
  const result = run(structure, applied.assumptions, view === 'forecast' ? options.actuals : {});
  return { ...result, initiatives: applied };
}

/** a − b and (a − b) ÷ b, month by month, for any two series. */
export function variance(a, b) {
  return a.map((value, i) => {
    if (value === null || b[i] === null) return { abs: null, pct: null };
    return { abs: value - b[i], pct: ratio(value - b[i], Math.abs(b[i])) };
  });
}
