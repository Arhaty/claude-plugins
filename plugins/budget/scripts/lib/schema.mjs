/**
 * Validation for the budget model's documents, with node built-ins only.
 *
 * `schemaErrors` checks shape against schemas/model.schema.json (a JSON Schema 2020-12
 * subset). `lint*` checks what a schema can't see: references between documents, series
 * lengths, shares and lag curves that must sum to 1.
 */

import { DRIVERS, monthsBetween, monthOffset } from './engine.mjs';

/** A small JSON Schema (2020-12 subset) check. `$ref` resolves within `root`. */
export function schemaErrors(value, schema, root = schema, path = '') {
  const out = [];
  const at = path || '(root)';
  if (schema.$ref) {
    const target = schema.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce((o, k) => o[k], root);
    return schemaErrors(value, target, root, path);
  }
  if ('const' in schema && JSON.stringify(value) !== JSON.stringify(schema.const)) {
    out.push(`${at}: must be ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum && !schema.enum.includes(value)) {
    out.push(`${at}: must be one of ${schema.enum.join(', ')}`);
  }
  if (schema.oneOf) {
    const passing = schema.oneOf.filter((s) => schemaErrors(value, s, root, path).length === 0);
    if (passing.length !== 1) out.push(`${at}: must match exactly one allowed shape`);
  }
  const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  if (schema.type) {
    const ok =
      schema.type === 'integer'
        ? Number.isInteger(value)
        : schema.type === 'number'
          ? type === 'number' && Number.isFinite(value)
          : schema.type === type;
    if (!ok) return [...out, `${at}: must be ${schema.type}`];
  }
  if (type === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum)
      out.push(`${at}: must be at least ${schema.minimum}`);
  }
  if (type === 'string') {
    if (schema.minLength && value.length < schema.minLength) out.push(`${at}: too short`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      out.push(`${at}: "${value}" doesn't match ${schema.pattern}`);
    }
  }
  if (type === 'array') {
    if (schema.minItems && value.length < schema.minItems)
      out.push(`${at}: needs at least ${schema.minItems}`);
    if (schema.items)
      value.forEach((v, i) => out.push(...schemaErrors(v, schema.items, root, `${path}[${i}]`)));
  }
  if (type === 'object') {
    for (const key of schema.required ?? []) if (!(key in value)) out.push(`${at}: missing ${key}`);
    for (const [key, v] of Object.entries(value)) {
      const sub = schema.properties?.[key];
      if (sub) out.push(...schemaErrors(v, sub, root, path ? `${path}.${key}` : key));
      else if (schema.additionalProperties === false) out.push(`${at}: unknown key ${key}`);
      else if (typeof schema.additionalProperties === 'object')
        out.push(
          ...schemaErrors(v, schema.additionalProperties, root, path ? `${path}.${key}` : key)
        );
    }
  }
  return out;
}

const def = (schema, name) => ({ $ref: `#/$defs/${name}` });
const EPSILON = 1e-9;
const sumsToOne = (values) => Math.abs(values.reduce((a, b) => a + b, 0) - 1) < EPSILON;
const duplicates = (ids) => ids.filter((id, i) => ids.indexOf(id) !== i);

/** Structure: shape, then unique ids, a period of at least 12 months, valid cost lines. */
export function lintStructure(structure, schema) {
  const errors = schemaErrors(structure, def(schema, 'structure'), schema);
  if (errors.length) return errors;
  const { start, end } = structure.period;
  if (monthOffset(start, end) < 11) errors.push('period: must cover at least 12 months');
  const channels = structure.channels.map((c) => c.id);
  const steps = structure.funnel.steps.map((s) => s.id);
  for (const id of duplicates(channels)) errors.push(`channels: ${id} appears twice`);
  for (const id of duplicates(steps)) errors.push(`funnel.steps: ${id} appears twice`);
  if (steps.at(-1) !== 'paid') errors.push('funnel.steps: the last step must be paid');
  const lines = structure.cost_lines ?? [];
  for (const id of duplicates(lines.map((l) => l.id)))
    errors.push(`cost_lines: ${id} appears twice`);
  for (const line of lines) {
    const where = `cost_lines.${line.id}`;
    if (line.channel !== 'shared' && !channels.includes(line.channel)) {
      errors.push(`${where}: no channel ${line.channel}`);
    }
    if (line.channel === 'shared' && line.category !== 'cogs' && !line.allocation) {
      errors.push(`${where}: a shared line needs an allocation`);
    }
    if (line.channel !== 'shared' && line.allocation) {
      errors.push(`${where}: only a shared line has an allocation`);
    }
    if (line.allocation?.type === 'fixed') {
      const shares = line.allocation.shares;
      for (const id of Object.keys(shares)) {
        if (!channels.includes(id)) errors.push(`${where}: no channel ${id} to share with`);
      }
      if (!Object.values(shares).every((v) => typeof v === 'number' && v >= 0)) {
        errors.push(`${where}: shares must be numbers from 0`);
      } else if (!sumsToOne(Object.values(shares))) {
        errors.push(`${where}: shares must add up to 100%`);
      }
    }
  }
  return errors;
}

