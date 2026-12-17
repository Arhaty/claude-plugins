/**
 * Actuals from connectors and CSV: pure functions, no imports. The dashboard inlines this file
 * (export stripped) next to the engine, the setup skill imports it, and test/actuals.test.mjs
 * runs it against a fake connector.
 *
 * A mapping entry (schemas/model.schema.json, mapping_entry) names one figure and where it comes
 * from: a connector, a tool, the tool's input with {month_start} and {month_end} placeholders,
 * a path to the value in the result, and how to aggregate the values the path finds.
 */

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The global figures a month of actuals may hold: actuals_month.global in the schema. */
export const GLOBAL_FIGURES = [
  'new_paid',
  'churned_paid',
  'paid_end',
  'new_mrr',
  'expansion',
  'contraction',
  'churned_mrr',
  'mrr_end',
  'revenue',
  'cogs',
  'churn',
];

/** First and last day of a month, as the placeholders a mapping's input uses. */
export function monthBounds(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    month,
    month_start: `${month}-01`,
    month_end: `${month}-${String(last).padStart(2, '0')}`,
  };
}

/** A tool input with every {month_start}, {month_end} and {month} filled in for a month. */
export function fillInput(value, month) {
  const b = monthBounds(month);
  if (typeof value === 'string')
    return value.replace(/\{(month_start|month_end|month)\}/g, (_, k) => b[k]);
  if (Array.isArray(value)) return value.map((v) => fillInput(v, month));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillInput(v, month)]));
  return value;
}

/**
 * The values at a path in a result: dot-separated keys, [n] for an index and [*] for every
 * item of an array. Always an array, empty when the path finds nothing.
 */
export function readPath(payload, path) {
  const parts = [];
  for (const piece of String(path ?? '').split('.')) {
    if (!piece) continue;
    const m = piece.match(/^([^[\]]*)((?:\[(?:\d+|\*)\])*)$/);
    if (!m) throw new Error(`path ${path}: can’t read ${piece}`);
    if (m[1]) parts.push(m[1]);
    for (const [, ix] of m[2].matchAll(/\[(\d+|\*)\]/g)) parts.push(ix === '*' ? '*' : Number(ix));
  }
  let current = [payload];
  for (const part of parts) {
    const next = [];
    for (const v of current) {
      if (v === null || v === undefined) continue;
      if (part === '*') {
        if (Array.isArray(v)) next.push(...v);
      } else if (typeof part === 'number') {
        if (Array.isArray(v) && part < v.length) next.push(v[part]);
      } else if (typeof v === 'object' && Object.hasOwn(v, part)) next.push(v[part]);
    }
    current = next;
  }
  return current.filter((v) => v !== undefined);
}

/** A number from a connector value: numbers, and numeric strings such as "1,204.5" or "12%". */
export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.trim();
  const pct = s.endsWith('%');
  if (pct) s = s.slice(0, -1).trim();
  // Commas only as thousands separators: "1,5" is refused, never read as 15.
  if (s.includes(',')) {
    if (!/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return null;
    s = s.replace(/,/g, '');
  }
  const n = Number(s);
  if (!s || !Number.isFinite(n)) return null;
  return pct ? n / 100 : n;
}

/** Aggregate the values a path found. count counts them; the rest need numbers. */
export function aggregate(values, how) {
  // A path that lands on one array counts its items; one with [*] counts what it found.
  if (how === 'count')
    return values.length === 1 && Array.isArray(values[0]) ? values[0].length : values.length;
  if (!values.length) throw Object.assign(new Error('the path found no value'), { code: 'empty' });
  const nums = values.map(toNumber);
  if (nums.includes(null))
    throw Object.assign(new Error('a value at the path isn’t a number'), { code: 'not_number' });
  if (how === 'sum') return nums.reduce((a, b) => a + b, 0);
  if (how === 'first') return nums[0];
  if (how === 'last') return nums.at(-1);
  if (how === 'mean') return nums.reduce((a, b) => a + b, 0) / nums.length;
  throw new Error(`unknown aggregate ${how}`);
}

