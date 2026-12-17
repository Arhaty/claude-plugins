#!/usr/bin/env node
/**
 * The deterministic core of the budget skills. JSON in, JSON out. The skills ask the user and
 * talk to the artifact; every check and every document they write comes from here.
 *
 *   node budget.mjs validate     --model <file>
 *   node budget.mjs summary      --model <file>
 *   node budget.mjs capabilities --model <file>
 *   node budget.mjs seed         --model <file> --out <dir> [--update --base <n>] [--author <id>] [--date <YYYY-MM-DD>]
 *   node budget.mjs fill         --entry '<json>' --month <YYYY-MM>
 *   node budget.mjs check-entry  --entry '<json>' --result <file>
 *   node budget.mjs initiative   --model <file> --input '<json>'
 *   node budget.mjs clean        --out <dir>
 *   node budget.mjs page
 *
 * The model file is the setup's working copy:
 *   { structure, mapping?, assumptions, initiatives?, version?: { name, note } }
 * `assumptions` are v1's on a first setup, and the next version's draft on a re-run.
 *
 * validate      -> { ok, errors[] }: structure, assumptions, mapping and initiatives together.
 * summary       -> headline figures over the period, for the user to confirm before locking.
 * capabilities  -> the artifact's whole declaration: db rules, user, downloads, and mcp with
 *                  exactly the connector tools the mapping uses.
 * seed          -> writes one JSON file per database document into --out and prints
 *                  { documents: [{ path, file_path }] }. A first setup writes the structure,
 *                  the mapping, versions/v1, the draft and the initiatives. --update writes the
 *                  structure, the mapping and the draft only: never a version, an actual or an
 *                  initiative. Refuses, writing nothing, when the model does not validate.
 * fill          -> { input }: a mapping entry's input with the month's placeholders filled in.
 * check-entry   -> { ok, value } or { ok: false, code, message }: what the dashboard would read
 *                  from a test call's result, saved as JSON in --result.
 * initiative    -> { ok, errors[], conflicts[], overlaps[], from }: one initiative checked
 *                  against the structure and the live list. `from` is the latest assumptions'
 *                  value in its start month, for an absolute change.
 * clean         -> removes the files seed wrote, and --out if it is then empty.
 * page          -> { path }: the dashboard page to publish.
 *
 * Exit codes: 0 ok, 1 the input broke a rule, 2 bad usage.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  capabilitiesFor,
  fillInput,
  figureTarget,
  MONTH_RE,
  aggregate,
  readPath,
} from './lib/actuals.mjs';
import {
  DRIVERS,
  applyInitiatives,
  at,
  compute,
  lockVersion,
  monthOffset,
  monthsBetween,
} from './lib/engine.mjs';
import { lintAssumptions, lintDocument, lintInitiative, lintStructure } from './lib/schema.mjs';

const PLUGIN = fileURLToPath(new URL('../', import.meta.url));
export const schema = JSON.parse(
  readFileSync(join(PLUGIN, 'schemas', 'model.schema.json'), 'utf8')
);
const SEED_INDEX = 'seed.json';

export const COMMANDS = [
  'validate',
  'summary',
  'capabilities',
  'seed',
  'fill',
  'check-entry',
  'initiative',
  'clean',
  'page',
];

class Usage extends Error {}
const BOOLEAN_FLAGS = new Set(['--update']);

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    if (!flag.startsWith('--')) throw new Usage(`unexpected argument ${flag}`);
    if (BOOLEAN_FLAGS.has(flag)) flags[flag.slice(2)] = true;
    else {
      if (rest[i + 1] === undefined) throw new Usage(`${flag} needs a value`);
      flags[flag.slice(2)] = rest[++i];
    }
  }
  return { command, flags };
}

const need = (flags, name) => {
  if (flags[name] === undefined) throw new Usage(`--${name} is required`);
  return flags[name];
};
function readJsonFile(path, what) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Usage(`${what}: ${e.code === 'ENOENT' ? `no file ${path}` : 'not valid JSON'}`);
  }
}
function parseJson(text, what) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Usage(`${what}: not valid JSON`);
  }
}

// ---------------------------------------------------------------- checks

/** Everything wrong with a working model, as plain messages. */
export function validateModel(model) {
  if (!model || typeof model !== 'object') return ['the model must be a JSON object'];
  const errors = [];
  if (!model.structure) return ['structure: missing'];
  const s = lintStructure(model.structure, schema).map((e) => `structure: ${e}`);
  if (s.length) return s;
  if (!model.assumptions) errors.push('assumptions: missing');
  else
    errors.push(
      ...lintAssumptions(model.assumptions, model.structure, schema).map((e) => `assumptions: ${e}`)
    );
  if (model.mapping) {
    const shape = lintDocument(model.mapping, 'mapping', schema);
    if (shape.length) errors.push(...shape.map((e) => `mapping: ${e}`));
    else {
      const seen = new Set();
      model.mapping.entries.forEach((e, i) => {
        const where = `mapping.entries[${i}] ${e.metric}`;
        const target = figureTarget(e.metric, model.structure, DRIVERS);
        if (target.error) errors.push(`${where}: ${target.error}`);
        if (seen.has(e.metric)) errors.push(`${where}: mapped twice`);
        seen.add(e.metric);
      });
    }
  }
  const ids = new Set();
  for (const x of model.initiatives ?? []) {
    if (ids.has(x?.id)) errors.push(`initiatives.${x.id}: appears twice`);
    ids.add(x?.id);
    errors.push(
      ...lintInitiative(x, model.structure, schema).map((e) => `initiatives.${x?.id}: ${e}`)
    );
  }
  if (model.version) {
    if (typeof model.version.name !== 'string' || !model.version.name.trim())
      errors.push('version.name: a version needs a name');
  }
  return errors;
}

