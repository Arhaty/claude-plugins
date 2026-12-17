#!/usr/bin/env node
/**
 * Assembles assets/dashboard.html from dashboard/: the page shell, the styles, the engine
 * (scripts/lib/engine.mjs, the same maths the tests run), the sample model and the app
 * script. The page makes no request of its own and loads no third-party code.
 *
 *   node scripts/build.mjs           write assets/dashboard.html
 *   node scripts/build.mjs --check   exit 1 if assets/dashboard.html is out of date
 *
 * test/page.test.mjs fails when the committed page no longer matches its sources.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = fileURLToPath(new URL('../', import.meta.url));
const read = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');
export const OUT = join(PLUGIN, 'assets', 'dashboard.html');

/** JSON safe inside a <script>: no '</' can close it. */
const json = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

export function assemble() {
  const engine = read('scripts', 'lib', 'engine.mjs').replace(/^export /gm, '');
  const store = read('dashboard', 'store.js');
  const app = read('dashboard', 'app.js');
  for (const [name, text] of [
    ['engine.mjs', engine],
    ['store.js', store],
    ['app.js', app],
  ]) {
    if (/<\/script/i.test(text)) throw new Error(`${name} contains </script`);
  }
  const sample = JSON.parse(read('dashboard', 'sample.json'));
  const script = [engine, `const SAMPLE = ${json(sample)};`, store, app].join('\n');
  const swap = (text, marker, value) => {
    if (!text.includes(marker)) throw new Error(`page.html has no ${marker}`);
    return text.replace(marker, () => value);
  };
  let page = read('dashboard', 'page.html');
  page = swap(page, '/*{{STYLE}}*/', read('dashboard', 'style.css'));
  page = swap(page, '/*{{SCRIPT}}*/', script);
  return page;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const html = assemble();
  if (process.argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(OUT, 'utf8');
    } catch {}
    if (current !== html) {
      process.stderr.write('assets/dashboard.html is out of date: run node scripts/build.mjs\n');
      process.exitCode = 1;
    }
  } else {
    mkdirSync(join(PLUGIN, 'assets'), { recursive: true });
    writeFileSync(OUT, html);
    process.stdout.write(`wrote ${OUT} (${html.length} bytes)\n`);
  }
}