/**
 * Where a figure goes in a month's documents, checked against the model: { doc, keys } with
 * doc 'actuals' or 'costs', or { error } when the model has no such figure. drivers is the
 * engine's DRIVERS, for each channel's inputs.
 */
export function figureTarget(metric, structure, drivers) {
  const p = String(metric ?? '').split('.');
  const steps = structure.funnel.steps.map((s) => s.id);
  if (p[0] === 'global' && p.length === 2) {
    return GLOBAL_FIGURES.includes(p[1])
      ? { doc: 'actuals', keys: p }
      : { error: `there is no global figure ${p[1]}` };
  }
  if (p[0] === 'costs' && p.length === 2) {
    return (structure.cost_lines ?? []).some((c) => c.id === p[1])
      ? { doc: 'costs', keys: [p[1]] }
      : { error: `there is no cost line ${p[1]}` };
  }
  if (p[0] === 'channels') {
    const ch = structure.channels.find((c) => c.id === p[1]);
    if (!ch) return { error: `there is no channel ${p[1]}` };
    if (p.length === 3 && p[2] === 'driver_cost') return { doc: 'actuals', keys: p };
    if (p.length === 4 && p[2] === 'inputs')
      return drivers[ch.driver].inputs.includes(p[3])
        ? { doc: 'actuals', keys: p }
        : { error: `${ch.name} has no driver input ${p[3]}` };
    if (p.length === 4 && (p[2] === 'steps' || p[2] === 'cohort'))
      return steps.includes(p[3])
        ? { doc: 'actuals', keys: p }
        : { error: `the funnel has no step ${p[3]}` };
  }
  return { error: `${metric} isn’t a figure the model reads` };
}

/** Set one figure in a month's documents, { actuals, costs }, making the objects it needs. */
export function setFigure(docs, target, value) {
  const keys = [...target.keys];
  const leaf = keys.pop();
  keys.reduce((o, k) => (o[k] ??= {}), docs[target.doc])[leaf] = value;
}

/**
 * Parse pasted CSV, one figure a line: month,figure,value. A header line is skipped.
 * Resolves { rows: [{ month, metric, value }], refused: [{ line, reason }] }.
 */
export function parseCsv(text, structure, drivers) {
  const rows = [];
  const refused = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [month, metric, value, ...rest] = splitLine(line);
    if (/^month$/i.test(month) && rows.length + refused.length === 0) continue;
    const v = toNumber(value ?? '');
    let reason = null;
    if (rest.length) reason = 'more than three columns';
    else if (!MONTH_RE.test(month ?? '')) reason = 'the month isn’t YYYY-MM';
    else if (v === null) reason = 'the value isn’t a number';
    else reason = figureTarget(metric, structure, drivers).error ?? null;
    if (reason) refused.push({ line, reason });
    else rows.push({ month, metric, value: v });
  }
  return { rows, refused };
}

/**
 * One CSV line into fields. The separator is a tab if the line has one, else a semicolon
 * if it has one, else a comma; double quotes keep a separator inside a field.
 */
export function splitLine(line) {
  const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
  const out = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      out.push(field.trim());
      field = '';
    } else field += c;
  }
  out.push(field.trim());
  return out;
}

/**
 * The months a refresh pulls: every open month that has begun, and the last closed month,
 * whose figures can still settle. A closed month is pulled again only when asked for.
 */
export function refreshMonths(months, actuals, now, only = null) {
  if (only) return only.filter((m) => months.includes(m) && m <= now);
  const started = months.filter((m) => m <= now);
  const closed = started.filter((m) => actuals[m]?.closed);
  const open = started.filter((m) => !actuals[m]?.closed);
  const lastClosed = closed.at(-1);
  return [...(lastClosed ? [lastClosed] : []), ...open];
}

