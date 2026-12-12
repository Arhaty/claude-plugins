/**
 * `pages`: the pages links usually point to. The schema, lint, the Generate prompt, the
 * destination the builder accepts from Claude, the builder's destination choices and
 * CONVENTION.md. A convention without `pages` behaves as before.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildGeneratePrompt,
  destinationOptions,
  lintConvention,
  ownDestination,
  schemaErrors,
} from '../scripts/lib/core.mjs';
import { renderConvention } from '../scripts/lib/render.mjs';
import { clone, ga4, PLUGIN, preset, schema } from './helpers.mjs';

const GUIDE = 'https://www.example.com/guides/trail-running';
const PRICING = 'https://shop.example.com/pricing';

const withPages = (pages) => ({ ...clone(preset('geo')), pages });
const PAGES = [
  { url: GUIDE, label: 'Trail running guide' },
  { url: PRICING, label: 'Pricing' },
];
const app = readFileSync(join(PLUGIN, 'builder', 'app.js'), 'utf8');

describe('pages: schema', () => {
  it('accepts a list of url and label', () => {
    assert.deepEqual(schemaErrors(withPages(PAGES), schema), []);
    assert.deepEqual(schemaErrors(withPages([]), schema), []);
  });

  it('refuses a page without a label, an empty label or a relative url', () => {
    assert.ok(
      schemaErrors(withPages([{ url: GUIDE }]), schema).some((e) => /missing label/.test(e))
    );
    assert.ok(schemaErrors(withPages([{ url: GUIDE, label: '' }]), schema).length);
    assert.ok(schemaErrors(withPages([{ url: '/guides/x', label: 'Guide' }]), schema).length);
  });

  it('refuses unknown keys and a non-array', () => {
    assert.ok(
      schemaErrors(withPages([{ url: GUIDE, label: 'Guide', path: '/x' }]), schema).some((e) =>
        /unknown key path/.test(e)
      )
    );
    assert.ok(schemaErrors(withPages({ url: GUIDE }), schema).some((e) => /must be array/.test(e)));
  });
});

describe('pages: lint', () => {
  it('passes pages on the domains and their subdomains', () => {
    assert.deepEqual(lintConvention(withPages(PAGES), { schema, ga4 }).errors, []);
  });

  it('flags a page off the domains', () => {
    const lint = lintConvention(
      withPages([...PAGES, { url: 'https://other.org/landing', label: 'Elsewhere' }]),
      { schema, ga4 }
    );
    assert.equal(lint.ok, false);
    assert.ok(
      lint.errors.some((e) => /https:\/\/other\.org\/landing.*not on one of the domains/.test(e))
    );
  });

  it('flags a lookalike domain', () => {
    const lint = lintConvention(
      withPages([{ url: 'https://notexample.com/', label: 'Lookalike' }]),
      { schema, ga4 }
    );
    assert.equal(lint.ok, false);
  });

  it('flags a url listed twice', () => {
    const lint = lintConvention(withPages([...PAGES, { url: GUIDE, label: 'Guide again' }]), {
      schema,
      ga4,
    });
    assert.ok(lint.errors.includes(`Page "${GUIDE}" is listed twice`));
  });
});

describe('pages: the Generate prompt', () => {
  const description = 'LinkedIn post for the trail running guide';

  it('sends the pages and the rule to pick one', () => {
    const prompt = buildGeneratePrompt(withPages(PAGES), [], description);
    const convention = JSON.parse(prompt.match(/^Convention: (.*)$/m)[1]);
    assert.deepEqual(convention.pages, PAGES);
    assert.match(
      prompt,
      /Set destination to the page in pages that the description names or implies; null if none fits\./
    );
  });

  it('without pages, sends what it sent before: no pages and no page rule', () => {
    const c = clone(preset('geo'));
    const prompt = buildGeneratePrompt(c, [], description);
    const convention = JSON.parse(prompt.match(/^Convention: (.*)$/m)[1]);
    assert.deepEqual(Object.keys(convention), ['campaign', 'channels', 'default_destination']);
    assert.doesNotMatch(prompt, /pages/);
    assert.equal(buildGeneratePrompt(withPages([]), [], description), prompt);
  });

  it('the builder sends this prompt', () => {
    assert.match(app, /buildGeneratePrompt\(convention, allLinks\(\), description\)/);
  });
});

describe('pages: the destination taken from Claude', () => {
  const domains = ['example.com'];

  it('keeps an http or https url on the domains or a subdomain', () => {
    assert.equal(ownDestination(GUIDE, domains), GUIDE);
    assert.equal(ownDestination(` ${PRICING} `, domains), PRICING);
    assert.equal(ownDestination('http://example.com/', domains), 'http://example.com/');
  });

  it('drops an off-domain, lookalike, non-http or missing url', () => {
    for (const bad of [
      'https://other.org/landing',
      'https://notexample.com/',
      'https://example.com.evil.org/',
      'javascript:alert(1)',
      'ftp://example.com/file',
      '/guides/trail-running',
      '',
      null,
      undefined,
      42,
    ])
      assert.equal(ownDestination(bad, domains), null, String(bad));
  });

  it('applyGenerated only takes a destination ownDestination accepts', () => {
    const body = app.slice(app.indexOf('function applyGenerated('));
    assert.match(
      body,
      /destination: ownDestination\(a\.destination, convention\.domains\) \?\? f\.destination/
    );
  });
});

describe('pages: the builder destination choices', () => {
  const links = [
    { destination: 'https://www.example.com/runners' },
    { destination: GUIDE },
    { destination: 'https://www.example.com/runners' },
    { destination: 'https://www.example.com/blog' },
    { destination: '' },
  ];

  it('lists pages by label first, then saved destinations by use, each url once', () => {
    const options = destinationOptions(withPages(PAGES), links);
    assert.deepEqual(
      options.map((o) => [o.value, o.label ?? null, o.group, o.count]),
      [
        [GUIDE, 'Trail running guide', 'Pages', 1],
        [PRICING, 'Pricing', 'Pages', 0],
        ['https://www.example.com/runners', null, 'Used in saved links', 2],
        ['https://www.example.com/blog', null, 'Used in saved links', 1],
      ]
    );
  });

  it('without pages, lists only saved destinations', () => {
    const options = destinationOptions(clone(preset('geo')), links);
    assert.ok(options.every((o) => o.group === 'Used in saved links'));
    assert.equal(options.length, 3);
    assert.deepEqual(destinationOptions(clone(preset('geo'))), []);
  });

  it('Destination URL is a combobox over these choices that takes any typed url', () => {
    const at = app.indexOf("id: 'destination'");
    assert.ok(at > 0);
    const block = app.slice(app.lastIndexOf('combobox({', at), app.indexOf('})', at));
    assert.match(block, /destinationOptions\(convention, links\)/);
    assert.doesNotMatch(block, /create: false/);
  });
});

describe('pages: CONVENTION.md', () => {
  it('shows a Pages table when pages is set', () => {
    const md = renderConvention(withPages(PAGES));
    assert.match(md, /## Pages/);
    assert.match(md, /\| Page \| URL \|/);
    assert.match(
      md,
      /\| Trail running guide \| `https:\/\/www\.example\.com\/guides\/trail-running` \|/
    );
    assert.match(md, /\| Pricing \| `https:\/\/shop\.example\.com\/pricing` \|/);
  });

  it('has no Pages section without pages, or with an empty list', () => {
    const before = renderConvention(clone(preset('geo')));
    assert.doesNotMatch(before, /## Pages/);
    assert.equal(renderConvention(withPages([])), before);
  });
});
