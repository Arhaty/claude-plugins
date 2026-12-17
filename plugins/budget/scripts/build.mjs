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

/** Where "Made by Arhaty" links, tagged so the visit is counted as coming from the plugin. */
export const ARHATY_URL =
  'https://arhaty.com/claude-plugins/budget?utm_source=claude&utm_medium=referral&utm_campaign=claude_plugins&utm_content=budget_dashboard';

/** JSON safe inside a <script>: no '</' can close it. */
const json = (value, space) => JSON.stringify(value, null, space).replace(/</g, '\\u003c');

export function assemble() {
  const engine = read('scripts', 'lib', 'engine.mjs').replace(/^export /gm, '');
  const actuals = read('scripts', 'lib', 'actuals.mjs').replace(/^export /gm, '');
  const store = read('dashboard', 'store.js');
  const app = read('dashboard', 'app.js');
  for (const [name, text] of [
    ['engine.mjs', engine],
    ['actuals.mjs', actuals],
    ['store.js', store],
    ['app.js', app],
  ]) {
    if (/<\/script/i.test(text)) throw new Error(`${name} contains </script`);
  }
  const sample = JSON.parse(read('dashboard', 'sample.json'));
  const logo = read('assets', 'arhaty-logo.svg').trim();
  const script = [
    engine,
    actuals,
    // Indented: the directory reads the page as source, and one 11 KB line reads as minified.
    `const SAMPLE = ${json(sample, 2)};`,
    `const ARHATY_URL = ${json(ARHATY_URL)};`,
    `const LOGO_SVG = ${json(logo)};`,
    store,
    app,
  ].join('\n');
  const font = readFileSync(
    join(PLUGIN, 'assets', 'fonts', 'inter-latin-wght-normal.woff2')
  ).toString('base64');
  const fontFace = `@font-face { font-family: Inter; font-style: normal; font-weight: 100 900; font-display: swap; src: url(data:font/woff2;base64,${font}) format('woff2'); }`;
  const swap = (text, marker, value) => {
    if (!text.includes(marker)) throw new Error(`page.html has no ${marker}`);
    return text.replace(marker, () => value);
  };
  let page = read('dashboard', 'page.html');
  page = swap(page, '/*{{FONT}}*/', fontFace);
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