/** A connector result's value, from its payload or, when it answers in several blocks, all of them. */
function payloadOf(result) {
  if (result?.payload !== undefined && result?.payload !== null) return result.payload;
  const texts = (result?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text);
  const parsed = texts.map((t) => {
    try {
      return JSON.parse(t);
    } catch {
      return t;
    }
  });
  return parsed.length === 1 ? parsed[0] : parsed;
}

/**
 * Pull one month: one call per mapping entry, at most `parallel` at a time. A failure stays
 * with its figure and the rest go on. Only errors marked retryable are retried, once, after a
 * short wait. call(server, tool, input) is mcp.callTool; sleep(ms) is injectable for tests.
 * Resolves { values: [{ metric, value }], errors: [{ metric, server, tool, code, message }] }.
 */
/**
 * Errors that mean the connector itself can't answer in this run: every later call to it
 * would fail the same way, and some would ask the viewer again.
 */
export const SERVER_ERRORS = [
  'needs_reauth',
  'server_not_connected',
  'selection_required',
  'server_unavailable',
  'blocked_by_policy',
  'approval_required',
  'not_granted',
  'capability_disabled',
];

export async function pullMonth(
  call,
  entries,
  month,
  { sleep, parallel = 4, blocked = new Map() } = {}
) {
  const wait = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const values = [];
  const errors = [];
  const one = async (e) => {
    const input = fillInput(e.input ?? {}, month);
    let result;
    try {
      result = await call(e.server, e.tool, input);
    } catch (err) {
      if (!err?.retryable) throw err;
      await wait(Math.min(err.retryAfterMs ?? 500 + Math.random() * 1000, 60000));
      result = await call(e.server, e.tool, input);
    }
    return aggregate(readPath(payloadOf(result), e.path), e.aggregate);
  };
  const fail = (e, err) =>
    errors.push({
      metric: e.metric,
      server: e.server,
      tool: e.tool,
      code: err?.code ?? 'upstream_error',
      message: String(err?.message ?? err ?? ''),
    });
  const queue = [...entries];
  const worker = async () => {
    for (let e = queue.shift(); e; e = queue.shift()) {
      // A connector that already failed for good in this run is not called again.
      if (blocked.has(e.server)) {
        fail(e, blocked.get(e.server));
        continue;
      }
      try {
        values.push({ metric: e.metric, value: await one(e) });
      } catch (err) {
        if (SERVER_ERRORS.includes(err?.code)) blocked.set(e.server, err);
        fail(e, err);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(parallel, entries.length)) }, worker)
  );
  return { values, errors };
}

/**
 * A month's documents with new figures written over the stored ones. Every figure the pull
 * didn't touch, and whether the month is closed, stay as they were.
 */
export function mergeMonth(stored, storedCosts, values, structure, drivers, fetchedAt) {
  const docs = {
    actuals: structuredClone(stored ?? { closed: false }),
    costs: structuredClone(storedCosts ?? {}),
  };
  delete docs.actuals.costs;
  for (const { metric, value } of values) {
    const target = figureTarget(metric, structure, drivers);
    if (!target.error) setFigure(docs, target, value);
  }
  if (fetchedAt) docs.actuals.fetched_at = fetchedAt;
  return docs;
}

/**
 * The page's capability declaration for a mapping: the connectors and tools it calls, beside
 * the database, user and downloads the dashboard always uses. setup declares this.
 */
export function capabilitiesFor(mapping) {
  const byServer = new Map();
  for (const e of mapping?.entries ?? []) {
    if (!byServer.has(e.server)) byServer.set(e.server, new Set());
    byServer.get(e.server).add(e.tool);
  }
  const caps = {
    db: {
      rules: [
        { path: 'model', read: 'view', write: 'admin' },
        { path: 'versions', read: 'view', write: 'admin' },
      ],
    },
    user: { scopes: ['profile'] },
    downloads: {},
  };
  if (byServer.size)
    caps.mcp = {
      servers: [...byServer]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([server, tools]) => ({ server, tools: [...tools].sort() })),
    };
  return caps;
}
