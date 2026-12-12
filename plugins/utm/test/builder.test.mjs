/**
 * The builder page: up to date with its sources, self-contained (no request of its own), and
 * signed with the Arhaty logo and link.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { assemble } from '../scripts/build-builder.mjs';
import { ARHATY_URL } from '../scripts/lib/render.mjs';
import { PLUGIN } from './helpers.mjs';

const html = readFileSync(join(PLUGIN, 'assets', 'builder.html'), 'utf8');
const logo = readFileSync(join(PLUGIN, 'assets', 'arhaty-logo.svg'), 'utf8');

describe('builder.html', () => {
  it('matches its sources: run node scripts/build-builder.mjs after a change', () => {
    assert.ok(assemble() === html, 'assets/builder.html is out of date');
  });

  it('loads nothing from the network', () => {
    assert.doesNotMatch(html, /<link\b/i);
    assert.doesNotMatch(html, /\bsrc=["']?https?:/i);
    assert.doesNotMatch(html, /url\(\s*['"]?https?:/i);
    assert.doesNotMatch(html, /\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/);
    assert.match(html, /src: url\(data:font\/woff2;base64,/);
  });

  it('embeds the Arhaty logo and links to the tagged page', () => {
    assert.ok(html.includes(JSON.stringify(logo.trim()).replace(/</g, '\\u003c')));
    assert.ok(html.includes(JSON.stringify(ARHATY_URL)));
    assert.match(html, /Made by Arhaty/);
  });

  it('has an empty data block for the skills to fill', () => {
    assert.match(html, /<script type="application\/json" id="utm-data">\s*\{\}\s*<\/script>/);
  });
});

describe('assets', () => {
  it('the logo is the exact one-line SVG', () => {
    assert.equal(logo.split('\n').filter(Boolean).length, 1);
    assert.ok(
      logo.startsWith(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 10 285.9 80" width="100" height="28" role="img" aria-label="Arhaty">'
      )
    );
    assert.doesNotMatch(logo, /https?:\/\/(?!www\.w3\.org)/);
  });

  it('Inter ships with its licence', () => {
    const fonts = readdirSync(join(PLUGIN, 'assets', 'fonts'));
    assert.ok(fonts.includes('OFL.txt'));
    assert.match(
      readFileSync(join(PLUGIN, 'assets', 'fonts', 'OFL.txt'), 'utf8'),
      /SIL Open Font License/
    );
  });
});

describe('copy', () => {
  it('has no em dashes or exclamation marks in the app or the skills', () => {
    const files = [
      join(PLUGIN, 'builder', 'app.js'),
      join(PLUGIN, 'skills', 'link', 'SKILL.md'),
      join(PLUGIN, 'skills', 'setup', 'SKILL.md'),
      join(PLUGIN, 'README.md'),
    ];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      assert.doesNotMatch(text, /—/, `${file} has an em dash`);
    }
    const strings =
      readFileSync(join(PLUGIN, 'builder', 'app.js'), 'utf8').match(/'[^'\n]*'/g) ?? [];
    assert.deepEqual(
      strings.filter((s) => /\w!(\s|')/.test(s)),
      []
    );
  });
});

describe('no network calls in the scripts', () => {
  it('scripts import no network module and call no fetch', () => {
    const dir = join(PLUGIN, 'scripts');
    const sources = [
      ...readdirSync(dir).map((f) => join(dir, f)),
      ...readdirSync(join(dir, 'lib')).map((f) => join(dir, 'lib', f)),
    ].filter((f) => f.endsWith('.mjs'));
    for (const file of sources) {
      const text = readFileSync(file, 'utf8');
      assert.doesNotMatch(text, /node:(http|https|net|tls|dgram|dns)\b|\bfetch\(/, file);
    }
  });
});

describe('icons', () => {
  const app = readFileSync(join(PLUGIN, 'builder', 'app.js'), 'utf8');
  const icons = app.slice(app.indexOf('const ICONS = {'), app.indexOf('function icon('));

  it('the Generate sparkle is solid', () => {
    assert.match(icons, /sparkle: \[\s*\{\s*d: '[^']+',\s*solid: true,?\s*\}/);
  });

  it('the copy icon fills its front sheet and strokes its back sheet', () => {
    assert.match(
      icons,
      /copy: \[\{ d: 'M5\.5 5\.5h7v7h-7z', solid: true \}, \{ d: 'M3\.5 10\.5v-7h7' \}\]/
    );
  });

  it('solid parts are filled with currentColor; the other icons stay outlines', () => {
    assert.match(app, /if \(part\.solid\) path\.setAttribute\('fill', 'currentColor'\)/);
    assert.equal((icons.match(/solid: true/g) ?? []).length, 2);
  });
});
