#!/usr/bin/env node
/**
 * Assembles assets/builder.html, the builder app, from builder/: the page shell, the styles,
 * the app script, and what it needs inlined so the file makes no request of its own:
 * core.mjs (the same rules utm.mjs applies), the GA4, ISO and ad-platform data, the Inter
 * font as base64, and the Arhaty logo.
 *
 *   node scripts/build-builder.mjs           write assets/builder.html
 *   node scripts/build-builder.mjs --check   exit 1 if assets/builder.html is out of date
 *
 * The committed builder.html is what the skills copy; test/builder.test.mjs fails when it
 * no longer matches its sources.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARHATY_URL } from './lib/render.mjs';

const PLUGIN = fileURLToPath(new URL('../', import.meta.url));
const read = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');
export const OUT = join(PLUGIN, 'assets', 'builder.html');

/** JSON safe inside a <script>: no '</' can close it. */
const json = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

export function assemble() {
  const core = read('scripts', 'lib', 'core.mjs').replace(/^export /gm, '');
  if (/<\/script/i.test(core)) throw new Error('core.mjs contains </script');
  const app = read('builder', 'app.js');
  if (/<\/script/i.test(app)) throw new Error('app.js contains </script');
  const iso = JSON.parse(read('data', 'iso.json'));
  const font = readFileSync(
    join(PLUGIN, 'assets', 'fonts', 'inter-latin-wght-normal.woff2')
  ).toString('base64');
  const logo = read('assets', 'arhaty-logo.svg').trim();
  const script = [
    `const ARHATY_URL = ${json(ARHATY_URL)};`,
    `const LOGO_SVG = ${json(logo)};`,
    `const GA4 = ${read('data', 'ga4-channels.json').trim().replace(/</g, '\\u003c')};`,
    `const ISO = ${json({ country: iso.country, language: iso.language })};`,
    `const PLATFORMS = ${read('data', 'ad-platforms.json').trim().replace(/</g, '\\u003c')};`,
    core,
    app,
  ].join('\n');
  const fontFace = `@font-face { font-family: Inter; font-style: normal; font-weight: 100 900; font-display: swap; src: url(data:font/woff2;base64,${font}) format('woff2'); }`;
  const swap = (text, marker, value) => {
    if (!text.includes(marker)) throw new Error(`page.html has no ${marker}`);
    return text.replace(marker, () => value);
  };
  let page = read('builder', 'page.html');
  page = swap(page, '/*{{FONT}}*/', fontFace);
  page = swap(page, '/*{{STYLE}}*/', read('builder', 'style.css'));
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
      process.stderr.write(
        'assets/builder.html is out of date: run node scripts/build-builder.mjs\n'
      );
      process.exitCode = 1;
    }
  } else {
    writeFileSync(OUT, html);
    process.stdout.write(`wrote ${OUT} (${html.length} bytes)\n`);
  }
}
