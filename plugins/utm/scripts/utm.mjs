#!/usr/bin/env node
/**
 * The deterministic core of the utm plugin. JSON in, JSON out.
 *
 *   node utm.mjs validate        --convention <file> [--links <csv>] [--input <json>]
 *   node utm.mjs build           [--input <json>]
 *   node utm.mjs channel         [--input <json>]
 *   node utm.mjs lint-convention --convention <file>
 *   node utm.mjs template        --convention <file> [--input <json>]
 *   node utm.mjs append          --convention <file> --links <csv|json> [--dry-run] [--input <json>]
 *   node utm.mjs render          --convention <file> [--out <md>]
 *   node utm.mjs builder         --convention <file> [--links <csv>] --out <html>
 *
 * The JSON input comes from --json '<json>', --input <file>, or stdin, in that order.
 *
 * validate   a proposed link { channel, source?, medium?, campaign | segments, content?, term?,
 *            destination?, placement? } -> { ok, errors[], warnings[], new[], values, url, ga4 }
 * build      { destination, utm_source, utm_medium, ... } -> { url }. Does not validate.
 * channel    { source, medium, campaign? } -> { channel }: the GA4 default channel.
 * lint-convention   -> { ok, errors[], warnings[] }: schema errors and contradictions.
 * template   { channel, ...as validate } -> the ad platform's URL parameter template.
 * append     a link that validates -> adds one row to links.csv and prints it. Refuses, writing
 *            nothing, when the link has errors. The only command that writes links.csv. With
 *            --dry-run it prints the row and writes nothing: the row to store in the builder
 *            artifact. --links takes links.csv or a JSON file of the artifact's stored links.
 * render     prints CONVENTION.md for the convention, or writes it to --out.
 * builder    writes the builder app with the convention and links in it.
 *
 * Exit codes: 0 ok, 1 the input broke a rule (validate, lint-convention, append), 2 bad usage.
 */

import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildUrl,
  findChannel,
  ga4Channel,
  lintConvention,
  nextId,
  parseCsv,
  platformTemplate,
  toCsv,
  validate,
} from './lib/core.mjs';
import { renderConvention } from './lib/render.mjs';

const PLUGIN = fileURLToPath(new URL('../', import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

export const data = () => ({
  ga4: readJson(join(PLUGIN, 'data', 'ga4-channels.json')),
  iso: readJson(join(PLUGIN, 'data', 'iso.json')),
  platforms: readJson(join(PLUGIN, 'data', 'ad-platforms.json')),
  schema: readJson(join(PLUGIN, 'schemas', 'convention.schema.json')),
});

class Usage extends Error {}
const BOOLEAN_FLAGS = new Set(['--dry-run']);

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    if (!flag.startsWith('--')) throw new Usage(`unexpected argument: ${flag}`);
    if (BOOLEAN_FLAGS.has(flag)) {
      opts[flag.slice(2)] = true;
      continue;
    }
    const value = rest[i + 1];
    if (value === undefined || (value.startsWith('--') && flag !== '--json')) {
      throw new Usage(`${flag} needs a value`);
    }
    opts[flag.slice(2)] = value;
    i++;
  }
  return { command, opts };
}

function need(opts, key) {
  if (!opts[key]) throw new Usage(`--${key} is required`);
  return opts[key];
}

function readInput(opts) {
  const text =
    opts.json ?? (opts.input ? readFileSync(opts.input, 'utf8') : readFileSync(0, 'utf8'));
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Usage(`the input is not JSON: ${e.message}`);
  }
}

/**
 * Saved links from links.csv, or from a JSON file of the builder artifact's stored links: an
 * array or one object per line, each a row or a stored document { id, data }.
 */
export function readLinks(path) {
  if (!path || !existsSync(path)) return [];
  const text = readFileSync(path, 'utf8');
  const start = text.trimStart()[0];
  if (start !== '[' && start !== '{') return parseCsv(text);
  const items =
    start === '['
      ? JSON.parse(text)
      : text
          .split(/\r?\n/)
          .filter((line) => line.trim())
          .map((line) => JSON.parse(line));
  return items.map((item) =>
    item && typeof item.data === 'object' ? { ...item.data, id: item.id ?? item.data.id } : item
  );
}