/** Headline figures for a version's assumptions, over the whole period. */
export function summary(model) {
  const { structure } = model;
  // As v1 would lock: the included initiatives, from the live list.
  const version = lockVersion(
    { number: 0, name: 'summary' },
    model.assumptions,
    model.initiatives ?? []
  );
  const r = compute(structure, version, 'budget');
  const sum = (xs) => xs.reduce((a, b) => a + (b ?? 0), 0);
  let spend = 0;
  for (const cats of Object.values(r.costs.byChannel))
    for (const xs of Object.values(cats)) spend += sum(xs);
  for (const xs of Object.values(r.costs.shared ?? {})) spend += sum(xs);
  const newPaid = sum(r.global.newPaid);
  const round = (v) => (v === null ? null : Math.round(v * 100) / 100);
  return {
    currency: structure.currency,
    months: r.months.length,
    period: `${r.months[0]} to ${r.months.at(-1)}`,
    revenue: round(sum(r.global.revenue)),
    mrr_end: round(r.global.mrrEnd.at(-1)),
    paid_end: round(r.global.paidEnd.at(-1)),
    new_paid: round(newPaid),
    marketing_spend: round(spend),
    blended_cac: newPaid ? round(spend / newPaid) : null,
    // As the dashboard's Overview: the last month's LTV over the period's blended CAC.
    ltv_cac: ltvCac(r.units.blended.action.at(-1)?.ltv, newPaid ? spend / newPaid : null),
    channels: Object.fromEntries(
      structure.channels.map((c) => [
        c.id,
        { new_paid: round(sum(r.channels[c.id].steps.action[structure.funnel.steps.at(-1).id])) },
      ])
    ),
  };
}

function ltvCac(ltv, cac) {
  if (ltv === null || ltv === undefined || !cac) return null;
  return Math.round((ltv / cac) * 100) / 100;
}

/** The documents a setup writes, by database path. */
export function seedDocuments(model, { update = false, base, author = '', date } = {}) {
  const docs = {
    'model/structure': model.structure,
    'model/mapping': model.mapping ?? { entries: [] },
  };
  if (update) {
    if (!Number.isInteger(base) || base < 1)
      throw new Usage('--update needs --base, the latest version number');
    docs['drafts/main'] = { base, assumptions: model.assumptions };
    return docs;
  }
  const v = model.version ?? { name: 'Budget' };
  docs['versions/v1'] = JSON.parse(
    JSON.stringify(
      lockVersion(
        { number: 1, name: v.name, note: v.note ?? '', author, date },
        model.assumptions,
        model.initiatives ?? []
      )
    )
  );
  docs['drafts/main'] = { base: 1, assumptions: model.assumptions };
  for (const x of model.initiatives ?? []) docs[`initiatives/${x.id}`] = x;
  return docs;
}

/** What the dashboard would read from one test call's result. */
export function checkEntry(entry, result) {
  try {
    const value = aggregate(readPath(result, entry.path), entry.aggregate);
    return { ok: true, value };
  } catch (e) {
    return { ok: false, code: e.code ?? 'error', message: e.message };
  }
}

/** One initiative against the structure and the live list. */
export function checkInitiative(model, initiative) {
  const errors = lintInitiative(initiative, model.structure, schema);
  if (errors.length) return { ok: false, errors, conflicts: [], overlaps: [], from: null };
  const months = monthsBetween(model.structure.period.start, model.structure.period.end);
  if (monthOffset(months[0], initiative.start) >= months.length || initiative.start < months[0])
    errors.push(
      `start: ${initiative.start} is outside the period ${months[0]} to ${months.at(-1)}`
    );
  const others = (model.initiatives ?? []).filter((x) => x.id !== initiative.id);
  const { conflicts, overlaps } = applyInitiatives(
    model.assumptions,
    [...others, initiative],
    months
  );
  const mine = conflicts.filter((c) => c.id === initiative.id || c.with === initiative.id);
  const shared = overlaps.filter((o) => o.ids.includes(initiative.id));
  let from = null;
  if (initiative.change.type === 'absolute') {
    const keys = initiative.driver.split('.');
    const series = keys.reduce((o, k) => o?.[k], model.assumptions);
    const i = monthOffset(months[0], initiative.start);
    from = series === undefined ? null : (at(series, Math.max(0, i)) ?? null);
  }
  for (const c of mine)
    errors.push(
      `conflict: ${c.id === initiative.id ? c.with : c.id} also sets ${c.driver} to a value in the same months`
    );
  return {
    ok: errors.length === 0,
    errors,
    conflicts: mine,
    overlaps: overlapRuns(shared, initiative.id),
    from,
  };
}

