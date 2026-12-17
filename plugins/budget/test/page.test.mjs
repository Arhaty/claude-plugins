/**
 * The dashboard page: up to date with its sources, small enough for the plugin directory,
 * self-contained, and running the same engine the tests run.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { ARHATY_URL, assemble } from '../scripts/build.mjs';
import {
  lintAssumptions,
  lintDocument,
  lintInitiative,
  lintStructure,
} from '../scripts/lib/schema.mjs';
import { PLUGIN, schema } from './helpers.mjs';

const html = readFileSync(join(PLUGIN, 'assets', 'dashboard.html'), 'utf8');
// The page's one inline script, by position: this reads the page we build, it filters nothing.
const open = html.indexOf('<script>');
const close = html.lastIndexOf('</script>');
const script = html.slice(open + '<script>'.length, close);

describe('dashboard.html', () => {
  it('has exactly one script element, inline', () => {
    assert.equal(html.split('<script').length - 1, 1);
    assert.ok(open > 0 && close > open);
  });

  it('matches its sources: run node scripts/build.mjs after a change', () => {
    assert.ok(assemble() === html, 'assets/dashboard.html is out of date');
  });

  it('stays under the directory’s 256 KiB limit for a text file', () => {
    assert.ok(Buffer.byteLength(html) < 256 * 1024, `${Buffer.byteLength(html)} bytes`);
  });

  it('contains the engine verbatim, so the page runs the tested maths', () => {
    const engine = readFileSync(join(PLUGIN, 'scripts', 'lib', 'engine.mjs'), 'utf8');
    assert.ok(script.includes(engine.replace(/^export /gm, '')));
  });

  it('contains the actuals module verbatim, so refresh and CSV run the tested code', () => {
    const actuals = readFileSync(join(PLUGIN, 'scripts', 'lib', 'actuals.mjs'), 'utf8');
    assert.ok(script.includes(actuals.replace(/^export /gm, '')));
  });

  it('loads nothing from another host', () => {
    assert.doesNotMatch(html, /<script[^>]+src=/i);
    assert.doesNotMatch(html, /<link[^>]+href=/i);
    assert.doesNotMatch(html, /@import|url\(\s*['"]?https?:/i);
    assert.doesNotMatch(script, /\bfetch\(|XMLHttpRequest|WebSocket|\beval\(/);
  });

  it('has a script that parses', () => {
    assert.doesNotThrow(() => new Function(script));
  });

  it('has a title and a search description', () => {
    assert.match(html, /<title>Budget<\/title>/);
    assert.match(html, /<meta\s+name="claude:search"/);
  });

  it('follows the Arhaty look: one light theme, Inter inlined, the ochre accent', () => {
    assert.doesNotMatch(html, /light-dark\(|prefers-color-scheme|data-theme/);
    assert.match(html, /color-scheme: light;/);
    assert.match(html, /@font-face \{ font-family: Inter;[^}]*url\(data:font\/woff2;base64,/);
    assert.match(html, /--accent: #8f5a00;/);
  });

  it('signs the page "Made by Arhaty", linking with the plugin’s campaign tags', () => {
    assert.match(html, /Made by Arhaty/);
    assert.ok(script.includes(JSON.stringify(ARHATY_URL)));
    assert.match(
      ARHATY_URL,
      /^https:\/\/arhaty\.com\/.*utm_source=claude&utm_medium=referral&utm_campaign=claude_plugins/
    );
    const logo = readFileSync(join(PLUGIN, 'assets', 'arhaty-logo.svg'), 'utf8').trim();
    assert.ok(script.includes(JSON.stringify(logo).replace(/</g, '\\u003c')));
  });

  it('routes on no hash claude.ai reserves', () => {
    const hashes = [...html.matchAll(/href="#([a-z-]+)"/g)].map((m) => m[1]);
    for (const reserved of ['settings', 'sidebar', 'customize', 'upgrade', 'downloads']) {
      assert.ok(!hashes.includes(reserved), reserved);
    }
  });
});

describe('the sample model', () => {
  const sample = JSON.parse(readFileSync(join(PLUGIN, 'dashboard', 'sample.json'), 'utf8'));

  it('is valid against the schema', () => {
    assert.deepEqual(lintStructure(sample.structure, schema), []);
    for (const v of sample.versions) {
      assert.deepEqual(lintDocument(v, 'version', schema), []);
      assert.deepEqual(lintAssumptions(v.assumptions, sample.structure, schema), []);
    }
    for (const x of sample.initiatives) {
      assert.deepEqual(lintInitiative(x, sample.structure, schema), [], x.id);
    }
    for (const s of Object.values(sample.scenarios)) {
      assert.deepEqual(lintDocument(s, 'scenario', schema), []);
    }
    for (const a of Object.values(sample.actuals)) {
      assert.deepEqual(lintDocument(a, 'actuals_month', schema), []);
    }
  });

  it('names no real company: its links use the reserved example domain', () => {
    const links = JSON.stringify(sample).match(/https:\/\/[^"]+/g) ?? [];
    for (const link of links)
      assert.match(link, /^https:\/\/([a-z]+\.)?(linear\.app\/example|example\.com)/);
  });
});