function writeAtomic(path, text) {
  const tmp = join(dirname(path), `.${Date.now()}.utm.tmp`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/** Run one command. Returns { code, out } so tests can call it without a process. */
export function run(argv, { now = () => new Date() } = {}) {
  const { command, opts } = parseArgs(argv);
  const d = data();
  switch (command) {
    case 'validate': {
      const convention = readJson(need(opts, 'convention'));
      const result = validate(convention, readInput(opts), {
        links: readLinks(opts.links),
        ga4: d.ga4,
        iso: d.iso,
      });
      return { code: result.ok ? 0 : 1, out: result };
    }
    case 'build': {
      const input = readInput(opts);
      if (!input.destination) throw new Usage('destination is required');
      return { code: 0, out: { url: buildUrl(input.destination, input) } };
    }
    case 'channel': {
      const input = readInput(opts);
      return { code: 0, out: { channel: ga4Channel(input, d.ga4) } };
    }
    case 'lint-convention': {
      const result = lintConvention(readJson(need(opts, 'convention')), d);
      return { code: result.ok ? 0 : 1, out: result };
    }
    case 'template': {
      const convention = readJson(need(opts, 'convention'));
      const input = readInput(opts);
      const result = validate(convention, input, { ga4: d.ga4, iso: d.iso });
      const channel = findChannel(convention, input.channel);
      return {
        code: 0,
        out: {
          template: platformTemplate(channel, result.values, d.platforms),
          errors: result.errors,
        },
      };
    }
    case 'append': {
      const convention = readJson(need(opts, 'convention'));
      const linksPath = need(opts, 'links');
      const links = readLinks(linksPath);
      const input = readInput(opts);
      const id = nextId(links, convention.utm_id?.prefix ?? 'lnk_');
      const proposal = convention.utm_id?.enabled ? { ...input, utm_id: id } : input;
      const result = validate(convention, proposal, { links, ga4: d.ga4, iso: d.iso });
      if (!result.ok) return { code: 1, out: { saved: false, errors: result.errors } };
      const row = {
        id,
        created: now().toISOString().slice(0, 10),
        status: 'active',
        description: String(input.description ?? '')
          .replace(/[\r\n]+/g, ' ')
          .trim(),
        channel: input.channel,
        ...result.values,
        url: result.url,
        based_on: input.based_on ?? '',
      };
      if (opts['dry-run']) return { code: 0, out: { saved: false, row } };
      writeAtomic(linksPath, toCsv([...links, row]));
      return { code: 0, out: { saved: true, row } };
    }
    case 'render': {
      const markdown = renderConvention(readJson(need(opts, 'convention')));
      if (!opts.out) return { code: 0, out: markdown, text: true };
      writeAtomic(opts.out, markdown);
      return { code: 0, out: { written: opts.out } };
    }
    case 'builder': {
      const convention = readJson(need(opts, 'convention'));
      const template = readFileSync(join(PLUGIN, 'assets', 'builder.html'), 'utf8');
      const html = fillBuilder(template, convention, readLinks(opts.links));
      writeAtomic(need(opts, 'out'), html);
      return { code: 0, out: { written: opts.out } };
    }
    default:
      throw new Usage(`unknown command: ${command ?? '(none)'}`);
  }
}

export const DATA_START = '<script type="application/json" id="utm-data">';
const DATA_END = '</script>';

/** Put the convention and links into the builder page's data block. */
export function fillBuilder(template, convention, links) {
  const at = template.indexOf(DATA_START);
  if (at === -1) throw new Error('the builder page has no utm-data block');
  const end = template.indexOf(DATA_END, at);
  const json = JSON.stringify({ convention, links }).replace(/</g, '\\u003c');
  return template.slice(0, at + DATA_START.length) + json + template.slice(end);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { code, out, text } = run(process.argv.slice(2));
    process.stdout.write(text ? out : `${JSON.stringify(out, null, 2)}\n`);
    process.exitCode = code;
  } catch (e) {
    process.stderr.write(`utm: ${e.message}\n`);
    process.exitCode = e instanceof Usage ? 2 : 1;
  }
}
