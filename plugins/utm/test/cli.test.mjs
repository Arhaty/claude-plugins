/**
 * utm.mjs as the skills run it: JSON in, JSON out, exit codes, and the one command that
 * writes links.csv refusing to write a link with errors.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { parseCsv } from '../scripts/lib/core.mjs';
import { DATA_START, fillBuilder, run } from '../scripts/utm.mjs';
import { PLUGIN } from './helpers.mjs';

const SCRIPT = join(PLUGIN, 'scripts', 'utm.mjs');
const dir = mkdtempSync(join(tmpdir(), 'utm-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const convention = join(dir, 'convention.json');
copyFileSync(join(PLUGIN, 'presets', 'geo_lang.json'), convention);
const links = join(dir, 'links.csv');

const story = {
  channel: 'meta_ads',
  source: 'instagram',
  segments: { country: 'de', lang: 'de', campaign: 'spring_sale', date: '2026_03' },
  content: 'story',
  description: 'Instagram story, spring sale, Germany',
};
const now = () => new Date('2026-03-02T10:00:00Z');

describe('utm.mjs', () => {
  it('validate: exit 0 and a URL for a good link', () => {
    const out = execFileSync(
      'node',
      [SCRIPT, 'validate', '--convention', convention, '--json', JSON.stringify(story)],
      { encoding: 'utf8' }
    );
    const result = JSON.parse(out);
    assert.equal(result.ok, true);
    assert.match(result.url, /utm_campaign=de-de-spring_sale-2026_03/);
  });

  it('validate: exit 1 with the errors for a bad link', () => {
    const r = spawnSync('node', [SCRIPT, 'validate', '--convention', convention], {
      input: JSON.stringify({ ...story, source: 'myspace' }),
      encoding: 'utf8',
    });
    assert.equal(r.status, 1);
    assert.equal(JSON.parse(r.stdout).errors[0].field, 'source');
  });

  it('exit 2 on bad usage', () => {
    for (const args of [
      ['nope'],
      ['validate', '--json', '{}'],
      ['validate', '--convention', convention, '--json', '{not json'],
    ]) {
      const r = spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
      assert.equal(r.status, 2, args.join(' '));
      assert.match(r.stderr, /^utm: /);
    }
  });

  it('channel: the GA4 default channel', () => {
    assert.deepEqual(run(['channel', '--json', '{"source":"newsletter","medium":"email"}']).out, {
      channel: 'Email',
    });
  });

  it('build: the URL without validating', () => {
    const { out } = run([
      'build',
      '--json',
      JSON.stringify({ destination: 'https://example.com/#x', utm_source: 'a', utm_medium: 'b' }),
    ]);
    assert.equal(out.url, 'https://example.com/?utm_source=a&utm_medium=b#x');
  });

  it('lint-convention: exit 0 on a preset, 1 on a broken convention', () => {
    assert.equal(run(['lint-convention', '--convention', convention]).code, 0);
    const broken = join(dir, 'broken.json');
    writeFileSync(broken, JSON.stringify({ version: 1 }));
    const r = run(['lint-convention', '--convention', broken]);
    assert.equal(r.code, 1);
    assert.ok(r.out.errors.some((e) => e.includes('missing domains')));
  });

  it('template: the platform template for a paid channel', () => {
    const { out } = run(['template', '--convention', convention, '--json', JSON.stringify(story)]);
    assert.equal(out.template.platform, 'Meta Ads');
  });

  it('append --dry-run: prints the row for the artifact and writes nothing', () => {
    const stored = join(dir, 'stored.json');
    writeFileSync(
      stored,
      [
        { id: 'lnk_0004', data: { id: 'lnk_0004', channel: 'newsletter', campaign: 'x' } },
        { id: 'lnk_0002', data: { channel: 'newsletter', campaign: 'y' } },
      ]
        .map((d) => JSON.stringify(d))
        .join('\n')
    );
    const r = run(
      [
        'append',
        '--convention',
        convention,
        '--links',
        stored,
        '--dry-run',
        '--json',
        JSON.stringify(story),
      ],
      { now }
    );
    assert.equal(r.code, 0);
    assert.equal(r.out.saved, false);
    assert.equal(r.out.row.id, 'lnk_0005');
    assert.match(r.out.row.url, /utm_campaign=de-de-spring_sale-2026_03/);
    assert.equal(readFileSync(stored, 'utf8').split('\n').length, 2);
  });

  it('reads stored links from a JSON array of rows as well as from CSV', () => {
    const stored = join(dir, 'rows.json');
    writeFileSync(stored, JSON.stringify([{ id: 'lnk_0009', channel: 'newsletter' }]));
    const r = run(
      [
        'append',
        '--convention',
        convention,
        '--links',
        stored,
        '--dry-run',
        '--json',
        JSON.stringify(story),
      ],
      { now }
    );
    assert.equal(r.out.row.id, 'lnk_0010');
  });

  it('append --dry-run still refuses a link with errors', () => {
    const r = run(
      [
        'append',
        '--convention',
        convention,
        '--links',
        links,
        '--dry-run',
        '--json',
        JSON.stringify({ ...story, channel: 'instagram_organic', content: 'banner' }),
      ],
      { now }
    );
    assert.equal(r.code, 1);
    assert.equal(existsSync(links), false);
  });

  it('append: refuses a link with errors and writes nothing', () => {
    const r = run(
      [
        'append',
        '--convention',
        convention,
        '--links',
        links,
        '--json',
        JSON.stringify({
          ...story,
          content: '',
          channel: 'instagram_organic',
          segments: { ...story.segments, country: 'zy' },
        }),
      ],
      { now }
    );
    assert.equal(r.code, 1);
    assert.equal(r.out.saved, false);
    assert.equal(existsSync(links), false);
  });

  it('append: writes a row with an id, the date and the URL', () => {
    const r = run(
      ['append', '--convention', convention, '--links', links, '--json', JSON.stringify(story)],
      { now }
    );
    assert.equal(r.code, 0);
    const rows = parseCsv(readFileSync(links, 'utf8'));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, 'lnk_0001');
    assert.equal(rows[0].created, '2026-03-02');
    assert.equal(rows[0].status, 'active');
    assert.equal(rows[0].description, 'Instagram story, spring sale, Germany');
    assert.match(rows[0].url, /^https:\/\/www\.example\.com\/\?utm_source=instagram/);
  });

  it('append: the next row gets the next id, and utm_id when the convention turns it on', () => {
    const c = JSON.parse(readFileSync(convention, 'utf8'));
    c.utm_id = { enabled: true, prefix: 'ln_' };
    const withId = join(dir, 'with-id.json');
    writeFileSync(withId, JSON.stringify(c));
    run(
      [
        'append',
        '--convention',
        withId,
        '--links',
        links,
        '--json',
        JSON.stringify({ ...story, based_on: 'lnk_0001' }),
      ],
      { now }
    );
    const rows = parseCsv(readFileSync(links, 'utf8'));
    assert.equal(rows[1].id, 'ln_0002');
    assert.match(rows[1].url, /utm_id=ln_0002$/);
    assert.equal(rows[1].based_on, 'lnk_0001');
  });

  it('render: writes CONVENTION.md', () => {
    const out = join(dir, 'CONVENTION.md');
    run(['render', '--convention', convention, '--out', out]);
    assert.match(readFileSync(out, 'utf8'), /^# Fernhill tracking links/);
  });

  it('builder: puts the convention and links in the page, with < escaped', () => {
    const out = join(dir, 'builder.html');
    run(['builder', '--convention', convention, '--links', links, '--out', out]);
    const html = readFileSync(out, 'utf8');
    const at = html.indexOf(DATA_START) + DATA_START.length;
    const data = JSON.parse(html.slice(at, html.indexOf('</script>', at)));
    assert.equal(data.convention.brand, 'Fernhill');
    assert.equal(data.links.length, 2);
    const filled = fillBuilder(
      `${DATA_START}{}</script>`,
      { brand: '</script><script>alert(1)</script>' },
      []
    );
    assert.equal(filled.match(/<\/script>/g).length, 1);
  });
});