/** Month-by-month overlaps as one row per other initiative: { id, driver, from, to }. */
function overlapRuns(overlaps, self) {
  const byId = new Map();
  for (const o of overlaps)
    for (const id of o.ids) {
      if (id === self) continue;
      const run = byId.get(id) ?? { id, driver: o.driver, from: o.month, to: o.month };
      if (o.month < run.from) run.from = o.month;
      if (o.month > run.to) run.to = o.month;
      byId.set(id, run);
    }
  return [...byId.values()];
}

// ---------------------------------------------------------------- commands

function run(command, flags) {
  switch (command) {
    case 'validate': {
      const errors = validateModel(readJsonFile(need(flags, 'model'), 'model'));
      return [{ ok: errors.length === 0, errors }, errors.length ? 1 : 0];
    }
    case 'summary': {
      const model = readJsonFile(need(flags, 'model'), 'model');
      const errors = validateModel(model);
      if (errors.length) return [{ ok: false, errors }, 1];
      return [summary(model), 0];
    }
    case 'capabilities': {
      const model = readJsonFile(need(flags, 'model'), 'model');
      return [capabilitiesFor(model.mapping), 0];
    }
    case 'seed': {
      const model = readJsonFile(need(flags, 'model'), 'model');
      const out = resolve(need(flags, 'out'));
      const errors = validateModel(model);
      if (errors.length) return [{ ok: false, errors }, 1];
      const date = flags.date ?? new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Usage('--date must be YYYY-MM-DD');
      const docs = seedDocuments(model, {
        update: Boolean(flags.update),
        base: flags.base === undefined ? undefined : Number(flags.base),
        author: flags.author ?? '',
        date,
      });
      mkdirSync(out, { recursive: true });
      const documents = Object.entries(docs).map(([path, value]) => {
        const file_path = join(out, `${path.replace('/', '__')}.json`);
        writeFileSync(file_path, `${JSON.stringify(value, null, 2)}\n`);
        return { path, file_path };
      });
      writeFileSync(join(out, SEED_INDEX), `${JSON.stringify({ documents }, null, 2)}\n`);
      return [{ ok: true, documents }, 0];
    }
    case 'fill': {
      const entry = parseJson(need(flags, 'entry'), '--entry');
      const month = need(flags, 'month');
      if (!MONTH_RE.test(month)) throw new Usage('--month must be YYYY-MM');
      return [{ input: fillInput(entry.input ?? {}, month) }, 0];
    }
    case 'check-entry': {
      const entry = parseJson(need(flags, 'entry'), '--entry');
      const result = readJsonFile(need(flags, 'result'), 'result');
      const answer = checkEntry(entry, result);
      return [answer, answer.ok ? 0 : 1];
    }
    case 'initiative': {
      const model = readJsonFile(need(flags, 'model'), 'model');
      const s = lintStructure(model.structure, schema);
      if (s.length) return [{ ok: false, errors: s.map((e) => `structure: ${e}`) }, 1];
      const answer = checkInitiative(model, parseJson(need(flags, 'input'), '--input'));
      return [answer, answer.ok ? 0 : 1];
    }
    case 'clean': {
      const out = resolve(need(flags, 'out'));
      const index = join(out, SEED_INDEX);
      if (!existsSync(index)) return [{ removed: [] }, 0];
      const { documents } = readJsonFile(index, 'seed index');
      const removed = [];
      for (const { file_path } of documents) {
        // Only files seed wrote, inside --out.
        if (resolve(file_path).startsWith(`${out}/`) && existsSync(file_path)) {
          rmSync(file_path);
          removed.push(file_path);
        }
      }
      rmSync(index);
      if (!readdirSync(out).length) rmdirSync(out);
      return [{ removed }, 0];
    }
    case 'page':
      return [{ path: join(PLUGIN, 'assets', 'dashboard.html') }, 0];
    default:
      throw new Usage(command ? `unknown command ${command}` : 'a command is required');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { command, flags } = parseArgs(process.argv.slice(2));
    const [answer, code] = run(command, flags);
    process.stdout.write(`${JSON.stringify(answer, null, 2)}\n`);
    process.exitCode = code;
  } catch (e) {
    if (!(e instanceof Usage)) throw e;
    process.stderr.write(`budget: ${e.message}\n`);
    process.exitCode = 2;
  }
}
