/**
 * The rules in scripts/lib/core.mjs: every validation rule with a case it accepts and one it
 * refuses, URL building, and the GA4 channel of every default medium.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildUrl,
  ga4Channel,
  nextId,
  parseCampaign,
  parseCsv,
  platformTemplate,
  slug,
  slugSegment,
  toCsv,
  validate,
} from '../scripts/lib/core.mjs';
import { ARHATY_URL } from '../scripts/lib/render.mjs';
import { clone, ga4, iso, platforms, preset } from './helpers.mjs';

const conv = preset('geo_lang');
const ctx = { ga4, iso, links: [] };
const good = {
  channel: 'meta_ads',
  source: 'instagram',
  segments: { country: 'de', lang: 'de', campaign: 'spring_sale', date: '2026_03' },
  content: 'story',
  term: 'runner_video_v1',
  destination: 'https://www.example.com/runners',
};
const check = (patch, c = conv, extra = {}) =>
  validate(c, { ...good, ...patch }, { ...ctx, ...extra });
const errorFields = (r) => r.errors.map((e) => e.field);
const has = (list, text) => list.some((m) => m.message.includes(text));

describe('slug', () => {
  it('lowercases, trims, removes accents and turns spaces into _', () => {
    assert.equal(slug('  Été Sale  '), 'ete_sale');
    assert.equal(slug('Paid Social'), 'paid_social');
    assert.equal(slug('Straße'), 'strasse');
  });
  it('keeps only a-z 0-9 _ -', () => {
    assert.equal(slug('a/b?c=d&e'), 'abcde');
    assert.equal(slug('one--two__three'), 'one-two_three');
    assert.equal(slug('_edge_'), 'edge');
  });
  it('keeps : only when asked', () => {
    assert.equal(slug('geo:de'), 'geode');
    assert.equal(slug('geo:de', { colon: true }), 'geo:de');
  });
  it('a segment never holds -', () => {
    assert.equal(slugSegment('Spring-Sale 2'), 'spring_sale_2');
  });
});

describe('validate: a good link', () => {
  it('passes with no errors and builds the URL', () => {
    const r = check({});
    assert.deepEqual(r.errors, []);
    assert.equal(r.ok, true);
    assert.equal(
      r.url,
      'https://www.example.com/runners?utm_source=instagram&utm_medium=paid_social&utm_campaign=de-de-spring_sale-2026_03&utm_content=story&utm_term=runner_video_v1'
    );
    assert.equal(r.ga4.channel, 'Paid Social');
  });
  it('marks values not saved before as new', () => {
    const links = [
      { channel: 'meta_ads', campaign: 'de-de-spring_sale-2026_03', content: 'story', term: '' },
    ];
    const r = check({}, conv, { links });
    assert.deepEqual(r.new, ['term']);
  });
  it('slugs values and says what changed', () => {
    const r = check({ content: 'Story', segments: { ...good.segments, campaign: 'Spring Sale' } });
    assert.equal(r.ok, true);
    assert.equal(r.values.content, 'story');
    assert.equal(r.values.campaign, 'de-de-spring_sale-2026_03');
    assert.ok(has(r.warnings, 'changed "Story" to "story"'));
  });
});

describe('validate: channel, source and medium', () => {
  it('refuses an unknown channel', () => {
    assert.ok(
      has(
        check({ channel: 'carrier_pigeon' }).errors,
        'Channel: "carrier_pigeon" is not in the convention'
      )
    );
  });
  it('requires a channel', () => {
    assert.ok(errorFields(check({ channel: '' })).includes('channel'));
  });
  it('fills a fixed source and the medium from the channel', () => {
    const r = check({ channel: 'newsletter', source: '', content: 'hero', term: '' });
    assert.equal(r.values.source, 'newsletter');
    assert.equal(r.values.medium, 'email');
    assert.equal(r.ok, true);
  });
  it('requires a source when the channel allows several', () => {
    const r = check({ source: '' });
    assert.ok(has(r.errors, 'Source: required. For Meta ads use one of: facebook, instagram.'));
  });
  it('refuses a source outside the closed list, showing the list', () => {
    const r = check({ source: 'myspace' });
    assert.deepEqual(errorFields(r), ['source']);
    assert.ok(has(r.errors, 'use one of: google, bing'));
  });
  it('refuses a valid source with a medium it does not pair with', () => {
    const r = check({ source: 'newsletter' });
    assert.ok(has(r.errors, `"newsletter" doesn't pair with medium "paid_social"`));
  });
  it('refuses a medium outside the closed list', () => {
    const r = check({ medium: 'carrier' });
    assert.ok(errorFields(r).includes('medium'));
  });
  it("refuses a source that is one of the team's own domains", () => {
    const c = clone(conv);
    c.domains = ['example.com', 'newsletter'];
    c.sources.push({ id: 'example', mediums: ['paid_social'] });
    c.domains.push('example');
    const r = check({ source: 'example' }, c);
    assert.ok(has(r.errors, 'own domains'));
  });
});

describe('validate: campaign', () => {
  it('refuses the wrong number of segments', () => {
    const r = check({ segments: undefined, campaign: 'de-spring_sale-2026_03' });
    assert.ok(has(r.errors, 'has 3 segments; the pattern has 4'));
  });
  it('accepts a campaign name with the right segments', () => {
    assert.equal(check({ segments: undefined, campaign: 'ch-de-spring_sale-2026_03' }).ok, true);
  });
  it('fills an unused country with global and an unused language with any', () => {
    const r = check({ segments: { campaign: 'spring_sale', date: '2026_03' } });
    assert.equal(r.values.campaign, 'global-any-spring_sale-2026_03');
    assert.equal(r.ok, true);
  });
  it('accepts global and any typed in, and parses them from a campaign name', () => {
    assert.equal(
      check({ segments: { ...good.segments, country: 'global', lang: 'any' } }).ok,
      true
    );
    assert.equal(
      check({ segments: undefined, campaign: 'global-any-spring_sale-2026_03' }).ok,
      true
    );
  });
  it('fills any other unused segment with xx', () => {
    const c = clone(preset('multi_product'));
    const r = validate(
      c,
      {
        channel: 'newsletter',
        segments: { country: 'de', lang: 'de', campaign: 'spring_sale', date: '2026_03' },
        destination: 'https://www.example.com/',
      },
      { ga4, iso }
    );
    assert.equal(r.values.campaign, 'de-de-xx-spring_sale-2026_03');
  });
  it('refuses xx for a country or language: those placeholders are global and any', () => {
    assert.ok(has(check({ segments: { ...good.segments, country: 'xx' } }).errors, 'ISO 3166-1'));
    assert.ok(has(check({ segments: { ...good.segments, lang: 'xx' } }).errors, 'ISO 639-1'));
  });
  it('uses a placeholder set on the segment', () => {
    const c = clone(conv);
    c.campaign.segments[0].placeholder = 'ww';
    assert.equal(
      check({ segments: { ...good.segments, country: '' } }, c).values.campaign.split('-')[0],
      'ww'
    );
  });
  it('refuses the placeholder in a required segment', () => {
    const c = clone(conv);
    c.campaign.segments[0].required = true;
    assert.ok(
      has(check({ segments: { ...good.segments, country: '' } }, c).errors, 'global is not allowed')
    );
  });
  it('refuses an empty required segment', () => {
    const r = check({ segments: { ...good.segments, campaign: '' } });
    assert.ok(has(r.errors, 'Campaign is required here'));
  });
  it('refuses a country that is not ISO 3166-1 alpha-2', () => {
    assert.ok(has(check({ segments: { ...good.segments, country: 'zy' } }).errors, 'ISO 3166-1'));
    assert.ok(has(check({ segments: { ...good.segments, country: 'deu' } }).errors, 'ISO 3166-1'));
  });
  it('refuses a language that is not ISO 639-1', () => {
    assert.ok(has(check({ segments: { ...good.segments, lang: 'zy' } }).errors, 'ISO 639-1'));
  });
  it('refuses a date that is not yyyy_mm', () => {
    for (const date of ['2026_13', '03_2026', '1999_03', '2026_3']) {
      const r = check({ segments: { ...good.segments, date } });
      assert.ok(
        r.errors.some((e) => e.field === 'campaign'),
        date
      );
    }
  });
  it('refuses a closed segment value outside its list', () => {
    const c = preset('full');
    const segments = {
      country: 'de',
      lang: 'de',
      product: 'trail_shoes',
      goal: 'world_domination',
      campaign: 'spring_sale',
      date: '2026_03',
    };
    const r = validate(c, { ...good, segments }, ctx);
    assert.ok(has(r.errors, 'Goal "world_domination" is not allowed. Use one of: awareness'));
    segments.goal = 'acquisition';
    assert.equal(validate(c, { ...good, segments }, ctx).ok, true);
  });
  it('honours a shorter country list in the convention', () => {
    const c = clone(conv);
    c.campaign.segments[0].values = ['de', 'ch'];
    assert.ok(
      has(
        check({ segments: { ...good.segments, country: 'it' } }, c).errors,
        "not in the convention's list"
      )
    );
    assert.equal(check({}, c).ok, true);
  });
  it('warns when the campaign repeats the source or medium', () => {
    const r = check({ segments: { ...good.segments, campaign: 'instagram_spring' } });
    assert.ok(has(r.warnings, 'Keep the channel out of the campaign name'));
  });
  it('reads the key_value preset in any order', () => {
    const c = preset('key_value');
    const a = validate(
      c,
      {
        ...good,
        segments: undefined,
        campaign: 'launch:2026_03-geo:de-prd:trail_shoes-init:spring_sale',
      },
      ctx
    );
    assert.deepEqual(a.errors, []);
    const b = validate(
      c,
      { ...good, segments: undefined, campaign: 'geo:de-geo:it-prd:trail_shoes-init:spring_sale' },
      ctx
    );
    assert.ok(has(b.errors, 'appears twice'));
    const d = validate(c, { ...good, segments: undefined, campaign: 'geo:de-color:red' }, ctx);
    assert.ok(has(d.errors, 'not a key'));
  });
  it('parses a campaign into segments', () => {
    assert.deepEqual(parseCampaign('ch-de-spring_sale-2026_03', conv).values, {
      country: 'ch',
      lang: 'de',
      campaign: 'spring_sale',
      date: '2026_03',
    });
  });
});

describe('validate: content and term', () => {
  it('refuses content outside a closed list, showing the list', () => {
    const r = check({ channel: 'instagram_organic', content: 'banner', term: '' });
    assert.ok(has(r.errors, 'Use one of: bio, story, post'));
  });
  it('accepts a new content value where the list is open', () => {
    assert.equal(check({ content: 'carousel' }).ok, true);
  });
  it('refuses content on a channel with no sub-channel', () => {
    const c = clone(conv);
    delete c.channels[0].channels[0].content;
    const r = check({ channel: 'google_search', source: '', content: 'x', term: '' }, c);
    assert.ok(has(r.errors, 'has no sub-channel'));
  });
  it('refuses a term that breaks the channel pattern', () => {
    const r = check({ term: 'runner-video' });
    assert.ok(has(r.errors, "doesn't follow the pattern"));
  });
});

describe('validate: destination', () => {
  it('refuses a relative or non-http destination', () => {
    for (const destination of ['example.com/page', 'ftp://example.com/', 'javascript:alert(1)']) {
      assert.ok(errorFields(check({ destination })).includes('destination'), destination);
    }
  });
  it('falls back to the default destination', () => {
    assert.equal(check({ destination: '' }).values.destination, 'https://www.example.com/');
  });
  it('refuses an internal placement', () => {
    assert.ok(has(check({ placement: 'internal' }).errors, 'Internal links are never tagged'));
  });
  it('warns when unsure whether the placement is internal', () => {
    const r = check({ placement: 'unsure' });
    assert.equal(r.ok, true);
    assert.ok(has(r.warnings, "don't tag it"));
  });
  it('warns on a destination outside the own domains', () => {
    assert.ok(
      has(check({ destination: 'https://shop.other.test/' }).warnings, 'is not one of your domains')
    );
    assert.ok(
      !has(
        check({ destination: 'https://shop.example.com/' }).warnings,
        'is not one of your domains'
      )
    );
  });
  it('warns when the link is over 2,000 characters', () => {
    const destination = `https://www.example.com/?q=${'a'.repeat(2000)}`;
    assert.ok(has(check({ destination }).warnings, 'Some email clients cut links'));
  });
});

describe('validate: GA4 traps', () => {
  it('warns when a medium lands in Unassigned', () => {
    const r = check({ channel: 'qr_code', source: 'flyer', content: '', term: '' });
    assert.equal(r.ga4.channel, 'Unassigned');
    assert.ok(has(r.warnings, 'Unassigned'));
  });
  it('warns when "shop" in the campaign moves a paid link to Paid Shopping', () => {
    const r = check({ segments: { ...good.segments, campaign: 'shop_week' } });
    assert.equal(r.ga4.channel, 'Paid Shopping');
    assert.ok(has(r.warnings, "GA4's shopping pattern"));
  });
  it('does not fire the shopping trap on a word that only contains "shop"', () => {
    // [^a-df-z] before "shop": "workshop" has k, so it doesn't match; "eshop" does.
    assert.equal(
      check({ segments: { ...good.segments, campaign: 'workshop' } }).ga4.channel,
      'Paid Social'
    );
    assert.equal(
      check({ segments: { ...good.segments, campaign: 'eshop' } }).ga4.channel,
      'Paid Shopping'
    );
  });
  it("warns when a paid source is not on GA4's lists", () => {
    const c = clone(conv);
    c.sources.push({ id: 'x', mediums: ['paid_social'] });
    const r = check({ source: 'x' }, c);
    assert.equal(r.ga4.channel, 'Paid Other');
    assert.ok(has(r.warnings, `doesn't list "x"`));
  });
  it('warns on Google Ads auto-tagging', () => {
    const r = check({ channel: 'google_search', source: '', content: 'brand', term: '' });
    assert.ok(has(r.warnings, 'auto-tagging'));
  });
});

describe('GA4 default channel of every default medium', () => {
  const expected = {
    'google/cpc': 'Paid Search',
    'bing/cpc': 'Paid Search',
    'facebook/paid_social': 'Paid Social',
    'instagram/paid_social': 'Paid Social',
    'linkedin/paid_social': 'Paid Social',
    'tiktok/paid_social': 'Paid Social',
    'youtube/paid_video': 'Paid Video',
    'google/display': 'Display',
    'newsletter/email': 'Email',
    'crm/email': 'Email',
    'instagram/social': 'Organic Social',
    // Organic Social comes before Organic Video in GA4's rules, so a social medium wins.
    'youtube/social': 'Organic Social',
    'partner_blog/referral': 'Referral',
    'some_network/affiliate': 'Affiliates',
    'flyer/qr': 'Unassigned',
  };
  for (const [pair, channel] of Object.entries(expected)) {
    it(`${pair} is ${channel}`, () => {
      const [source, medium] = pair.split('/');
      assert.equal(ga4Channel({ source, medium, campaign: 'spring_sale' }, ga4), channel);
    });
  }
  it('covers every medium in every preset', () => {
    const mediums = new Set(preset('simple').mediums.map((m) => m.id));
    const tested = new Set(Object.keys(expected).map((k) => k.split('/')[1]));
    assert.deepEqual(
      [...mediums].filter((m) => !tested.has(m)),
      []
    );
  });
  it('follows the rest of the manual-traffic rules', () => {
    const cases = [
      [{ source: '(direct)', medium: '(none)' }, 'Direct'],
      [{ source: 'google', medium: 'cpc', campaign: 'a_cross-network_test' }, 'Cross-network'],
      [{ source: 'amazon', medium: 'cpc' }, 'Paid Shopping'],
      [{ source: 'x', medium: 'cpm' }, 'Display'],
      [{ source: 'x', medium: 'ppc' }, 'Paid Other'],
      [{ source: 'amazon', medium: 'referral' }, 'Organic Shopping'],
      [{ source: 'x', medium: 'sm' }, 'Organic Social'],
      [{ source: 'x', medium: 'product_video' }, 'Organic Video'],
      [{ source: 'x', medium: 'organic' }, 'Organic Search'],
      [{ source: 'x', medium: 'ai-assistant' }, 'AI Assistant'],
      [{ source: 'x', medium: 'link' }, 'Referral'],
      [{ source: 'e-mail', medium: 'x' }, 'Email'],
      [{ source: 'x', medium: 'audio' }, 'Audio'],
      [{ source: 'sms', medium: 'x' }, 'SMS'],
      [{ source: 'x', medium: 'web_push' }, 'Mobile Push Notifications'],
      [{ source: 'firebase', medium: 'x' }, 'Mobile Push Notifications'],
      [{ source: 'x', medium: 'qr' }, 'Unassigned'],
      [{ source: 'Instagram', medium: 'Paid_Social' }, 'Paid Social'],
    ];
    for (const [row, channel] of cases)
      assert.equal(ga4Channel(row, ga4), channel, JSON.stringify(row));
  });
});

describe('buildUrl', () => {
  const params = { utm_source: 'newsletter', utm_medium: 'email', utm_campaign: 'spring_sale' };
  it('adds the parameters after ?', () => {
    assert.equal(
      buildUrl('https://example.com/a', params),
      'https://example.com/a?utm_source=newsletter&utm_medium=email&utm_campaign=spring_sale'
    );
  });
  it('appends to an existing query with &', () => {
    assert.equal(
      buildUrl('https://example.com/a?x=1&y=two%20words', params),
      'https://example.com/a?x=1&y=two%20words&utm_source=newsletter&utm_medium=email&utm_campaign=spring_sale'
    );
  });
  it('puts the parameters before the #fragment', () => {
    assert.equal(
      buildUrl('https://example.com/a?x=1#part', params),
      'https://example.com/a?x=1&utm_source=newsletter&utm_medium=email&utm_campaign=spring_sale#part'
    );
    assert.equal(
      buildUrl('https://example.com/a#part?no', params),
      'https://example.com/a?utm_source=newsletter&utm_medium=email&utm_campaign=spring_sale#part?no'
    );
  });
  it('replaces UTM keys already present instead of duplicating them', () => {
    const url = buildUrl(
      'https://example.com/?utm_source=old&x=1&UTM_MEDIUM=old&utm_term=old',
      params
    );
    assert.equal(
      url,
      'https://example.com/?x=1&utm_source=newsletter&utm_medium=email&utm_campaign=spring_sale'
    );
  });
  it('keeps other utm_ parameters it does not manage', () => {
    assert.match(
      buildUrl('https://example.com/?utm_source_platform=x', params),
      /utm_source_platform=x/
    );
  });
  it('skips empty values and keeps : unescaped', () => {
    assert.equal(
      buildUrl('https://example.com/', {
        utm_source: 'a',
        utm_medium: 'b',
        utm_campaign: 'geo:de',
        utm_content: '',
      }),
      'https://example.com/?utm_source=a&utm_medium=b&utm_campaign=geo:de'
    );
  });
});

describe('the plugin tags its own link to its own rules', () => {
  it('the Made by Arhaty link passes validate', () => {
    const c = clone(preset('simple'));
    c.domains = ['arhaty.com'];
    c.default_destination = 'https://arhaty.com/claude-plugins/utm';
    c.sources.push({ id: 'claude', mediums: ['referral'] });
    const r = validate(
      c,
      {
        channel: 'partner',
        source: 'claude',
        campaign: 'claude_plugins',
        content: 'utm_plugin',
        term: 'builder',
        destination: c.default_destination,
      },
      ctx
    );
    assert.deepEqual(r.errors, []);
    assert.equal(r.url, ARHATY_URL);
    assert.equal(r.ga4.channel, 'Referral');
  });
});

describe('CSV', () => {
  it('round-trips quotes, commas and line breaks', () => {
    const links = [
      { id: 'lnk_0001', description: 'Story, "spring"\nsale', url: 'https://example.com/?a=1' },
    ];
    const back = parseCsv(toCsv(links));
    assert.equal(back[0].description, 'Story, "spring"\nsale');
    assert.equal(back[0].url, 'https://example.com/?a=1');
  });
  it('defuses a value a spreadsheet would run as a formula', () => {
    assert.match(toCsv([{ description: '=HYPERLINK("x")' }]), /"'=HYPERLINK\(""x""\)"/);
  });
  it('reads CRLF and a byte-order mark', () => {
    assert.deepEqual(parseCsv('﻿id,term\r\nlnk_0001,a\r\n'), [{ id: 'lnk_0001', term: 'a' }]);
  });
  it('numbers the next link one above the highest', () => {
    assert.equal(nextId([]), 'lnk_0001');
    assert.equal(nextId([{ id: 'lnk_0002' }, { id: 'lnk_0009' }]), 'lnk_0010');
  });
});

describe('platform templates', () => {
  it('fills the Meta template with the convention values and Meta macros', () => {
    const channel = conv.channels[1].channels[0];
    const t = platformTemplate(channel, { source: 'instagram', medium: 'paid_social' }, platforms);
    assert.equal(
      t.template,
      'utm_source=instagram&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_content={{adset.name}}&utm_term={{ad.name}}'
    );
  });
  it('tags only content and term in Google Ads', () => {
    const channel = conv.channels[0].channels[0];
    const t = platformTemplate(channel, {}, platforms);
    assert.doesNotMatch(t.template, /utm_source|utm_medium|utm_campaign/);
  });
  it('never uses an unconfirmed macro', () => {
    for (const p of Object.values(platforms.platforms)) {
      for (const macro of Object.keys(p.unconfirmed ?? {}))
        assert.ok(!p.template.includes(macro), macro);
      assert.ok(
        p.sources.every(
          (s) => s.url.startsWith('https://') && /^\d{4}-\d{2}-\d{2}$/.test(s.checked)
        )
      );
    }
  });
});
