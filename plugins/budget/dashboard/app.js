/*
 * The budget dashboard. The engine's functions (run, compute, applyInitiatives, ...) are
 * inlined above this script by scripts/build.mjs. SAMPLE is the invented model shown when
 * the page has no database to read.
 *
 * Every value from the model is data, never markup: it reaches the page through esc() or
 * textContent.
 */
{
  // ---------------------------------------------------------------- helpers

  const $ = (id) => document.getElementById(id);
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const SERIES = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8'];
  const CATEGORIES = ['media', 'agencies', 'tools', 'content', 'team', 'other'];
  const CATEGORY_LABEL = {
    media: 'Media',
    agencies: 'Agencies',
    tools: 'Tools',
    content: 'Content',
    team: 'Team',
    other: 'Other',
  };
  /** Each cost category keeps its colour on every channel. */
  const CATEGORY_COLOR = {
    media: '--s1',
    agencies: '--s2',
    tools: '--s3',
    content: '--s4',
    team: '--s7',
    other: '--s6',
  };
  const STATUS_LABEL = {
    idea: 'Idea',
    planned: 'Planned',
    in_progress: 'In progress',
    shipped: 'Shipped',
    dropped: 'Dropped',
  };
  const DRIVER_LABEL = {
    media_budget: 'Media budget',
    partner_count: 'Partner count',
    headcount: 'Headcount',
    traffic: 'Traffic',
    existing_base: 'Existing base',
  };
  const INPUT_LABEL = {
    budget: 'Budget',
    cpc: 'Cost per click',
    partners: 'Active partners',
    visits_per_partner: 'Visits per partner',
    commission_rate: 'Commission rate',
    reps: 'Reps',
    meetings_per_rep: 'Meetings per rep',
    meeting_to_lead: 'Meeting to lead',
    cost_per_rep: 'Cost per rep',
    sessions: 'Sessions',
    referral_rate: 'Referral rate',
    reward_per_referral: 'Reward per referral',
  };
  const GLOBAL_LABEL = {
    churn: 'Monthly churn',
    arpu_new: 'ARPU of new users',
    expansion_rate: 'Expansion rate',
    contraction_rate: 'Contraction rate',
    cogs_pct: 'COGS, % of revenue',
    cogs_per_paid: 'COGS per paid user',
  };
  const RATE_LIKE = /rate|churn|pct|meeting_to_lead/;
  const MONEY_LIKE = /budget|cpc|cost|reward|arpu|per_paid/;

  let data = null;
  let money = null;
  let moneyShort = null;
  let price = null;
  const num = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
  const num1 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const fmt = {
    money: (v) => (v === null || v === undefined ? '–' : money.format(v)),
    /** Unit prices such as a cost per click: cents matter. */
    price: (v) =>
      v === null || v === undefined ? '–' : Math.abs(v) < 100 ? price.format(v) : money.format(v),
    /** Headline tiles: compact once a figure reaches a million. */
    tile: (v) =>
      v === null || v === undefined
        ? '–'
        : Math.abs(v) >= 1e6
          ? moneyShort.format(v)
          : money.format(v),
    short: (v) => (v === null || v === undefined ? '–' : moneyShort.format(v)),
    count: (v) => (v === null || v === undefined ? '–' : num.format(v)),
    pct: (v) => (v === null || v === undefined ? '–' : `${num1.format(v * 100)}%`),
    ratio: (v) => (v === null || v === undefined ? '–' : `${num1.format(v)}×`),
    months: (v) => (v === null || v === undefined ? '–' : `${num1.format(v)} mo`),
  };
  /** Calendar quarters of the period, in order: { label, idx }. A quarter the period cuts is kept, with the months it has. */
  function quarters(months) {
    const out = [];
    months.forEach((m, i) => {
      const [y, mm] = m.split('-').map(Number);
      const label = `Q${Math.ceil(mm / 3)} ${String(y).slice(2)}`;
      if (out.at(-1)?.label === label) out.at(-1).idx.push(i);
      else out.push({ label, idx: [i] });
    });
    return out;
  }

  const monthName = (m, long = false) => {
    const [y, mm] = m.split('-').map(Number);
    return new Date(y, mm - 1, 1).toLocaleDateString(undefined, {
      month: 'short',
      year: long ? 'numeric' : '2-digit',
    });
  };
  const sumOf = (xs) => xs.reduce((a, b) => a + b, 0);
  const driverValue = (path, v) =>
    RATE_LIKE.test(path) ? fmt.pct(v) : MONEY_LIKE.test(path) ? fmt.money(v) : fmt.count(v);

  // ---------------------------------------------------------------- state

  const state = {
    tab: 'overview',
    view: 'forecast',
    compare: 'fb',
    version: null,
    versionB: null,
    scenario: '',
    basis: 'action',
    init: 'with',
  };

  function load(source) {
    data = structuredClone(source);
    data.initiatives ??= [];
    data.scenarios ??= {};
    data.actuals ??= {};
    data.versions.sort((a, b) => a.number - b.number);
    data.draft ??= structuredClone(data.versions.at(-1).assumptions);
    data.initiatives.sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
    const currency = data.structure.currency;
    money = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    });
    price = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    moneyShort = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 1,
    });
    const numbers = data.versions.map((v) => v.number);
    if (!numbers.includes(state.version)) state.version = numbers.at(-1);
    if (!numbers.includes(state.versionB)) state.versionB = numbers[0];
    if (state.scenario && !data.scenarios[state.scenario]) state.scenario = '';
  }

  // ---------------------------------------------------------------- the model, computed

  let M = null;

  function versionOf(n) {
    return data.versions.find((v) => v.number === n) ?? data.versions.at(-1);
  }

  function computeAll() {
    const s = data.structure;
    const scenario = state.scenario ? data.scenarios[state.scenario] : undefined;
    const version = versionOf(scenario ? scenario.base : state.version);
    const opts = {
      scenario,
      live: data.initiatives,
      actuals: data.actuals,
      withInitiatives: state.init !== 'baseline',
      highOnly: state.init === 'high',
    };
    const budget = compute(s, version, 'budget', opts);
    const forecast = compute(s, version, 'forecast', opts);
    const forecastWith = compute(s, version, 'forecast', { ...opts, withInitiatives: true });
    const forecastBase = compute(s, version, 'forecast', { ...opts, withInitiatives: false });
    const versionB = compute(s, versionOf(state.versionB), 'budget', {
      ...opts,
      scenario: undefined,
    });
    const months = budget.months;
    const closed = forecast.closed;
    const closedIdx = months.map((_, i) => i).filter((i) => closed[i]);
    M = { s, version, scenario, budget, forecast, forecastWith, forecastBase, versionB, months };
    M.closedIdx = closedIdx;
    M.lastClosed = closedIdx.at(-1) ?? -1;

    // What each view shows: A, and B to compare against.
    const actualOnly = { result: forecast, mask: closed };
    const all = (result) => ({ result, mask: months.map(() => true) });
    const labelV = (v) => `Budget v${v.number}`;
    if (state.view === 'actual') M.pair = { A: actualOnly, a: 'Actual' };
    else if (state.view === 'budget') M.pair = { A: all(budget), a: labelV(version) };
    else if (state.view === 'forecast') M.pair = { A: all(forecast), a: 'Forecast' };
    else if (state.compare === 'ab')
      M.pair = {
        A: actualOnly,
        a: 'Actual',
        B: { result: budget, mask: closed },
        b: labelV(version),
      };
    else if (state.compare === 'fb')
      M.pair = { A: all(forecast), a: 'Forecast', B: all(budget), b: labelV(version) };
    else
      M.pair = {
        A: all(budget),
        a: labelV(version),
        B: all(versionB),
        b: labelV(versionOf(state.versionB)),
      };
    // The months totals cover: closed months when actuals are in play alone.
    M.scope =
      state.view === 'actual' || (state.view === 'compare' && state.compare === 'ab')
        ? closedIdx
        : months.map((_, i) => i);
  }

  // ---------------------------------------------------------------- metrics

  const last = (s) => s.funnel.steps.at(-1).id;

  /** Sum a channel cost category, shared lines included. */
  const categoryCost = (r, cat, i) =>
    sumOf(Object.values(r.costs.byChannel).map((c) => c[cat]?.[i] ?? 0)) +
    (r.costs.shared[cat]?.[i] ?? 0);
  const acquisitionCost = (r, i) => sumOf(CATEGORIES.map((c) => categoryCost(r, c, i)));
  const newPaid = (r, i) => {
    if (state.basis === 'action') return r.global.newPaid[i];
    const xs = M.s.channels.map((c) => r.channels[c.id].steps.registration[last(M.s)][i]);
    return xs.includes(null) ? null : sumOf(xs);
  };
  const units = (r, i) => r.units.blended[state.basis][i];

  /**
   * kind: flow (sums over months), stock (the last month's value), or derived (computed
   * from the totals of other metrics with `total`).
   */
  const METRICS = {
    mrr_start: {
      label: 'MRR at start',
      kind: 'first',
      f: 'money',
      get: (r, i) => r.global.mrrStart[i],
    },
    new_mrr: { label: '+ New', kind: 'flow', f: 'money', get: (r, i) => r.global.newMrr[i] },
    expansion: {
      label: '+ Expansion',
      kind: 'flow',
      f: 'money',
      get: (r, i) => r.global.expansion[i],
    },
    contraction: {
      label: '− Contraction',
      kind: 'flow',
      f: 'money',
      get: (r, i) => r.global.contraction[i],
      lowerBetter: true,
    },
    churned_mrr: {
      label: '− Churn',
      kind: 'flow',
      f: 'money',
      get: (r, i) => r.global.churnedMrr[i],
      lowerBetter: true,
    },
    mrr_end: { label: 'MRR at end', kind: 'stock', f: 'money', get: (r, i) => r.global.mrrEnd[i] },
    revenue: { label: 'Revenue', kind: 'flow', f: 'money', get: (r, i) => r.global.revenue[i] },
    cogs: {
      label: 'Cost of revenue',
      kind: 'flow',
      f: 'money',
      get: (r, i) => r.margin.cogs[i],
      lowerBetter: true,
    },
    margin: { label: 'Gross margin', kind: 'flow', f: 'money', get: (r, i) => r.margin.amount[i] },
    margin_pct: {
      label: 'Gross margin %',
      kind: 'derived',
      f: 'pct',
      get: (r, i) => r.margin.pct[i],
      total: (t) => ratio(t.margin, t.revenue),
    },
    ...Object.fromEntries(
      CATEGORIES.map((c) => [
        `cost_${c}`,
        {
          label: CATEGORY_LABEL[c],
          kind: 'flow',
          f: 'money',
          get: (r, i) => categoryCost(r, c, i),
          lowerBetter: true,
        },
      ])
    ),
    acquisition: {
      label: 'Acquisition cost',
      kind: 'flow',
      f: 'money',
      get: acquisitionCost,
      lowerBetter: true,
    },
    contribution: {
      label: 'Contribution after acquisition',
      kind: 'flow',
      f: 'money',
      get: (r, i) => r.margin.amount[i] - acquisitionCost(r, i),
    },
    new_paid: { label: 'New paid users', kind: 'flow', f: 'count', get: newPaid },
    churned_paid: {
      label: 'Churned paid users',
      kind: 'flow',
      f: 'count',
      get: (r, i) => r.global.churnedPaid[i],
      lowerBetter: true,
    },
    paid_end: {
      label: 'Paid users at end',
      kind: 'stock',
      f: 'count',
      get: (r, i) => r.global.paidEnd[i],
    },
    cost_per_paid: {
      label: 'Cost per paid user',
      kind: 'derived',
      f: 'money',
      get: (r, i) => ratio(acquisitionCost(r, i) + r.margin.cogs[i], r.global.paidEnd[i]),
      total: (t) => ratio(t.acquisition + t.cogs, t.paid_end),
      lowerBetter: true,
    },
    cac: {
      label: 'Blended CAC',
      kind: 'derived',
      f: 'money',
      get: (r, i) => units(r, i).cac,
      total: (t) => ratio(t.acquisition, t.new_paid),
      lowerBetter: true,
    },
    ltv: { label: 'LTV', kind: 'stock', f: 'money', get: (r, i) => units(r, i).ltv },
    ltv_cac: {
      label: 'LTV / CAC',
      kind: 'derived',
      f: 'ratio',
      get: (r, i) => ratio(units(r, i).ltv, units(r, i).cac),
      total: (t) => ratio(t.ltv, ratio(t.acquisition, t.new_paid)),
    },
    payback: {
      label: 'Payback',
      kind: 'derived',
      f: 'months',
      get: (r, i) => units(r, i).payback,
      total: (t) => ratio(ratio(t.acquisition, t.new_paid), t.arpu * t.margin_pct),
      lowerBetter: true,
    },
  };

  /**
   * One channel's rows for the Channels table, added to METRICS under ch.<id>.*: driver inputs,
   * the funnel and its rates, cost by category, then CAC, LTV, ROI and payback.
   */
  function channelMetrics(c) {
    const pre = `ch.${c.id}`;
    const steps = M.s.funnel.steps;
    const paidId = `${pre}.step.${steps.at(-1).id}`;
    const step = (r, sid, i) => r.channels[c.id].steps[state.basis][sid]?.[i] ?? null;
    const u = (r, i) => r.units.byChannel[c.id][state.basis][i] ?? {};
    const out = {};
    const ids = { inputs: [], funnel: [], costs: [], units: [] };
    for (const key of DRIVERS[c.driver].inputs) {
      const id = `${pre}.in.${key}`;
      const f = RATE_LIKE.test(key)
        ? 'pct'
        : key === 'budget'
          ? 'money'
          : MONEY_LIKE.test(key)
            ? 'price'
            : 'count';
      out[id] = {
        label: `${INPUT_LABEL[key] ?? key}${initiativesOn(`channels.${c.id}.inputs.${key}`).length ? ' ◆' : ''}`,
        kind: key === 'budget' || key === 'sessions' ? 'flow' : 'mean',
        f,
        lowerBetter: MONEY_LIKE.test(key),
        get: (r, i) => r.channels[c.id].inputs[key]?.[i] ?? null,
      };
      ids.inputs.push(id);
    }
    steps.forEach((st, j) => {
      const id = `${pre}.step.${st.id}`;
      out[id] = {
        label: st.label,
        kind: 'flow',
        f: 'count',
        strong: j === steps.length - 1,
        get: (r, i) => step(r, st.id, i),
      };
      ids.funnel.push(id);
      if (j) {
        const prev = `${pre}.step.${steps[j - 1].id}`;
        const rid = `${pre}.rate.${st.id}`;
        out[rid] = {
          label: `${steps[j - 1].label} to ${st.label.toLowerCase()}${initiativesOn(`channels.${c.id}.rates.${st.id}`).length ? ' ◆' : ''}`,
          kind: 'derived',
          f: 'pct',
          sub: true,
          get: (r, i) => ratio(step(r, st.id, i), step(r, steps[j - 1].id, i)),
          total: (t) => ratio(t[id], t[prev]),
        };
        ids.funnel.push(rid);
      }
    });
    out[`${pre}.new_mrr`] = {
      label: 'New MRR',
      kind: 'flow',
      f: 'money',
      get: (r, i) => {
        const p = step(r, steps.at(-1).id, i);
        const arpu = ratio(r.global.newMrr[i], newPaid(r, i));
        return p === null || arpu === null ? null : p * arpu;
      },
    };
    ids.funnel.push(`${pre}.new_mrr`);
    for (const cat of CATEGORIES) {
      const id = `${pre}.cost.${cat}`;
      out[id] = {
        label: CATEGORY_LABEL[cat],
        kind: 'flow',
        f: 'money',
        lowerBetter: true,
        get: (r, i) => r.costs.byChannel[c.id][cat]?.[i] ?? 0,
      };
      ids.costs.push(id);
    }
    out[`${pre}.cost`] = {
      label: 'Fully loaded cost',
      kind: 'flow',
      f: 'money',
      strong: true,
      lowerBetter: true,
      get: (r, i) => channelCost(r.costs, c.id, i),
    };
    ids.costs.push(`${pre}.cost`);
    out[`${pre}.cac`] = {
      label: 'CAC',
      kind: 'derived',
      f: 'money',
      lowerBetter: true,
      get: (r, i) => ratio(channelCost(r.costs, c.id, i), step(r, steps.at(-1).id, i)),
      total: (t) => ratio(t[`${pre}.cost`], t[paidId]),
    };
    out[`${pre}.ltv`] = {
      label: 'LTV',
      kind: 'stock',
      f: 'money',
      get: (r, i) => u(r, i).ltv ?? null,
    };
    out[`${pre}.roi`] = {
      label: 'ROI',
      kind: 'derived',
      f: 'pct',
      get: (r, i) => {
        const cost = channelCost(r.costs, c.id, i);
        const p = step(r, steps.at(-1).id, i);
        const ltv = u(r, i).ltv;
        return p === null || ltv == null ? null : ratio(p * ltv - cost, cost);
      },
      total: (t) =>
        t[paidId] === null || t[`${pre}.ltv`] === null
          ? null
          : ratio(t[paidId] * t[`${pre}.ltv`] - t[`${pre}.cost`], t[`${pre}.cost`]),
    };
    out[`${pre}.payback`] = {
      label: 'Payback',
      kind: 'stock',
      f: 'months',
      lowerBetter: true,
      get: (r, i) => u(r, i).payback ?? null,
    };
    ids.units.push(`${pre}.cac`, `${pre}.ltv`, `${pre}.roi`, `${pre}.payback`);
    Object.assign(METRICS, out);
    return ids;
  }

  /** A metric's value in month i of a view side, or null where the side doesn't show it. */
  function cell(side, id, i) {
    if (!side || !side.mask[i]) return null;
    return METRICS[id].get(side.result, i);
  }

  /** A metric's total over some months (the scope by default) for a view side. */
  function total(side, id, months = M.scope) {
    if (!side) return null;
    const idx = months.filter((i) => M.scope.includes(i) && side.mask[i]);
    if (!idx.length) return null;
    const totals = (key) => {
      const m = METRICS[key];
      const values = idx.map((i) => m.get(side.result, i));
      if (m.kind === 'flow') return values.includes(null) ? null : sumOf(values);
      if (m.kind === 'first') return values[0];
      if (m.kind === 'stock') return values.at(-1);
      if (m.kind === 'mean') return values.includes(null) ? null : sumOf(values) / values.length;
      return null;
    };
    const m = METRICS[id];
    if (m.kind !== 'derived') return totals(id);
    const t = new Proxy(
      {},
      {
        get: (_, key) =>
          key === 'arpu'
            ? side.result.global.newMrr.reduce((a, v, i) => a + (idx.includes(i) ? v : 0), 0) /
              (totals('new_paid') || 1)
            : key === 'margin_pct'
              ? ratio(totals('margin'), totals('revenue'))
              : totals(key),
      }
    );
    return m.total(t);
  }

  /** Variance badge: absolute and %, green when it's the good direction. */
  function delta(a, b, id, small = false, against = M.pair.b) {
    if (a === null || b === null || a === undefined || b === undefined) return '';
    const m = METRICS[id] ?? {};
    const diff = a - b;
    const pct = ratio(diff, Math.abs(b));
    if (diff === 0) return `<span class="delta">${small ? '±0%' : `on ${esc(against)}`}</span>`;
    const good = m.lowerBetter ? diff < 0 : diff > 0;
    const sign = diff > 0 ? '+' : '−';
    const absText =
      m.f === 'pct'
        ? `${num1.format(Math.abs(diff) * 100)} pts`
        : (fmt[m.f === 'money' ? 'short' : m.f] ?? fmt.count)(Math.abs(diff));
    const text = small
      ? `${sign}${pct === null ? absText : fmt.pct(Math.abs(pct))}`
      : `${sign}${absText}${pct === null || m.f === 'pct' ? '' : ` (${sign}${fmt.pct(Math.abs(pct))})`} vs ${against}`;
    return `<span class="delta ${good ? 'up' : 'down'}">${esc(text)}</span>`;
  }

  // ---------------------------------------------------------------- charts

  const tip = $('tip');
  function showTip(x, y, html) {
    tip.innerHTML = html;
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.min(x + 14, innerWidth - w - 8)}px`;
    tip.style.top = `${y + 14}px`;
  }
  const hideTip = () => (tip.hidden = true);

  const charts = new Map();
  const chartObserver = new ResizeObserver((entries) => {
    for (const e of entries) charts.get(e.target)?.();
  });
  /** Draw an SVG chart now and again whenever it resizes. */
  function mount(svg, draw) {
    // A chart on a hidden tab has no size yet: it draws once the tab shows and the observer fires.
    charts.set(svg, () => svg.clientWidth > 0 && draw(svg, svg.clientWidth, svg.clientHeight));
    chartObserver.observe(svg);
    charts.get(svg)();
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = 10 ** Math.floor(Math.log10(v));
    return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= v);
  }

  /**
   * Line chart: series [{ name, color, values, dash, area }], one value per month (null skips).
   * A shaded band marks closed months.
   */
  function lineChart(svg, { series, f = 'money' }) {
    mount(svg, (el, W, H) => {
      const pad = { l: 56, r: 12, t: 12, b: 28 };
      const n = M.months.length;
      const all = series.flatMap((s) => s.values).filter((v) => v !== null);
      // A line needs no zero baseline: the range is the data's, padded and rounded.
      const hi = Math.max(...all, 0);
      const lo = Math.min(...all, hi);
      const step = niceMax(((hi - lo) * 1.2) / 4 || hi / 4 || 1);
      const bottom = Math.max(0, Math.floor((lo - (hi - lo) * 0.1) / step) * step);
      const top = bottom + step * Math.max(1, Math.ceil((hi - bottom) / step));
      const x = (i) => pad.l + ((W - pad.l - pad.r) * (i + 0.5)) / n;
      const y = (v) => H - pad.b - ((H - pad.t - pad.b) * (v - bottom)) / (top - bottom);
      const ticks = [];
      for (let t = bottom; t <= top + step / 2; t += step) ticks.push(t);
      const fmtAxis = f === 'money' ? fmt.short : fmt.count;
      const closedW = M.lastClosed >= 0 ? x(M.lastClosed) + (W - pad.l - pad.r) / n / 2 - pad.l : 0;
      let out = '';
      if (closedW > 0)
        out += `<rect x="${pad.l}" y="${pad.t}" width="${closedW}" height="${H - pad.t - pad.b}" fill="var(--plane)"/>`;
      out += ticks
        .map(
          (t) =>
            `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/>` +
            `<text x="${pad.l - 8}" y="${y(t) + 4}" text-anchor="end">${esc(fmtAxis(t))}</text>`
        )
        .join('');
      const every = W < 520 ? 3 : W < 800 ? 2 : 1;
      out += M.months
        .map((m, i) =>
          i % every
            ? ''
            : `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(monthName(m))}</text>`
        )
        .join('');
      for (const s of series) {
        const pts = s.values.map((v, i) => (v === null ? null : [x(i), y(v)]));
        const segs = [];
        let cur = [];
        pts.forEach((p) => (p ? cur.push(p) : (cur.length && segs.push(cur), (cur = []))));
        if (cur.length) segs.push(cur);
        for (const seg of segs) {
          const d = seg
            .map((p, k) => `${k ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`)
            .join('');
          if (s.area)
            out += `<path d="${d}L${seg.at(-1)[0]},${y(bottom)}L${seg[0][0]},${y(bottom)}Z" fill="${s.color}" opacity="0.12"/>`;
          out += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width ?? 2}" stroke-linejoin="round" stroke-linecap="round"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`;
          if (seg.length === 1)
            out += `<circle cx="${seg[0][0]}" cy="${seg[0][1]}" r="4" fill="${s.color}"/>`;
        }
      }
      out += `<line id="${el.id}-x" y1="${pad.t}" y2="${H - pad.b}" stroke="var(--axis)" visibility="hidden"/>`;
      out += `<rect x="${pad.l}" y="${pad.t}" width="${W - pad.l - pad.r}" height="${H - pad.t - pad.b}" fill="transparent" data-hit/>`;
      el.innerHTML = out;
      const hit = el.querySelector('[data-hit]');
      const cross = el.querySelector(`[id="${el.id}-x"]`);
      const move = (e) => {
        const box = el.getBoundingClientRect();
        const i = Math.max(
          0,
          Math.min(n - 1, Math.floor(((e.clientX - box.left - pad.l) / (W - pad.l - pad.r)) * n))
        );
        cross.setAttribute('x1', x(i));
        cross.setAttribute('x2', x(i));
        cross.setAttribute('visibility', 'visible');
        const rows = series
          .filter((s) => s.values[i] !== null)
          .map((s) => `${esc(s.name)}: ${esc((fmt[f] ?? fmt.money)(s.values[i]))}`);
        showTip(
          e.clientX,
          e.clientY,
          `<b>${esc(monthName(M.months[i], true))}${M.forecast.closed[i] ? ', closed' : ''}</b>${rows.join('<br>')}`
        );
      };
      hit.addEventListener('pointermove', move);
      hit.addEventListener('pointerleave', () => {
        cross.setAttribute('visibility', 'hidden');
        hideTip();
      });
    });
  }

  /** Stacked bars per month: stacks [{ name, color, values }]. */
  function stackChart(svg, { stacks, f = 'money' }) {
    mount(svg, (el, W, H) => {
      const pad = { l: 56, r: 12, t: 12, b: 28 };
      const n = M.months.length;
      const totals = M.months.map((_, i) => sumOf(stacks.map((s) => s.values[i] ?? 0)));
      const top = niceMax(Math.max(...totals, 0) * 1.05);
      const band = (W - pad.l - pad.r) / n;
      const bw = Math.max(4, Math.min(36, band * 0.6));
      const y = (v) => H - pad.b - ((H - pad.t - pad.b) * v) / top;
      let out = [0, 0.5, 1]
        .map(
          (k) =>
            `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(k * top)}" y2="${y(k * top)}" stroke="var(--line)"/>` +
            `<text x="${pad.l - 8}" y="${y(k * top) + 4}" text-anchor="end">${esc(fmt.short(k * top))}</text>`
        )
        .join('');
      const every = W < 520 ? 3 : W < 800 ? 2 : 1;
      M.months.forEach((m, i) => {
        const cx = pad.l + band * (i + 0.5);
        let base = 0;
        stacks.forEach((s, k) => {
          const v = s.values[i];
          if (!v) return;
          const y0 = y(base);
          const y1 = y(base + v);
          const top = k === stacks.length - 1 || !stacks.slice(k + 1).some((t) => t.values[i]);
          out += `<rect x="${cx - bw / 2}" y="${y1 + (base ? 1 : 0)}" width="${bw}" height="${Math.max(0, y0 - y1 - (base ? 1 : 0))}" rx="${top ? 3 : 0}" fill="${s.color}" ${M.forecast.closed[i] || state.view === 'budget' ? '' : 'opacity="0.75"'} data-i="${i}"/>`;
          base += v;
        });
        if (!(i % every))
          out += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${esc(monthName(m))}</text>`;
      });
      out += M.months
        .map(
          (_, i) =>
            `<rect x="${pad.l + band * i}" y="${pad.t}" width="${band}" height="${H - pad.t - pad.b}" fill="transparent" data-col="${i}"/>`
        )
        .join('');
      el.innerHTML = out;
      el.querySelectorAll('[data-col]').forEach((r) => {
        r.addEventListener('pointermove', (e) => {
          const i = Number(r.dataset.col);
          const rows = stacks
            .filter((s) => s.values[i])
            .map((s) => `${esc(s.name)}: ${esc(fmt[f](s.values[i]))}`);
          showTip(
            e.clientX,
            e.clientY,
            `<b>${esc(monthName(M.months[i], true))}: ${esc(fmt[f](totals[i]))}</b>${rows.join('<br>')}`
          );
        });
        r.addEventListener('pointerleave', hideTip);
      });
    });
  }

  const legend = (items) =>
    `<div class="legend">${items
      .map(
        (s) =>
          `<span><i class="${s.dash ? 'dash' : ''}" style="background:${s.color};color:${s.color}"></i>${esc(s.name)}</span>`
      )
      .join('')}</div>`;

  const channelColor = (k) => `var(${SERIES[k % SERIES.length]})`;

  // ---------------------------------------------------------------- overview

  function renderOverview() {
    const el = $('overview');
    const end = M.months.length - 1;
    const fc = M.forecast.global.mrrEnd[end];
    const bd = M.budget.global.mrrEnd[end];
    const diff = ratio(fc - bd, bd);
    const lift = M.forecastWith.global.mrrEnd[end] - M.forecastBase.global.mrrEnd[end];
    const direction = diff === null ? '' : diff >= 0 ? 'above' : 'below';
    const included = data.initiatives.filter((x) => isIncluded(x)).length;
    const headline =
      diff === null
        ? `Forecast MRR of ${fmt.short(fc)} by ${monthName(M.months[end], true)}`
        : `Forecast MRR of ${fmt.short(fc)} by ${monthName(M.months[end], true)}, ${fmt.pct(Math.abs(diff))} ${direction} budget v${M.version.number}`;
    const sub = `${M.closedIdx.length} of ${M.months.length} months closed. ${
      included
        ? `${included} planned initiative${included === 1 ? '' : 's'} ${lift >= 0 ? 'add' : 'remove'} ${fmt.short(Math.abs(lift))} of MRR by the end.`
        : 'No initiatives planned.'
    }`;

    const kpis = ['revenue', 'mrr_end', 'paid_end', 'margin_pct', 'cac', 'ltv_cac', 'payback']
      .map((id) => {
        const a = total(M.pair.A, id);
        const b = total(M.pair.B, id);
        const f = METRICS[id].f === 'money' ? fmt.tile : (fmt[METRICS[id].f] ?? fmt.money);
        return `<div class="kpi"><span>${esc(METRICS[id].label)}</span><b>${esc(f(a))}</b>${delta(a, b, id)}</div>`;
      })
      .join('');
    const scopeNote =
      M.scope.length === M.months.length
        ? `Totals over the full period, ${monthName(M.months[0], true)} to ${monthName(M.months[end], true)}.`
        : M.scope.length
          ? `Totals over the ${M.scope.length} closed months.`
          : 'No closed month yet: actuals appear here once a month is closed.';

    const lines = [
      {
        name: `Budget v${M.version.number}`,
        color: 'var(--budget)',
        dash: '6 4',
        values: M.budget.global.mrrEnd,
      },
      {
        name: 'Forecast',
        color: 'var(--accent)',
        area: true,
        width: 3,
        values: M.forecastWith.global.mrrEnd,
      },
      {
        name: 'Forecast without initiatives',
        color: 'var(--accent)',
        dash: '2 4',
        values: M.forecastBase.global.mrrEnd,
      },
      {
        name: 'Actual',
        color: 'var(--ink)',
        width: 3,
        values: M.forecast.global.mrrEnd.map((v, i) => (M.forecast.closed[i] ? v : null)),
      },
    ];

    const side = M.pair.A;
    const stacks = M.s.channels.map((c, k) => ({
      name: c.name,
      color: channelColor(k),
      values: M.months.map((_, i) =>
        side.mask[i] ? channelCost(side.result.costs, c.id, i) : null
      ),
    }));

    const latest = M.lastClosed;
    const varRows =
      latest < 0
        ? ''
        : ['revenue', 'new_paid', 'acquisition', 'cac', 'margin_pct', 'paid_end']
            .map((id) => {
              const a = METRICS[id].get(M.forecast, latest);
              const b = METRICS[id].get(M.budget, latest);
              const f = fmt[METRICS[id].f] ?? fmt.money;
              const d = delta(a, b, id, true, 'budget');
              return `<tr><td>${esc(METRICS[id].label)}</td><td>${esc(f(a))}</td><td>${esc(f(b))}</td><td>${d}</td></tr>`;
            })
            .join('');

    el.innerHTML = `
      <div class="lede"><h2>${esc(headline)}</h2><p class="muted">${esc(sub)}</p></div>
      <div class="kpis">${kpis}</div>
      <p class="note">${esc(M.pair.a)}${M.pair.B ? ` against ${esc(M.pair.b)}` : ''}. ${esc(scopeNote)}</p>
      <figure style="margin-top:20px">
        <figcaption>MRR, month by month</figcaption>
        ${legend(lines)}
        <svg id="ch-mrr" class="chart big" role="img" aria-label="MRR by month: budget, forecast with and without initiatives, and actuals"></svg>
        <p class="note">Shaded months are closed: they show actuals.</p>
      </figure>
      <div class="grid2">
        <figure>
          <figcaption>Spend by channel, ${esc(M.pair.a.toLowerCase())}</figcaption>
          ${legend(stacks)}
          <svg id="ch-spend" class="chart" role="img" aria-label="Fully loaded spend by channel per month"></svg>
        </figure>
        <figure>
          <figcaption>${latest < 0 ? 'Latest closed month' : `${esc(monthName(M.months[latest], true))}, actual against budget v${M.version.number}`}</figcaption>
          ${
            latest < 0
              ? '<p class="empty">No month is closed yet. Close a month in Settings once its actuals are final.</p>'
              : `<div class="scroll"><table class="plain"><thead><tr><th>Figure</th><th>Actual</th><th>Budget</th><th>Variance</th></tr></thead><tbody>${varRows}</tbody></table></div>`
          }
        </figure>
      </div>`;
    el.insertAdjacentHTML('beforeend', channelCards());
    lineChart($('ch-mrr'), { series: lines });
    stackChart($('ch-spend'), { stacks });
  }

  // ---------------------------------------------------------------- business plan

  const PLAN = [
    [
      'Revenue',
      ['mrr_start', 'new_mrr', 'expansion', 'contraction', 'churned_mrr', 'mrr_end', 'revenue'],
    ],
    ['Gross margin', ['cogs', 'margin', 'margin_pct']],
    ['Costs', [...CATEGORIES.map((c) => `cost_${c}`), 'acquisition', 'contribution']],
    ['Users', ['new_paid', 'churned_paid', 'paid_end', 'cost_per_paid']],
    ['Unit economics', ['cac', 'ltv', 'ltv_cac', 'payback']],
  ];
  const TOTAL_ROWS = new Set([
    'mrr_end',
    'revenue',
    'margin',
    'acquisition',
    'contribution',
    'paid_end',
  ]);

  /**
   * A table of metrics by period: every month, then one column per quarter, then the total.
   * In a comparison each period splits into the two sides and the variance. sections is a list
   * of [title, metric ids].
   */
  function periodTable(sections) {
    const { A, B } = M.pair;
    const qs = quarters(M.months);
    const periods = [
      ...M.months.map((m, i) => ({
        label: `${monthName(m)}${M.forecast.closed[i] ? ' ●' : ''}`,
        cls: M.forecast.closed[i] ? 'closed' : 'open',
        get: (side, id) => cell(side, id, i),
      })),
      ...qs.map((q, k) => ({
        label: q.label,
        cls: `shade${k === 0 ? ' edge' : ''}`,
        get: (side, id) => total(side, id, q.idx),
      })),
      { label: 'Total', cls: 'shade edge sum', get: (side, id) => total(side, id) },
    ];
    const span = B ? 3 : 1;
    const shadeOf = (p) => (p.cls.includes('shade') ? 'shade' : '');
    const head = B
      ? `<tr><th rowspan="2">${esc(M.s.currency)}</th>${periods.map((p) => `<th colspan="3" class="group ${p.cls}">${esc(p.label)}</th>`).join('')}</tr>
         <tr>${periods.map((p) => `<th class="sub ${p.cls}">${esc(M.pair.a)}</th><th class="sub ${shadeOf(p)}">${esc(M.pair.b)}</th><th class="sub ${shadeOf(p)}">Δ</th>`).join('')}</tr>`
      : `<tr><th>${esc(M.s.currency)}</th>${periods.map((p) => `<th class="${p.cls}">${esc(p.label)}</th>`).join('')}</tr>`;
    const body = sections
      .map(([title, ids, cls = 'section']) => {
        const rows = ids
          .map((id) => {
            const m = METRICS[id];
            const f = fmt[m.f] ?? fmt.money;
            const cells = periods
              .map((p) => {
                const a = p.get(A, id);
                const strong = p.cls.includes('sum') ? (t) => `<b>${t}</b>` : (t) => t;
                if (!B) return `<td class="${p.cls}">${strong(esc(f(a)))}</td>`;
                const b = p.get(B, id);
                return `<td class="${p.cls}">${strong(esc(f(a)))}</td><td class="side-b ${shadeOf(p)}">${esc(f(b))}</td><td class="${shadeOf(p)}">${delta(a, b, id, true)}</td>`;
              })
              .join('');
            return `<tr class="${TOTAL_ROWS.has(id) || m.strong ? 'total' : ''}${m.sub ? ' subrow' : ''}"><td>${esc(m.label)}</td>${cells}</tr>`;
          })
          .join('');
        return `${title ? `<tr class="${cls}"><td colspan="${periods.length * span + 1}"><span class="pin">${title}</span></td></tr>` : ''}${rows}`;
      })
      .join('');
    const partial = qs.filter((q) => q.idx.length < 3).map((q) => q.label);
    const note = `${esc(M.pair.a)}${B ? ` against ${esc(M.pair.b)}, with the variance beside each pair` : ''}. ● marks a closed month. Quarters and the total add up flows, average rates and take stocks at their last month${partial.length ? `; ${esc(partial.join(' and '))} ${partial.length > 1 ? 'are' : 'is'} cut by the period` : ''}. ${esc(M.scope.length === M.months.length ? 'The total covers the full period.' : `Quarters and the total cover the ${M.scope.length} closed months only.`)}`;
    return {
      note,
      html: `<div class="scroll"><table class="${B ? 'split' : ''}"><thead>${head}</thead><tbody>${body}</tbody></table></div>`,
    };
  }

  function renderPlan() {
    const t = periodTable(PLAN.map(([title, ids]) => [esc(title), ids]));
    $('plan').innerHTML = `
      <div class="lede"><h2>Business plan</h2><p class="muted">${t.note}</p></div>
      ${t.html}
      <p class="note" style="margin-top:12px">${esc(blendedNote())}</p>`;
  }

  const blendedNote = () =>
    M.s.attribution?.first_touch
      ? 'LTV, ROI and payback per channel use each channel’s own churn and ARPU where set.'
      : 'Customer records carry no first-touch channel, so LTV, ROI and payback use blended churn and ARPU for every channel.';

  // ---------------------------------------------------------------- channels

  function initiativesOn(path) {
    return data.initiatives.filter((x) => x.driver === path);
  }
  const chipFor = (x) =>
    `<a class="chip" href="#initiatives" data-goto="${esc(x.id)}">${esc(x.name)}${isIncluded(x) ? '' : ' (not included)'}</a>`;

  /** One card per channel: headline figures, the funnel from driver to paid, cost by category. */
  function channelCards() {
    const { A, B } = M.pair;
    const steps = M.s.funnel.steps;
    const overlapPaths = new Set(M.forecast.initiatives.overlaps.map((o) => o.driver));
    const cards = M.s.channels
      .map((c, k) => {
        const idx = M.scope.filter((i) => A.mask[i]);
        const sumSide = (side, fn) => {
          if (!side) return null;
          const ix = M.scope.filter((i) => side.mask[i]);
          if (!ix.length) return null;
          const xs = ix.map((i) => fn(side.result, i));
          return xs.includes(null) ? null : sumOf(xs);
        };
        const stepTotal = (side, s) =>
          sumSide(side, (r, i) => r.channels[c.id].steps[state.basis][s][i]);
        const cost = (side) => sumSide(side, (r, i) => channelCost(r.costs, c.id, i));
        const paidA = stepTotal(A, last(M.s));
        const paidB = stepTotal(B, last(M.s));
        const costA = cost(A);
        const costB = cost(B);
        const lastI = idx.at(-1);
        const u = lastI === undefined ? null : A.result.units.byChannel[c.id][state.basis][lastI];
        const ltvA = u?.ltv ?? null;
        const cacA = ratio(costA, paidA);
        const cacB = ratio(costB, paidB);
        const roiA = paidA === null || ltvA === null ? null : ratio(paidA * ltvA - costA, costA);
        const blended = A.result.units.byChannel[c.id].blended;

        // Waterfall: driver inputs, then each funnel step.
        const inputs = DRIVERS[c.driver].inputs
          .map((key) => {
            const path = `channels.${c.id}.inputs.${key}`;
            const series = A.result.channels[c.id].inputs[key] ?? [];
            const xs = idx.map((i) => series[i]);
            const v =
              key === 'budget' || key === 'sessions'
                ? sumOf(xs)
                : xs.length
                  ? sumOf(xs) / xs.length
                  : null;
            const chips = initiativesOn(path).map(chipFor).join('');
            const warn = overlapPaths.has(path)
              ? '<span class="chip warn">Initiatives overlap</span>'
              : '';
            return `<div class="row"><span>${esc(INPUT_LABEL[key] ?? key)}</span><span><b>${esc(driverValue(key, v))}</b>${key === 'budget' || key === 'sessions' ? '' : ' <span class="muted">average</span>'} ${chips}${warn}</span></div>`;
          })
          .join('');
        const topA = stepTotal(A, steps[0].id) || 1;
        const flow = steps
          .map((s, j) => {
            const a = stepTotal(A, s.id);
            const b = stepTotal(B, s.id);
            const prev = j ? stepTotal(A, steps[j - 1].id) : null;
            const rate = j ? ratio(a, prev) : null;
            const path = `channels.${c.id}.rates.${s.id}`;
            const chips = j ? initiativesOn(path).map(chipFor).join('') : '';
            const warn = overlapPaths.has(path)
              ? '<span class="chip warn">Initiatives overlap</span>'
              : '';
            const w = a === null ? 0 : Math.max(0.5, (100 * a) / topA);
            const wb = b === null ? 0 : Math.max(0.5, (100 * b) / topA);
            return `<div class="row"><span>${esc(s.label)}${rate === null ? '' : `<br><span class="muted">${esc(fmt.pct(rate))} of ${esc(steps[j - 1].label.toLowerCase())}</span>`}</span>
              <span><span class="bar">${B ? `<span class="fill ghost" style="width:${wb}%"></span>` : ''}<span class="fill" style="width:${w}%;background:${channelColor(k)};opacity:.35"></span><span class="val">${esc(fmt.count(a))}${B ? ` ${delta(a, b, 'new_paid', true)}` : ''}</span></span>${chips}${warn}</span></div>`;
          })
          .join('');
        const cats = CATEGORIES.map((cat) => ({
          cat,
          v: sumOf(idx.map((i) => A.result.costs.byChannel[c.id][cat]?.[i] ?? 0)),
        })).filter((x) => x.v > 0);
        const catTotal = sumOf(cats.map((x) => x.v)) || 1;
        const catColor = (cat) => `var(${CATEGORY_COLOR[cat]})`;
        const catBar = cats
          .map(
            (x) =>
              `<span title="${esc(CATEGORY_LABEL[x.cat])}: ${esc(fmt.money(x.v))}" style="width:${(100 * x.v) / catTotal}%;background:${catColor(x.cat)}"></span>`
          )
          .join('');
        const catLegend = cats
          .map(
            (x) =>
              `<span><i style="background:${catColor(x.cat)}"></i>${esc(CATEGORY_LABEL[x.cat])} ${esc(fmt.short(x.v))}</span>`
          )
          .join('');
        return `<article class="card" id="ch-${esc(c.id)}">
          <header><h3><span class="swatch" style="background:${channelColor(k)}"></span>${esc(c.name)}</h3><span class="muted">${esc(DRIVER_LABEL[c.driver])} driver</span></header>
          <div class="kpis" style="margin:0">
            <div class="kpi"><span>Fully loaded cost</span><b>${esc(fmt.money(costA))}</b>${delta(costA, costB, 'acquisition')}</div>
            <div class="kpi"><span>New paid users</span><b>${esc(fmt.count(paidA))}</b>${delta(paidA, paidB, 'new_paid')}</div>
            <div class="kpi"><span>CAC</span><b>${esc(fmt.money(cacA))}</b>${delta(cacA, cacB, 'cac')}</div>
            <div class="kpi"><span>ROI${blended ? ', blended' : ''}</span><b>${esc(fmt.pct(roiA))}</b></div>
            <div class="kpi"><span>Payback${blended ? ', blended' : ''}</span><b>${esc(fmt.months(u?.payback ?? null))}</b></div>
          </div>
          <div class="grid2" style="margin:0">
            <div class="flow"><h3 style="font-size:16px">From driver to paid</h3>${inputs}${flow}</div>
            <div class="flow"><h3 style="font-size:16px">Cost by category</h3><div class="stack-bar">${catBar || '<span class="muted">No cost</span>'}</div><div class="legend">${catLegend}</div></div>
          </div>
        </article>`;
      })
      .join('');
    return `
      <div class="lede" style="margin-top:48px"><h2>Channels</h2>
      <p class="muted">${esc(M.pair.a)}${M.pair.B ? `; the dashed outline is ${esc(M.pair.b)}` : ''}. ${esc(M.scope.length === M.months.length ? 'Totals over the full period.' : `Totals over the ${M.scope.length} closed months.`)} Month by month detail is in the Channels tab.</p></div>
      <div class="cards">${cards}</div>`;
  }

  function renderChannels() {
    const { A, B } = M.pair;
    const sides = [A, B].filter(Boolean);
    const used = (id) =>
      sides.some((side) =>
        M.months.some((_, i) => side.mask[i] && (METRICS[id].get(side.result, i) ?? 0) !== 0)
      );
    const sections = [];
    for (const c of M.s.channels) {
      const ids = channelMetrics(c);
      sections.push([
        `${esc(c.name)} <span class="muted">${esc(DRIVER_LABEL[c.driver])} driver</span>`,
        [],
        'section channel',
      ]);
      sections.push(['Driver', ids.inputs, 'subsection']);
      sections.push(['Funnel', ids.funnel, 'subsection']);
      sections.push([
        'Cost',
        ids.costs.filter((id) => id.endsWith('.cost') || used(id)),
        'subsection',
      ]);
      sections.push(['Return', ids.units, 'subsection']);
    }
    const t = periodTable(sections);
    $('channels').innerHTML = `
      <div class="lede"><h2>Channels</h2>
      <p class="muted">Each channel from its driver to paid users, what it cost and what it returns, by ${esc(state.basis === 'registration' ? 'registration month' : 'action month')}. ${t.note} ◆ marks a driver an initiative moves.</p></div>
      ${t.html}
      <p class="note" style="margin-top:12px">${esc(blendedNote())}</p>`;
  }

  // ---------------------------------------------------------------- initiatives

  const driverOptions = () => {
    const out = [];
    for (const key of Object.keys(GLOBAL_LABEL))
      out.push([`global.${key}`, `All: ${GLOBAL_LABEL[key]}`]);
    for (const c of M.s.channels) {
      for (const key of DRIVERS[c.driver].inputs)
        out.push([`channels.${c.id}.inputs.${key}`, `${c.name}: ${INPUT_LABEL[key] ?? key}`]);
      for (const s of M.s.funnel.steps.slice(1))
        out.push([`channels.${c.id}.rates.${s.id}`, `${c.name}: to ${s.label.toLowerCase()}`]);
    }
    return out;
  };
  const driverName = (path) => driverOptions().find(([p]) => p === path)?.[1] ?? path;

  /** The driver's actual value in a closed month, read from the forecast's closed months. */
  function actualDriver(path) {
    const r = M.forecast;
    const steps = M.s.funnel.steps.map((s) => s.id);
    return (month) => {
      const i = M.months.indexOf(month);
      if (i < 0 || !r.closed[i]) return null;
      const p = path.split('.');
      if (p[0] === 'channels' && p[2] === 'inputs')
        return r.channels[p[1]].inputs[p[3]]?.[i] ?? null;
      if (p[0] === 'channels' && p[2] === 'rates') {
        const s = steps.indexOf(p[3]);
        const a = r.channels[p[1]].steps.action;
        return ratio(a[steps[s]][i], a[steps[s - 1]][i]);
      }
      const g = r.global;
      return (
        {
          'global.churn': ratio(g.churnedPaid[i], g.paidStart[i]),
          'global.arpu_new': ratio(g.newMrr[i], g.newPaid[i]),
          'global.expansion_rate': ratio(g.expansion[i], g.mrrStart[i]),
          'global.contraction_rate': ratio(g.contraction[i], g.mrrStart[i]),
          'global.cogs_pct': ratio(r.margin.cogs[i], g.revenue[i]),
        }[path] ?? null
      );
    };
  }

  /** MRR each initiative adds by the end of the period: the forecast with it, less without it. */
  function impactOf(x) {
    const s = M.s;
    const version = versionOf(M.scenario ? M.scenario.base : state.version);
    const opts = { scenario: M.scenario, live: data.initiatives, actuals: data.actuals };
    const end = M.months.length - 1;
    const without = { ...(M.scenario?.initiatives ?? {}), [x.id]: { include: false } };
    const withIt = { ...(M.scenario?.initiatives ?? {}), [x.id]: { include: true } };
    const run = (toggles) =>
      compute(s, version, 'forecast', {
        ...opts,
        scenario: { ...(M.scenario ?? {}), initiatives: toggles },
      }).global.mrrEnd[end];
    return run(withIt) - run(without);
  }

  function renderInitiatives() {
    const el = $('initiatives');
    const list = data.initiatives;
    const options = driverOptions();
    const conflicts = M.forecast.initiatives.conflicts;
    const overlaps = M.forecast.initiatives.overlaps;
    const rows = list
      .map((x, k) => {
        const conflict = conflicts.find((c) => c.id === x.id);
        const current = (field) => (field === 'change.type' ? x.change.type : x[field]);
        const sel = (field, values, labels) =>
          `<select data-k="${k}" data-f="${field}" aria-label="${field}">${values
            .map(
              (v, j) =>
                `<option value="${esc(v)}"${current(field) === v ? ' selected' : ''}>${esc(labels[j])}</option>`
            )
            .join('')}</select>`;
        const relative = x.change.type === 'relative';
        const impact = impactOf(x);
        return `<tr>
          <td><input class="wide" data-k="${k}" data-f="name" value="${esc(x.name)}" aria-label="Name">${conflict ? `<span class="chip warn">Conflicts with ${esc(list.find((y) => y.id === conflict.with)?.name ?? conflict.with)}: left out</span>` : ''}</td>
          <td><select data-k="${k}" data-f="driver" aria-label="Driver">${options.map(([p, l]) => `<option value="${esc(p)}"${p === x.driver ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></td>
          <td><span class="change">${sel('change.type', ['relative', 'absolute'], ['By', 'To'])}
            <input type="number" step="any" data-k="${k}" data-f="change.value" value="${esc(relative || RATE_LIKE.test(x.driver) ? +(x.change.value * 100).toFixed(4) : x.change.value)}" aria-label="Change">
            <span class="muted">${relative || RATE_LIKE.test(x.driver) ? '%' : ''}</span></span></td>
          <td><input type="month" data-k="${k}" data-f="start" value="${esc(x.start)}" aria-label="Start"></td>
          <td><input type="number" min="0" step="1" data-k="${k}" data-f="ramp" value="${esc(x.ramp)}" aria-label="Ramp months"></td>
          <td>${sel('confidence', ['low', 'medium', 'high'], ['Low', 'Medium', 'High'])}</td>
          <td>${sel('status', Object.keys(STATUS_LABEL), Object.values(STATUS_LABEL))}</td>
          <td><input data-k="${k}" data-f="owner" value="${esc(x.owner ?? '')}" aria-label="Owner"></td>
          <td>${x.link && /^https:\/\//.test(x.link) ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">Task</a>` : '<span class="muted">–</span>'}</td>
          ${
            M.scenario
              ? `<td><select data-toggle="${esc(x.id)}" aria-label="In this scenario">${[
                  ['default', 'By status'],
                  ['include', 'Include'],
                  ['exclude', 'Leave out'],
                ]
                  .map(([v, l]) => {
                    const t = M.scenario.initiatives?.[x.id]?.include;
                    const cur = t === undefined ? 'default' : t ? 'include' : 'exclude';
                    return `<option value="${v}"${cur === v ? ' selected' : ''}>${l}</option>`;
                  })
                  .join('')}</select></td>`
              : ''
          }
          <td>${isIncluded(x, { toggles: M.scenario?.initiatives }) ? esc(fmt.short(impact)) : '<span class="muted">not included</span>'}</td>
          <td><button type="button" data-drop-init="${esc(x.id)}" aria-label="Delete ${esc(x.name)}">Delete</button></td>
        </tr>`;
      })
      .join('');

    // Timeline grouped by channel.
    const n = M.months.length;
    const pos = (m) => monthOffset(M.months[0], m);
    const groups = [
      ['All channels', 'global.'],
      ...M.s.channels.map((c) => [c.name, `channels.${c.id}.`]),
    ];
    const timeline = groups
      .map(([name, prefix]) => {
        const items = list.filter((x) => x.driver.startsWith(prefix));
        if (!items.length) return '';
        return `<div class="group">${esc(name)}</div>${items
          .map((x) => {
            const s = Math.max(0, pos(x.start));
            const full = Math.min(n, Math.max(0, pos(x.start) + x.ramp + 1));
            if (s >= n)
              return `<div class="row"><span>${esc(x.name)}</span><span class="muted">starts after the period</span></div>`;
            const left = (100 * s) / n;
            const ramp = (100 * Math.max(0, full - s)) / n;
            const cls = isIncluded(x) ? x.confidence : 'off';
            return `<div class="row"><span>${esc(x.name)} <span class="muted">${esc(STATUS_LABEL[x.status])}</span></span><span class="track" title="${esc(x.name)}: from ${esc(monthName(x.start, true))}, full effect after ${esc(x.ramp)} month${x.ramp === 1 ? '' : 's'}">
              <span class="span ${cls}" style="left:${left}%;width:${100 - left}%;${cls === 'off' ? '' : `background:linear-gradient(90deg,transparent,var(--accent) ${ramp ? (100 * ramp) / (100 - left) : 0}%)`}"></span></span></div>`;
          })
          .join('')}`;
      })
      .join('');

    // Expected vs observed.
    const baseline = scenarioAssumptions(
      versionOf(M.scenario ? M.scenario.base : state.version),
      M.scenario ?? {}
    );
    const evo = list
      .filter(
        (x) => monthOffset(x.start, M.months[Math.max(0, M.lastClosed)]) >= 0 && M.lastClosed >= 0
      )
      .map((x) => {
        const rows = expectedVsObserved(x, baseline, actualDriver(x.driver), M.months, overlaps);
        if (!rows.length) return '';
        const relative = x.change.type === 'relative';
        const show = (v) => (relative ? fmt.pct(v) : driverValue(x.driver, v));
        return rows
          .map(
            (r, j) =>
              `<tr><td>${j ? '' : esc(x.name)}</td><td>${esc(monthName(r.month, true))}</td><td>${esc(show(r.expected))}</td><td>${esc(show(r.observed))}</td><td>${r.overlap ? '<span class="chip warn">Another initiative moves this driver</span>' : ''}</td></tr>`
          )
          .join('');
      })
      .join('');

    const overlapList = [...new Set(overlaps.map((o) => o.driver))]
      .map((d) => {
        const ids = [...new Set(overlaps.filter((o) => o.driver === d).flatMap((o) => o.ids))];
        return `<li>${esc(driverName(d))}: ${esc(ids.map((id) => list.find((x) => x.id === id)?.name ?? id).join(', '))}</li>`;
      })
      .join('');

    el.innerHTML = `
      <div class="lede"><h2>Initiatives</h2>
      <p class="muted">Planned work and the driver it should move. The model works out the effect on users, revenue and margin. Planned, in progress and shipped initiatives count in the forecast; ideas and dropped ones don’t, unless a scenario includes them.</p></div>
      <div class="scroll"><table class="edit plain"><thead><tr><th>Initiative</th><th>Driver</th><th>Change</th><th>Start</th><th>Ramp, months</th><th>Confidence</th><th>Status</th><th>Owner</th><th>Task</th>${M.scenario ? '<th>In this scenario</th>' : ''}<th>MRR by ${esc(monthName(M.months.at(-1)))}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="row-actions" style="margin:12px 0 32px"><button type="button" id="add-init">Add an initiative</button>
      <span class="note">To add one in plain words and create its task, ask Claude: “add an initiative to cut paid search CPC 10% from March”.</span></div>
      ${overlapList ? `<div class="panel"><h3>Overlapping estimates</h3><p class="muted">These drivers have more than one initiative in the same months. Their changes multiply: check they don’t count the same work twice.</p><ul>${overlapList}</ul></div>` : ''}
      <div class="panel"><h3>Timeline</h3>
        <div class="timeline">
          <div class="row"><span></span><div class="months" style="--n:${n}">${M.months.map((m, i) => `<span>${i % 2 ? '' : esc(monthName(m))}</span>`).join('')}</div></div>
          ${timeline || '<p class="empty">No initiatives yet.</p>'}
        </div>
        <p class="note">The bar fades in over the ramp and is solid from full effect. Paler bars are lower confidence; a dashed outline isn’t included.</p>
      </div>
      <div class="panel"><h3>Expected against observed</h3>
        <p class="muted">Observed compares the driver’s actual value with the budget’s baseline. It shows what happened, not what caused it.</p>
        ${evo ? `<div class="scroll"><table class="plain"><thead><tr><th>Initiative</th><th>Month</th><th>Expected</th><th>Observed</th><th></th></tr></thead><tbody>${evo}</tbody></table></div>` : '<p class="empty">Nothing to compare yet: no initiative has started in a closed month.</p>'}
      </div>`;
  }

  function editInitiative(k, field, raw) {
    const x = data.initiatives[k];
    if (!x) return;
    if (field === 'change.type') {
      x.change = {
        type: raw,
        value: raw === 'relative' ? 0 : (expand(getAssumption(x.driver), M.months.length)[0] ?? 0),
      };
    } else if (field === 'change.value') {
      const v = Number(raw);
      if (!Number.isFinite(v)) return;
      x.change.value = x.change.type === 'relative' || RATE_LIKE.test(x.driver) ? v / 100 : v;
      if (x.change.type === 'relative' && x.change.value <= -1) x.change.value = -0.99;
    } else if (field === 'ramp') x.ramp = Math.max(0, Math.round(Number(raw) || 0));
    else if (field === 'start') {
      if (/^\d{4}-\d{2}$/.test(raw)) x.start = raw;
    } else if (field === 'owner') {
      if (raw) x.owner = raw;
      else delete x.owner;
    } else x[field] = raw;
    save('initiative', x);
    refresh();
  }

  function getAssumption(path) {
    return path
      .split('.')
      .reduce((o, k) => (o == null ? undefined : o[k]), versionOf(state.version).assumptions);
  }

  // ---------------------------------------------------------------- settings

  function seriesInputs(path, value) {
    const n = M.months.length;
    const pct = RATE_LIKE.test(path);
    const show = (v) => (pct ? +(v * 100).toFixed(4) : v);
    if (!Array.isArray(value)) {
      return `<span class="scalar"><input type="number" step="any" data-a="${esc(path)}" value="${esc(show(value ?? 0))}" aria-label="${esc(path)}">${pct ? '<span class="muted">%</span>' : ''}
        <button type="button" data-vary="${esc(path)}">Vary by month</button></span>`;
    }
    return `<div class="scroll"><table><tr>${M.months.map((m) => `<th>${esc(monthName(m))}</th>`).join('')}</tr><tr>${expand(
      value,
      n
    )
      .map(
        (v, i) =>
          `<td><input type="number" step="any" data-a="${esc(path)}" data-i="${i}" value="${esc(show(v))}" aria-label="${esc(path)} ${esc(M.months[i])}"></td>`
      )
      .join('')}</tr></table></div>`;
  }

  function renderSettings() {
    const el = $('assumptions');
    const d = data.draft;
    const next = data.versions.at(-1).number + 1;
    const versions = data.versions
      .map(
        (v) =>
          `<tr><td>v${esc(v.number)}</td><td>${esc(v.name)}</td><td>${esc(v.date)}</td><td><span data-user="${esc(v.author ?? '')}"></span></td><td style="white-space:normal;text-align:left">${esc(v.note ?? '')}</td><td>${esc(v.initiatives.length)}</td></tr>`
      )
      .join('');
    const scenarioRows = Object.entries(data.scenarios)
      .map(
        ([id, sc]) =>
          `<tr><td>${esc(sc.name)}</td><td>v${esc(sc.base)}</td><td>${esc(Object.keys(sc.overrides ?? {}).length)}</td><td>${esc(Object.keys(sc.initiatives ?? {}).length)}</td><td><button type="button" data-lock-scenario="${esc(id)}" data-admin>Lock as v${esc(next)}</button> <button type="button" data-drop-scenario="${esc(id)}">Delete</button></td></tr>`
      )
      .join('');
    const globals = Object.keys(GLOBAL_LABEL)
      .map(
        (key) =>
          `<tr><td>${esc(GLOBAL_LABEL[key])}</td><td style="text-align:left">${seriesInputs(`global.${key}`, d.global[key])}</td></tr>`
      )
      .join('');
    const channels = M.s.channels
      .map((c) => {
        const a = d.channels[c.id] ?? {};
        const inputs = DRIVERS[c.driver].inputs
          .map(
            (key) =>
              `<tr><td>${esc(INPUT_LABEL[key] ?? key)}</td><td style="text-align:left">${seriesInputs(`channels.${c.id}.inputs.${key}`, a.inputs?.[key])}</td></tr>`
          )
          .join('');
        const rates = M.s.funnel.steps
          .slice(1)
          .map(
            (s) =>
              `<tr><td>To ${esc(s.label.toLowerCase())}</td><td style="text-align:left">${seriesInputs(`channels.${c.id}.rates.${s.id}`, a.rates?.[s.id])}</td></tr>`
          )
          .join('');
        return `<tr class="section"><td colspan="2">${esc(c.name)} <span class="muted">${esc(DRIVER_LABEL[c.driver])}</span></td></tr>${inputs}${rates}`;
      })
      .join('');
    const lines = M.s.cost_lines ?? [];
    const budgetCosts = lines
      .map(
        (l) =>
          `<tr><td>${esc(l.name)} <span class="muted">${esc(CATEGORY_LABEL[l.category] ?? 'Cost of revenue')}, ${esc(l.channel === 'shared' ? 'shared' : M.s.channels.find((c) => c.id === l.channel)?.name)}</span></td><td style="text-align:left">${seriesInputs(`costs.${l.id}`, d.costs?.[l.id])}</td></tr>`
      )
      .join('');
    const actualCosts = lines
      .map(
        (l) =>
          `<tr><td>${esc(l.name)}</td>${M.months
            .map(
              (m) =>
                `<td><input type="number" step="any" data-cost="${esc(l.id)}" data-m="${esc(m)}" value="${esc(data.actuals[m]?.costs?.[l.id] ?? '')}" aria-label="${esc(l.name)} ${esc(m)}"></td>`
            )
            .join('')}</tr>`
      )
      .join('');
    const canPull = !refreshBlocked();
    const entries = mappedEntries();
    const lastErr = new Map((lastRefresh?.errors ?? []).map((e) => [e.metric, e]));
    const sourceRows = entries
      .map((e) => {
        const err = lastErr.get(e.metric);
        const last = !lastRefresh
          ? '–'
          : err
            ? `${monthName(err.month, true)}: ${connectorText(err)}`
            : 'Read';
        return `<tr><td><code>${esc(e.metric)}</code></td><td>${esc(e.server)}</td><td><code>${esc(e.tool)}</code></td><td>${e.verified ? 'Yes' : 'No'}</td><td${err ? ' class="bad"' : ''}>${esc(last)}</td></tr>`;
      })
      .join('');
    const mapped = new Set(entries.map((e) => e.metric));
    const unmapped = GLOBAL_FIGURES.filter((f) => !mapped.has(`global.${f}`));
    const sources =
      mode === 'sample'
        ? '<p class="muted">Sample data has no connectors. In your own dashboard, /budget:setup maps each figure to a connector tool and checks it with a test call.</p>'
        : `<p class="muted">Refresh pulls the open months and the last closed month. ${esc(refreshBlocked() ?? 'Each figure below is read from your own connectors.')}</p>
        ${sourceRows ? `<div class="scroll"><table class="plain text"><thead><tr><th>Figure</th><th>Connector</th><th>Tool</th><th>Checked at setup</th><th>Last refresh</th></tr></thead><tbody>${sourceRows}</tbody></table></div>` : ''}
        ${lastRefresh ? `<p class="note">Last refresh in this view: ${esc(new Date(lastRefresh.at).toLocaleString())}, ${esc(String(lastRefresh.values))} figures read, ${esc(String(lastRefresh.errors.length))} failed.</p>` : ''}
        ${unmapped.length ? `<p class="note">No connector for ${esc(unmapped.join(', '))}. Paste them as CSV below.</p>` : ''}`;

    const monthRows = M.months
      .map((m) => {
        const a = data.actuals[m];
        const status = a?.closed ? 'Closed' : a ? 'Open, partial actuals' : 'No actuals';
        return `<tr><td>${esc(monthName(m, true))}</td><td style="text-align:left">${esc(status)}</td><td style="text-align:left">${esc(a?.fetched_at ? new Date(a.fetched_at).toLocaleString() : '–')}</td><td>${a ? `<button type="button" data-close="${esc(m)}">${a.closed ? 'Reopen' : 'Close'}</button>` : ''}${a?.closed && canPull ? ` <button type="button" data-pull="${esc(m)}" title="Closed months are only pulled again on request.">Pull again</button>` : ''}</td></tr>`;
      })
      .join('');

    el.innerHTML = `
      <div class="lede"><h2>Settings</h2>
      <p class="muted">The assumptions here are a draft for the next version. Locked versions never change: saving the draft creates v${esc(next)}.</p></div>

      <div class="panel"><h3>Versions</h3>
        <div class="scroll"><table class="plain"><thead><tr><th>Version</th><th>Name</th><th>Locked</th><th>By</th><th>Note</th><th>Initiatives</th></tr></thead><tbody>${versions}</tbody></table></div>
        <form id="save-version" class="row-actions">
          <label>Name <input id="v-name" required value="${esc(`${versionOf(state.version).name}, v${next}`)}"></label>
          <label style="flex:1 1 260px">What changed <input id="v-note" required placeholder="Higher paid social budget from March"></label>
          <button class="primary" type="submit" data-admin>Lock as v${esc(next)}</button>
        </form>
      </div>

      <div class="panel"><h3>Scenarios</h3>
        <p class="muted">A scenario is a what-if on a locked version: the draft’s changes, and initiatives included or left out. Pick one in the header to see it everywhere. It changes no version until you lock it.</p>
        ${scenarioRows ? `<div class="scroll"><table class="plain"><thead><tr><th>Scenario</th><th>On</th><th>Changes</th><th>Initiatives</th><th></th></tr></thead><tbody>${scenarioRows}</tbody></table></div>` : ''}
        <form id="save-scenario" class="row-actions">
          <label style="flex:1 1 260px">Name <input id="s-name" required placeholder="Paid social +30% from March"></label>
          <button type="submit">Save the draft as a scenario on v${esc(versionOf(state.version).number)}</button>
        </form>
      </div>

      <div class="panel"><h3>Draft assumptions</h3>
        <div class="scroll"><table class="edit plain"><tbody>
          <tr class="section"><td colspan="2">All channels</td></tr>${globals}
          ${channels}
          <tr class="section"><td colspan="2">Budgeted costs, per month</td></tr>${budgetCosts}
        </tbody></table></div>
        <div class="row-actions"><button type="button" id="reset-draft">Start the draft again from v${esc(versionOf(state.version).number)}</button></div>
      </div>

      <div class="panel"><h3>Actual costs entered by hand</h3>
        <p class="muted">For costs no connector reports: agency fees, tools, content, team. A month’s figure replaces the budgeted one once the month is closed.</p>
        <div class="scroll"><table class="edit"><thead><tr><th>Cost line</th>${M.months.map((m) => `<th>${esc(monthName(m))}</th>`).join('')}</tr></thead><tbody>${actualCosts}</tbody></table></div>
      </div>

      <div class="panel"><h3>Months</h3>
        <p class="muted">Close a month once its actuals are final. Closed months replace the forecast with actuals.</p>
        <div class="scroll"><table class="plain"><thead><tr><th>Month</th><th style="text-align:left">Status</th><th style="text-align:left">Last refreshed</th><th></th></tr></thead><tbody>${monthRows}</tbody></table></div>
      </div>

      <div class="panel"><h3>Data sources</h3>${sources}</div>

      <div class="panel"><h3>Paste actuals as CSV</h3>
        <p class="muted">One figure a line: <code>month,figure,value</code>, separated by commas, semicolons or tabs. A line for a figure already there replaces it. For example <code>2026-11,global.mrr_end,74200</code> or <code>2026-11,channels.search.steps.paid,71</code>.</p>
        <textarea id="csv" aria-label="Actuals as CSV">${esc(csv.left)}</textarea>
        <div class="row-actions"><button type="button" id="csv-apply">Add these actuals</button><span class="note" role="status">${esc(csv.note)}</span></div>
      </div>

      <div class="panel"><h3>Export</h3>
        <p class="muted">The whole model as JSON: structure, versions, initiatives, scenarios and actuals.</p>
        <div class="row-actions"><button type="button" id="download-json" hidden>Download JSON</button><button type="button" id="copy-json">Copy as JSON</button><span id="copy-result" class="note" role="status"></span></div>
      </div>`;
  }

  function setDraft(path, index, raw) {
    const pct = RATE_LIKE.test(path);
    const v = Number(raw);
    if (raw === '' || !Number.isFinite(v)) return;
    const value = pct ? v / 100 : v;
    const keys = path.split('.');
    const leaf = keys.pop();
    const parent = keys.reduce((o, k) => (o[k] ??= {}), data.draft);
    if (index === undefined) parent[leaf] = value;
    else {
      const arr = expand(parent[leaf], M.months.length);
      arr[Number(index)] = value;
      parent[leaf] = arr;
    }
    save('draft', data.draft);
  }

  /** The CSV box's leftover lines and the last result, kept across re-renders. */
  const csv = { left: '', note: '' };

  /** Apply `month,figure,value` lines to the actuals. Returns { applied, refused }. */
  function applyCsv(text) {
    const { rows, refused } = parseCsv(text, data.structure, DRIVERS);
    const byMonth = {};
    for (const r of rows) (byMonth[r.month] ??= []).push(r);
    for (const [month, values] of Object.entries(byMonth)) storeMonth(month, values, null);
    return { applied: rows.length, refused };
  }

  /** Merge figures into one month, keep the page's copy in step, and save both documents. */
  function storeMonth(month, values, fetchedAt) {
    const { costs: had, ...stored } = data.actuals[month] ?? { closed: false };
    const merged = mergeMonth(stored, had, values, data.structure, DRIVERS, fetchedAt);
    data.actuals[month] = { ...merged.actuals, costs: merged.costs };
    save('actuals', month, merged.actuals);
    if (values.some((v) => v.metric.startsWith('costs.'))) save('costs', month, merged.costs);
  }

  // ---------------------------------------------------------------- connectors

  /**
   * What each connector error means for the viewer, by the runtime's code. Never one
   * generic banner: each code says what to do about it.
   */
  const CONNECTOR_COPY = {
    needs_reauth: (s) => `Reconnect ${s} in claude.ai Settings, Connectors, then refresh again.`,
    server_not_connected: (s) =>
      `${s} isn’t connected for you. Connect it in claude.ai Settings, Connectors.`,
    selection_required: (s) => `Choose which ${s} account to use, then refresh again.`,
    server_unavailable: (s) => `${s} didn’t answer. Try again in a few minutes.`,
    not_in_manifest: (s) =>
      `This dashboard isn’t allowed to call that ${s} tool. Ask Claude to run /budget:setup again.`,
    blocked_by_policy: (s) => `Your organization doesn’t allow ${s} here.`,
    approval_required: (s) => `Allow this dashboard to use ${s} when asked, then refresh again.`,
    not_granted: (s) => `This dashboard wasn’t given access to ${s}.`,
    capability_disabled: () => 'Connectors are turned off for this dashboard.',
    response_too_large: (s) =>
      `${s} sent too much for one month. Ask Claude to narrow the query in /budget:setup.`,
    tool_error: (s, m) => `${s} refused the request${m ? `: ${m}` : '.'}`,
    empty: (s) => `${s} returned nothing at the mapped path.`,
    not_number: (s) => `${s} returned something that isn’t a number.`,
  };
  const connectorText = (e) =>
    (CONNECTOR_COPY[e.code] ?? ((s) => `${s} failed (${e.code}).`))(
      e.server,
      e.message?.slice(0, 160)
    );

  /** The viewer's connectors, when this page may call them. */
  let mcp = null;
  let refreshing = false;
  /** The last refresh in this view: { at, months, values, errors }. Not saved. */
  let lastRefresh = null;

  const mappedEntries = () => (mode === 'live' ? (store.data.mapping?.entries ?? []) : []);
  const thisMonth = () => new Date().toISOString().slice(0, 7);

  /** Why Refresh can't run here, or null when it can. */
  function refreshBlocked() {
    if (mode === 'sample') return 'Sample data has no connectors to refresh from.';
    if (mode !== 'live') return 'The budget isn’t loaded.';
    if (refreshing) return 'Refreshing…';
    if (store.readOnly()) return 'You can view this dashboard but not change it.';
    if (!mappedEntries().length)
      return 'No connector is mapped yet. Ask Claude to run /budget:setup to map one.';
    if (!mcp)
      return 'Connectors aren’t available in this view. Open the dashboard on claude.ai, signed in.';
    return null;
  }

  function refreshButton() {
    const why = refreshBlocked();
    $('c-refresh').disabled = Boolean(why);
    $('c-refresh').title =
      why ?? 'Pull the open months and the last closed month from your connectors.';
    $('c-refresh').textContent = refreshing ? 'Refreshing…' : 'Refresh actuals';
  }

  /**
   * Pull figures from the connectors and save them, month by month. `only` names months to
   * pull, closed or not; without it, the open months so far and the last closed month.
   */
  async function refreshActuals(only = null) {
    if (refreshBlocked()) return;
    const months = refreshMonths(M.months, data.actuals, thisMonth(), only);
    if (!months.length) return message('No month of the budget has started yet.');
    refreshing = true;
    refreshButton();
    const call = (server, tool, input) => mcp.callTool(server, tool, input);
    const entries = mappedEntries();
    const run = { at: new Date().toISOString(), months, values: 0, errors: [] };
    // Shared across the months: a connector that can't answer is asked once per run.
    const blocked = new Map();
    try {
      for (const month of months) {
        const { values, errors } = await pullMonth(call, entries, month, { blocked });
        run.errors.push(...errors.map((e) => ({ ...e, month })));
        run.values += values.length;
        if (values.length) storeMonth(month, values, run.at);
      }
    } finally {
      refreshing = false;
      lastRefresh = run;
    }
    const failed = new Map();
    for (const e of run.errors) failed.set(`${e.server}|${e.code}`, e);
    const what = `${run.values} figure${run.values === 1 ? '' : 's'} refreshed over ${months.length} month${months.length === 1 ? '' : 's'}.`;
    message(
      failed.size
        ? `${what} ${run.errors.length} could not be read. ${[...failed.values()].slice(0, 3).map(connectorText).join(' ')} Details are in Settings, Data sources.`
        : what
    );
    refresh();
  }

  // ---------------------------------------------------------------- persistence

  /** live: the artifact database; sample: the invented model, nothing saved. */
  let mode = 'loading';
  let store = null;
  let user = null;
  let downloads = null;
  let canEdit = false;
  let draftTimer = null;

  /** Send one change to the database. In sample mode nothing is saved. */
  function save(kind, a, b) {
    if (mode !== 'live') return;
    if (kind === 'initiative') store.saveInitiative(a);
    else if (kind === 'delete-initiative') store.deleteInitiative(a);
    else if (kind === 'actuals') store.saveActuals(a, b);
    else if (kind === 'costs') store.saveCosts(a, b ?? {});
    else if (kind === 'scenario') store.saveScenario(a, b);
    else if (kind === 'delete-scenario') store.deleteScenario(a);
    else if (kind === 'draft') {
      // A burst of edits is one write.
      clearTimeout(draftTimer);
      const draft = structuredClone(a);
      draftTimer = setTimeout(() => store.saveDraft(draft, state.version), 600);
    }
  }

  /** Lock assumptions as the next version: claimed in the database first when live. */
  async function lockNext(name, note, assumptions, toggles) {
    const number = data.versions.at(-1).number + 1;
    const author = mode === 'live' ? ((await user?.id?.()) ?? '') : 'You';
    const version = lockVersion(
      { number, name, note, author, date: new Date().toLocaleDateString('en-CA') },
      assumptions,
      data.initiatives,
      toggles
    );
    if (mode === 'live') {
      const result = await store.lockVersion(JSON.parse(JSON.stringify(version)));
      if (!result.ok) {
        message(
          result.reason === 'taken' || result.reason === 'busy'
            ? `Someone else locked v${number} a moment ago. Your draft is still here: check their version, then lock again.`
            : 'The version could not be saved. Your draft is still here.'
        );
        return false;
      }
    }
    data.versions.push(version);
    state.version = number;
    state.scenario = '';
    return true;
  }

  /** A short message at the top of the page, for errors the viewer should know about. */
  function message(text) {
    const el = $('message');
    el.textContent = text;
    el.hidden = !text;
  }

  // ---------------------------------------------------------------- controls and routing

  const TABS = ['overview', 'plan', 'channels', 'initiatives', 'assumptions'];
  const RENDER = {
    overview: renderOverview,
    plan: renderPlan,
    channels: renderChannels,
    initiatives: renderInitiatives,
    assumptions: renderSettings,
  };

  function fillControls() {
    const opts = (sel, items, value) => {
      sel.innerHTML = items
        .map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`)
        .join('');
      sel.value = String(value);
    };
    const versions = data.versions.map((v) => [v.number, `v${v.number}: ${v.name}`]);
    opts($('c-version'), versions, state.version);
    opts($('c-version-b'), versions, state.versionB);
    opts(
      $('c-scenario'),
      [['', 'None'], ...Object.entries(data.scenarios).map(([id, s]) => [id, s.name])],
      state.scenario
    );
    $('c-view').value = state.view;
    $('c-compare').value = state.compare;
    $('c-basis').value = state.basis;
    $('c-init').value = state.init;
    $('l-compare').hidden = state.view !== 'compare';
    $('l-version-b').hidden = !(state.view === 'compare' && state.compare === 'vv');
    $('c-version').disabled = Boolean(state.scenario);
  }

  function refresh() {
    computeAll();
    fillControls();
    const v = versionOf(state.version);
    $('name').textContent = M.scenario ? `${v.name}: ${M.scenario.name}` : v.name;
    $('status').textContent =
      `${M.s.channels.length} channels, ${monthName(M.months[0], true)} to ${monthName(M.months.at(-1), true)}. Budget v${M.version.number} locked ${M.version.date}.`;
    $('basis-note').textContent =
      state.basis === 'registration'
        ? 'Registration month: conversions, CAC and ROI count each user in the month they registered. Spend, users, MRR and revenue don’t change.'
        : 'Action month: conversions count in the month they happen.';
    for (const t of TABS) {
      $(t).hidden = t !== state.tab;
      document
        .querySelector(`.tabs a[href="#${t}"]`)
        .toggleAttribute('aria-current', t === state.tab);
      if (t === state.tab)
        document.querySelector(`.tabs a[href="#${t}"]`).setAttribute('aria-current', 'page');
    }
    for (const svg of charts.keys()) chartObserver.unobserve(svg);
    charts.clear();
    hideTip();
    RENDER[state.tab]();
    gate();
    window.claude?.hot?.snapshot?.(() => ({ state }));
  }

  function route() {
    const tab = location.hash.slice(1);
    state.tab = TABS.includes(tab) ? tab : 'overview';
    refresh();
  }

  $('controls').addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'c-view') state.view = t.value;
    if (t.id === 'c-compare') state.compare = t.value;
    if (t.id === 'c-version') state.version = Number(t.value);
    if (t.id === 'c-version-b') state.versionB = Number(t.value);
    if (t.id === 'c-scenario') state.scenario = t.value;
    if (t.id === 'c-basis') state.basis = t.value;
    if (t.id === 'c-init') state.init = t.value;
    refresh();
  });
  $('controls').addEventListener('submit', (e) => e.preventDefault());

  document.querySelector('main').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.f !== undefined) editInitiative(Number(t.dataset.k), t.dataset.f, t.value);
    else if (t.dataset.a !== undefined) {
      setDraft(t.dataset.a, t.dataset.i, t.value);
    } else if (t.dataset.cost !== undefined) {
      const doc = (data.actuals[t.dataset.m] ??= { closed: false });
      doc.costs ??= {};
      if (t.value === '') delete doc.costs[t.dataset.cost];
      else if (Number.isFinite(Number(t.value))) doc.costs[t.dataset.cost] = Number(t.value);
      else return;
      save('costs', t.dataset.m, doc.costs);
      computeAll();
    } else if (t.dataset.toggle !== undefined) {
      const sc = data.scenarios[state.scenario];
      if (!sc) return;
      sc.initiatives ??= {};
      const prev = sc.initiatives[t.dataset.toggle] ?? {};
      if (t.value === 'default') {
        const { include, ...rest } = prev;
        if (Object.keys(rest).length) sc.initiatives[t.dataset.toggle] = rest;
        else delete sc.initiatives[t.dataset.toggle];
      } else sc.initiatives[t.dataset.toggle] = { ...prev, include: t.value === 'include' };
      save('scenario', state.scenario, sc);
      refresh();
    }
  });

  document.querySelector('main').addEventListener('click', async (e) => {
    const t = e.target.closest('button, a[data-goto]');
    if (!t) return;
    if (t.dataset.goto) return;
    if (t.dataset.vary) {
      const path = t.dataset.vary;
      const keys = path.split('.');
      const leaf = keys.pop();
      const parent = keys.reduce((o, k) => (o[k] ??= {}), data.draft);
      parent[leaf] = expand(parent[leaf], M.months.length);
      save('draft', data.draft);
      return refresh();
    }
    if (t.dataset.close) {
      const doc = data.actuals[t.dataset.close];
      doc.closed = !doc.closed;
      save('actuals', t.dataset.close, doc);
      return refresh();
    }
    if (t.id === 'add-init') {
      let n = data.initiatives.length + 1;
      while (data.initiatives.some((x) => x.id === `initiative_${n}`)) n++;
      const firstOpen = M.months[M.lastClosed + 1] ?? M.months.at(-1);
      const x = {
        id: `initiative_${n}`,
        name: 'New initiative',
        driver: `channels.${M.s.channels[0].id}.inputs.${DRIVERS[M.s.channels[0].driver].inputs[0]}`,
        change: { type: 'relative', value: 0.1 },
        start: firstOpen,
        ramp: 0,
        confidence: 'medium',
        status: 'idea',
      };
      data.initiatives.push(x);
      save('initiative', x);
      return refresh();
    }
    if (t.id === 'reset-draft') {
      data.draft = structuredClone(versionOf(state.version).assumptions);
      save('draft', data.draft);
      return refresh();
    }
    if (t.id === 'csv-apply') {
      const { applied, refused } = applyCsv($('csv').value);
      // Kept across the re-render the save triggers: the refused lines stay in the box to fix.
      csv.left = refused.map((r) => r.line).join('\n');
      csv.note = `${applied} figure${applied === 1 ? '' : 's'} added.${
        refused.length
          ? ` ${refused.length} line${refused.length === 1 ? '' : 's'} refused and left in the box: ${refused
              .slice(0, 3)
              .map((r) => `“${r.line.slice(0, 60)}”, ${r.reason}`)
              .join('; ')}${refused.length > 3 ? '; …' : ''}`
          : ''
      }`;
      return refresh();
    }
    if (t.dataset.pull) {
      refreshActuals([t.dataset.pull]);
      return;
    }
    if (t.dataset.dropScenario) {
      delete data.scenarios[t.dataset.dropScenario];
      save('delete-scenario', t.dataset.dropScenario);
      if (state.scenario === t.dataset.dropScenario) state.scenario = '';
      return refresh();
    }
    if (t.dataset.lockScenario) {
      const sc = data.scenarios[t.dataset.lockScenario];
      t.disabled = true;
      const ok = await lockNext(
        sc.name,
        `From the scenario "${sc.name}" on v${sc.base}.`,
        scenarioAssumptions(versionOf(sc.base), sc),
        sc.initiatives ?? {}
      );
      if (ok) {
        delete data.scenarios[t.dataset.lockScenario];
        save('delete-scenario', t.dataset.lockScenario);
      }
      return refresh();
    }
    if (t.dataset.dropInit) {
      data.initiatives = data.initiatives.filter((x) => x.id !== t.dataset.dropInit);
      save('delete-initiative', t.dataset.dropInit);
      return refresh();
    }
    if (t.id === 'download-json') {
      const { draft, ...model } = data;
      try {
        await downloads.save({ filename: 'budget.json', data: JSON.stringify(model, null, 2) });
        $('copy-result').textContent = 'Saved.';
      } catch (err) {
        $('copy-result').textContent =
          err?.code === 'declined' ? '' : 'This viewer can’t save files: use Copy instead.';
      }
      return;
    }
    if (t.id === 'copy-json') {
      const { draft, ...model } = data;
      try {
        await navigator.clipboard.writeText(JSON.stringify(model, null, 2));
        $('copy-result').textContent = 'Copied.';
      } catch {
        $('copy-result').textContent = 'This viewer doesn’t allow copying.';
      }
    }
  });

  document.querySelector('main').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.target.id === 'save-version') {
      const button = e.target.querySelector('button');
      button.disabled = true;
      const number = data.versions.at(-1).number + 1;
      const ok = await lockNext(
        $('v-name').value.trim() || `Budget v${number}`,
        $('v-note').value.trim(),
        data.draft
      );
      if (ok) {
        data.draft = structuredClone(versionOf(number).assumptions);
        save('draft', data.draft);
      }
      button.disabled = false;
      refresh();
    }
    if (e.target.id === 'save-scenario') {
      const name = $('s-name').value.trim();
      if (!name) return;
      let id =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^[^a-z]+|_+$/g, '')
          .slice(0, 30) || 'scenario';
      while (data.scenarios[id]) id = `${id.slice(0, 30)}_${Math.floor(Math.random() * 1000)}`;
      const base = versionOf(state.version);
      const scenario = {
        name,
        base: base.number,
        overrides: diffAssumptions(base.assumptions, data.draft),
        initiatives: {},
      };
      data.scenarios[id] = scenario;
      save('scenario', id, scenario);
      state.scenario = id;
      refresh();
    }
  });

  $('c-refresh').addEventListener('click', () => refreshActuals());
  // CSV is a first-class path for actuals, billing above all: one click from any tab.
  $('c-paste').addEventListener('click', () => {
    // pushState fires no hashchange, so the render below is the only one and keeps focus.
    if (location.hash !== '#assumptions') history.pushState(null, '', '#assumptions');
    route();
    $('csv')?.scrollIntoView({ block: 'center' });
    $('csv')?.focus();
  });
  $('show-sample').addEventListener('click', showSample);
  addEventListener('hashchange', route);

  // ---------------------------------------------------------------- boot

  /** Show a whole-page state instead of the dashboard: loading, empty, unreachable. */
  function screen(title, text, withSample) {
    document.body.classList.add('waiting');
    $('screen').hidden = false;
    $('screen-title').textContent = title;
    $('screen-text').textContent = text;
    $('show-sample').hidden = !withSample;
  }

  function showSample() {
    mode = 'sample';
    store?.stop();
    load(SAMPLE);
    document.body.classList.remove('waiting');
    $('screen').hidden = true;
    $('sample').hidden = false;
    refreshButton();
    route();
  }

  /** Rebuild the page from the store, unless the viewer is typing in a field. */
  let pending = false;
  function fromStore() {
    if (mode === 'sample') return;
    if (!store.ready() && mode === 'loading') return;
    if (store.empty()) {
      mode = 'empty';
      return screen(
        'No budget model yet',
        'This dashboard has no model in its database. Ask Claude to run /budget:setup to build it, then come back here.',
        true
      );
    }
    if (!store.data.structure || !store.data.versions.length) {
      return screen(
        'Waiting for the first budget version',
        'The model exists but no version is locked yet. Finish /budget:setup in Claude.',
        true
      );
    }
    const active = document.activeElement;
    if (
      mode === 'live' &&
      active?.closest('main') &&
      /INPUT|SELECT|TEXTAREA/.test(active.tagName)
    ) {
      pending = true;
      return;
    }
    pending = false;
    const d = store.data;
    load({
      structure: d.structure,
      mapping: d.mapping,
      versions: d.versions,
      initiatives: d.initiatives,
      scenarios: d.scenarios,
      actuals: store.actualsForEngine(),
      draft: d.draft?.assumptions,
    });
    mode = 'live';
    document.body.classList.remove('waiting');
    $('screen').hidden = true;
    refreshButton();
    route();
  }
  // Catch up once the viewer leaves the field. If focus moves to another control in the page,
  // wait for its click to finish: re-rendering between mousedown and click would swallow it.
  const main = document.querySelector('main');
  main.addEventListener('focusout', (e) => {
    if (pending && !(e.relatedTarget && main.contains(e.relatedTarget))) setTimeout(fromStore, 0);
  });
  main.addEventListener('click', () => {
    if (pending) setTimeout(fromStore, 0);
  });

  /** After each render: lock every input for a viewer who can't write. */
  function gate() {
    fillNames();
    if (mode !== 'live') return;
    const readOnly = store.readOnly();
    for (const el of document.querySelectorAll(
      'main input, main select, main textarea, main button'
    )) {
      if (readOnly && el.id !== 'copy-json' && el.id !== 'download-json') el.disabled = true;
    }
    for (const el of document.querySelectorAll('[data-admin]')) {
      if (!canEdit) {
        el.disabled = true;
        el.title = 'Only editors of this dashboard can lock a version.';
      }
    }
    $('readonly').hidden = !readOnly;
    $('c-paste').disabled = readOnly;
    $('c-paste').title = readOnly ? 'You can view this dashboard but not change it.' : '';
    refreshButton();
    $('download-json')?.toggleAttribute('hidden', !downloads);
  }

  /** Version authors are stored as ids; names are looked up for each viewer. */
  async function fillNames() {
    const els = [...document.querySelectorAll('[data-user]')];
    if (!els.length) return;
    if (mode !== 'live' || !user?.profiles) {
      for (const el of els) el.textContent = el.dataset.user || 'Someone';
      return;
    }
    try {
      const profiles = await user.profiles([...new Set(els.map((el) => el.dataset.user))]);
      for (const el of els) el.textContent = profiles?.[el.dataset.user]?.name || 'Someone';
    } catch {
      for (const el of els) el.textContent = 'Someone';
    }
  }

  // The signature: a build-time constant, never data.
  $('arhaty-logo').innerHTML = LOGO_SVG;
  $('arhaty-logo').querySelector('svg')?.setAttribute('aria-hidden', 'true');
  $('arhaty-logo').href = ARHATY_URL;
  $('arhaty-link').href = ARHATY_URL;

  async function start(saved) {
    if (saved?.state) Object.assign(state, saved.state);
    screen('Loading the budget…', 'Reading the model from this dashboard’s database.', false);
    const use = window.claude?.use;
    const slow = setTimeout(() => {
      if (mode === 'loading')
        screen(
          'Still loading',
          'The dashboard’s data can’t be reached yet. It keeps trying; you can look at sample data meanwhile.',
          true
        );
    }, 10000);
    const db = use ? await use('db').catch(() => null) : null;
    if (!db) {
      clearTimeout(slow);
      mode = 'unreachable';
      return screen(
        'This view can’t reach the budget',
        'The dashboard’s database isn’t available here: open it on claude.ai, signed in, with access to it. You can look at sample data instead.',
        true
      );
    }
    [user, downloads, mcp] = await Promise.all([
      use('user').catch(() => null),
      use('downloads').catch(() => null),
      use('mcp').catch(() => null),
    ]);
    canEdit = Boolean(await user?.canEdit?.().catch(() => false));
    const write = await user?.can?.('data.write').catch(() => null);
    store = createStore(db, {
      onChange: () => {
        if (store.ready()) clearTimeout(slow);
        fromStore();
      },
      onError: (e) => {
        if (e.code === 'quota_exceeded')
          message(
            'The dashboard’s database is full: delete old scenarios or initiatives to save more.'
          );
        else if (e.write && store.readOnly())
          message('You can view this dashboard but not change it.');
        else if (e.write)
          message('A change could not be saved. Check your connection and try again.');
        if (store.ready()) fromStore();
      },
    });
    if (write === false) store.setReadOnly(true);
  }
  const hot = window.claude?.hot;
  if (hot?.ready) hot.ready(start);
  else start(hot?.data ?? {});
}
