/**
 * The convention schema, every preset, lint-convention's contradictions, and the data files
 * the rules rely on.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lintConvention, schemaErrors } from '../scripts/lib/core.mjs';
import { renderConvention } from '../scripts/lib/render.mjs';
import { clone, ga4, iso, PRESETS, preset, schema } from './helpers.mjs';

describe('every preset', () => {
  for (const name of PRESETS) {
    it(`${name} passes the schema and lint`, () => {
      const c = preset(name);
      assert.deepEqual(schemaErrors(c, schema), []);
      const lint = lintConvention(c, { schema, ga4 });
      assert.deepEqual(lint.errors, []);
      assert.equal(c.campaign.preset, name);
    });
  }

  it('presets differ in segment count, so old names can be told from new ones', () => {
    const counts = PRESETS.filter((n) => n !== 'key_value').map(
      (n) => preset(n).campaign.segments.length
    );
    assert.equal(new Set(counts).size, counts.length);
  });

  it('every preset example is a valid name for its own preset', async () => {
    const { validate } = await import('../scripts/lib/core.mjs');
    for (const name of PRESETS) {
      const c = preset(name);
      const r = validate(
        c,
        { channel: 'newsletter', campaign: c.campaign.example, content: 'hero' },
        { ga4, iso }
      );
      assert.deepEqual(r.errors, [], name);
    }
  });
});

describe('the schema refuses', () => {
  const cases = {
    'a missing version': (c) => delete c.version,
    'a second version': (c) => (c.version = 2),
    'an uppercase medium': (c) => (c.mediums[0].id = 'CPC'),
    'an unknown key': (c) => (c.extra = true),
    'a GA4 channel that does not exist': (c) => (c.mediums[0].ga4 = 'Paid Magic'),
    'a separator other than -': (c) => (c.campaign.separator_between = '_'),
    'a placeholder other than xx': (c) => (c.campaign.placeholder = 'none'),
    'a source rule with two shapes': (c) =>
      (c.channels[0].channels[0].source = { fixed: 'google', any: true }),
    'a domain with a scheme': (c) => (c.domains = ['https://example.com']),
  };
  for (const [name, change] of Object.entries(cases)) {
    it(name, () => {
      const c = clone(preset('geo_lang'));
      change(c);
      assert.notDeepEqual(schemaErrors(c, schema), []);
    });
  }
});

describe('lint-convention finds contradictions', () => {
  const lint = (change) => {
    const c = clone(preset('geo_lang'));
    change(c);
    return lintConvention(c, { schema, ga4 });
  };
  it('a source paired with a medium missing from the list', () => {
    const r = lint((c) => c.sources[0].mediums.push('telegram'));
    assert.ok(r.errors.some((e) => e.includes('"telegram", which is not on the mediums list')));
  });
  it('duplicate IDs', () => {
    const r = lint((c) => c.channels[0].channels.push(clone(c.channels[0].channels[0])));
    assert.ok(r.errors.some((e) => e.includes('Channel "google_search" is listed twice')));
  });
  it('a channel whose fixed source does not pair with its medium', () => {
    const r = lint((c) => (c.channels[2].channels[0].source = { fixed: 'google' }));
    assert.ok(r.errors.some((e) => e.includes('pairs source "google" with medium "email"')));
  });
  it('a closed segment with no values, and a segment listing its own placeholder', () => {
    const r = lint((c) => {
      c.campaign.segments[1] = { name: 'lang', type: 'closed', values: [] };
      c.campaign.segments[0].values = ['global', 'de'];
    });
    assert.ok(r.errors.some((e) => e.includes('closed but lists no values')));
    assert.ok(r.errors.some((e) => e.includes('placeholder')));
  });
  it('a bad term pattern', () => {
    const r = lint((c) => (c.channels[1].channels[0].term.pattern = '(['));
    assert.ok(r.errors.some((e) => e.includes('not a valid regular expression')));
  });
  it('warns when a channel lands in a different GA4 channel than its medium says', () => {
    const r = lint(
      (c) =>
        c.sources.push({ id: 'unknown_net', mediums: ['paid_social'] }) &&
        (c.channels[1].channels[2].source = { fixed: 'unknown_net' })
    );
    assert.ok(r.warnings.some((w) => w.includes('lands in Paid Other')));
  });
});

describe('CONVENTION.md', () => {
  it('escapes backslashes and pipes in table cells', () => {
    const c = clone(preset('geo_lang'));
    c.channels[0].channels[0].name = 'Search \\ ads | brand';
    assert.ok(renderConvention(c).includes('Search \\\\ ads \\| brand'));
  });
  it("has no link to Arhaty: the file is the team's own document", () => {
    const md = renderConvention(preset('geo_lang'));
    assert.doesNotMatch(md, /arhaty/i);
    assert.match(md, /Pattern: `country-lang-campaign-date`/);
    assert.match(md, /Who approves: Marketing operations/);
  });
});

describe('data files', () => {
  it('ISO 3166-1 alpha-2 has the 249 assigned codes, lowercase', () => {
    assert.equal(iso.country.length, 249);
    for (const code of ['de', 'ch', 'it', 'us', 'gb', 'jp'])
      assert.ok(iso.country.includes(code), code);
    assert.ok(!iso.country.includes('uk'));
    assert.ok(iso.country.every((c) => /^[a-z]{2}$/.test(c)));
  });
  it('ISO 639-1 has 183 codes, lowercase', () => {
    assert.equal(iso.language.length, 183);
    for (const code of ['de', 'en', 'it', 'fr', 'rm']) assert.ok(iso.language.includes(code), code);
    assert.ok(iso.language.every((c) => /^[a-z]{2}$/.test(c)));
  });
  it('the GA4 data names its source and the date it was checked', () => {
    assert.equal(ga4._source.rules, 'https://support.google.com/analytics/answer/9756891');
    assert.match(ga4._source.checked, /^\d{4}-\d{2}-\d{2}$/);
    const total = Object.values(ga4.source_categories).reduce((n, l) => n + l.length, 0);
    assert.equal(total, 819);
  });
});
