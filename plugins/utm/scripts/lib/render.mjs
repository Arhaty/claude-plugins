/**
 * CONVENTION.md: the convention for people to read. Generated from convention.json; edit the
 * JSON and generate it again rather than editing the Markdown.
 */

import { assembleCampaign, campaignPattern, channelSources } from './core.mjs';

export const ARHATY_URL =
  'https://arhaty.com/claude-plugins/utm?utm_source=claude&utm_medium=referral&utm_campaign=claude_plugins&utm_content=utm_builder';

const code = (v) => `\`${v}\``;
const cell = (v) =>
  String(v ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ');

function table(header, rows) {
  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`),
  ].join('\n');
}

const SEGMENT_TYPE = {
  closed: 'one of a fixed list',
  free: 'free text, slugged',
  date: 'launch month, yyyy_mm',
  country: 'ISO 3166-1 alpha-2 country code',
  language: 'ISO 639-1 language code',
};

const EXAMPLE_VALUE = {
  date: '2026_03',
  country: 'de',
  language: 'de',
  free: 'spring_sale',
};

/** One plausible campaign name for the convention, for the examples. */
export function exampleCampaign(convention) {
  const values = Object.fromEntries(
    convention.campaign.segments.map((s) => [
      s.name,
      s.type === 'closed' ? s.values[0] : (s.values?.[0] ?? EXAMPLE_VALUE[s.type]),
    ])
  );
  return assembleCampaign(values, convention);
}

export function renderConvention(convention) {
  const c = convention;
  const out = [];
  out.push(`# ${c.brand} tracking links`);
  out.push(
    'Every tracking link is built to these rules so that reports group each channel and campaign in one row. Generated from `utm/convention.json`: change the JSON, not this file.'
  );

  out.push('## Campaign names');
  out.push(
    `Pattern: ${code(campaignPattern(c))}. Example: ${code(c.campaign.example ?? exampleCampaign(c))}.`
  );
  out.push(
    table(
      ['Segment', 'Holds', 'Allowed values'],
      c.campaign.segments.map((s) => [
        code(c.campaign.preset === 'key_value' ? `${s.key}:` : s.name),
        s.help ?? SEGMENT_TYPE[s.type],
        s.values?.length ? s.values.map(code).join(', ') : '',
      ])
    )
  );
  out.push(
    [
      '- Segments are joined by `-`. Words inside a segment are joined by `_`, so a segment never holds `-`.',
      '- Everything is lowercase: letters, numbers and `_` only.',
      '- A segment that does not apply is never empty, so every name has the same number of segments: `global` for every country, `any` for any language, `xx` for any other segment.',
      '- Dates are the launch month as `yyyy_mm`.',
      '- Never put the source, medium or channel in the campaign name. GA4 reads the channel from source and medium; saying it twice lets the two drift apart.',
    ].join('\n')
  );

  out.push('## Channels');
  for (const group of c.channels) {
    out.push(`### ${group.name}`);
    if (group.note) out.push(group.note);
    out.push(
      table(
        ['Channel', 'Source', 'Medium', 'Content', 'Term'],
        group.channels.map((ch) => [
          ch.name,
          channelSources(c, ch).map(code).join(', ') || 'any listed source',
          code(ch.medium),
          !ch.content
            ? 'no sub-channel'
            : !ch.content.values.length
              ? 'any value'
              : `${ch.content.values.map(code).join(', ')}${ch.content.open ? ', or a new value' : ''}`,
          [ch.term?.example ? `e.g. ${code(ch.term.example)}` : '', ch.term?.note ?? ch.note ?? '']
            .filter(Boolean)
            .join('. '),
        ])
      )
    );
  }

  out.push('## Mediums');
  out.push(
    table(
      ['Medium', 'GA4 channel'],
      c.mediums.map((m) => [code(m.id), m.ga4])
    )
  );

  out.push('## Sources');
  out.push(
    table(
      ['Source', 'Pairs with'],
      c.sources.map((s) => [code(s.id), s.mediums.map(code).join(', ')])
    )
  );

  if (c.pages?.length) {
    out.push('## Pages');
    out.push(
      `The pages links usually point to. A link goes to ${code(c.default_destination)} unless the description names one of these.`
    );
    out.push(
      table(
        ['Page', 'URL'],
        c.pages.map((p) => [p.label, code(p.url)])
      )
    );
  }

  out.push('## Never tag these');
  out.push(
    'Links between your own pages, organic search, AI assistants, posts other people share and plain referrals are measured by GA4 on its own. A tag on them overwrites the real source.'
  );
  out.push(`Your own domains: ${c.domains.map(code).join(', ')}.`);

  out.push('## New values');
  out.push(
    `A new source, medium, channel or closed segment value is added to the convention first. Who approves: ${c.approver}. Ask before you build the link, not after.`
  );
  out.push(
    `Build links with \`/utm:link\` in Claude, or in the builder app. Both check every value against this convention.`
  );
  return `${out.join('\n\n')}\n`;
}