/** Assumptions against their structure: every channel, input, rate, lag and series length. */
export function lintAssumptions(assumptions, structure, schema) {
  const errors = schemaErrors(assumptions, def(schema, 'assumptions'), schema);
  if (errors.length) return errors;
  const n = monthsBetween(structure.period.start, structure.period.end).length;
  const steps = structure.funnel.steps.map((s) => s.id);
  const series = (value, where) => {
    const shape = schemaErrors(value, def(schema, 'series'), schema, where);
    if (shape.length) return errors.push(...shape);
    if (Array.isArray(value) && value.length !== n) {
      errors.push(`${where}: has ${value.length} months, the period has ${n}`);
    }
  };
  for (const [key, value] of Object.entries(assumptions.global)) series(value, `global.${key}`);
  for (const id of Object.keys(assumptions.channels)) {
    if (!structure.channels.some((c) => c.id === id)) errors.push(`channels: no channel ${id}`);
  }
  for (const ch of structure.channels) {
    const a = assumptions.channels[ch.id];
    const where = `channels.${ch.id}`;
    if (!a) {
      errors.push(`${where}: missing`);
      continue;
    }
    errors.push(...schemaErrors(a, def(schema, 'channel_assumptions'), schema, where));
    for (const input of DRIVERS[ch.driver].inputs) {
      if (a.inputs?.[input] === undefined) errors.push(`${where}.inputs: missing ${input}`);
      else series(a.inputs[input], `${where}.inputs.${input}`);
    }
    for (const step of steps.slice(1)) {
      if (a.rates?.[step] === undefined) errors.push(`${where}.rates: missing ${step}`);
      else series(a.rates[step], `${where}.rates.${step}`);
    }
    for (const [step, curve] of Object.entries(a.lags ?? {})) {
      if (!steps.slice(1).includes(step)) errors.push(`${where}.lags: no step ${step}`);
      else if (!Array.isArray(curve) || !curve.every((v) => typeof v === 'number' && v >= 0)) {
        errors.push(`${where}.lags.${step}: must be a list of shares from 0`);
      } else if (!sumsToOne(curve)) errors.push(`${where}.lags.${step}: must add up to 100%`);
    }
    for (const key of ['churn', 'arpu_new'])
      if (a[key] !== undefined) series(a[key], `${where}.${key}`);
  }
  const lines = (structure.cost_lines ?? []).map((l) => l.id);
  for (const [id, value] of Object.entries(assumptions.costs ?? {})) {
    if (!lines.includes(id)) errors.push(`costs: no cost line ${id}`);
    else series(value, `costs.${id}`);
  }
  return errors;
}

/** The driver paths an initiative may target in this structure. */
export function driverPaths(structure) {
  const steps = structure.funnel.steps.map((s) => s.id);
  const paths = [
    'churn',
    'arpu_new',
    'expansion_rate',
    'contraction_rate',
    'cogs_pct',
    'cogs_per_paid',
  ].map((key) => `global.${key}`);
  for (const ch of structure.channels) {
    for (const input of DRIVERS[ch.driver].inputs) paths.push(`channels.${ch.id}.inputs.${input}`);
    for (const step of steps.slice(1)) paths.push(`channels.${ch.id}.rates.${step}`);
    if (structure.attribution?.first_touch) {
      paths.push(`channels.${ch.id}.churn`, `channels.${ch.id}.arpu_new`);
    }
  }
  return paths;
}

/** An initiative: shape, a driver that exists, `from` only on an absolute change. */
export function lintInitiative(initiative, structure, schema) {
  const errors = schemaErrors(initiative, def(schema, 'initiative'), schema);
  if (errors.length) return errors;
  if (!driverPaths(structure).includes(initiative.driver)) {
    errors.push(`driver: ${initiative.driver} is not a driver of this model`);
  }
  if (initiative.change.type === 'relative' && 'from' in initiative.change) {
    errors.push('change.from: only an absolute change has a from value');
  }
  if (initiative.change.type === 'relative' && initiative.change.value <= -1) {
    errors.push('change.value: a relative change must be above -100%');
  }
  return errors;
}

/** Any other document, by its $defs name: shape only. */
export function lintDocument(value, name, schema) {
  return schemaErrors(value, def(schema, name), schema);
}
