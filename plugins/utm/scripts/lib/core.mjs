/**
 * The rules of a UTM convention, applied by code. Shared by `scripts/utm.mjs` and the builder
 * page, which inlines this file: it imports nothing and touches no file, network or global.
 * Data (the convention, saved links, the GA4 rules, the ISO lists) is always passed in.
 *
 * A message names the field and says how to fix it, in plain words: "Content: lowercase,
 * numbers and _ only."
 */

export const UTM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'utm_id',
];
export const PLACEHOLDER = 'xx';
/** What a segment holds when it doesn't apply: every country is global, any language is any. */
export const TYPE_PLACEHOLDER = { country: 'global', language: 'any' };
export const placeholderFor = (segment) =>
  segment.placeholder ?? TYPE_PLACEHOLDER[segment.type] ?? PLACEHOLDER;
export const MAX_URL = 2000;

const LABEL = {
  source: 'Source',
  medium: 'Medium',
  campaign: 'Campaign',
  content: 'Content',
  term: 'Term',
  destination: 'Destination URL',
  channel: 'Channel',
  utm_id: 'utm_id',
};

/** Lowercase, trimmed, accents removed, spaces to `_`, only a-z 0-9 _ - (and : when asked). */
export function slug(value, { colon = false } = {}) {
  const keep = colon ? /[^a-z0-9_:-]/g : /[^a-z0-9_-]/g;
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[æ]/g, 'ae')
    .replace(/[ø]/g, 'o')
    .replace(/[œ]/g, 'oe')
    .trim()
    .replace(/\s+/g, '_')
    .replace(keep, '')
    .replace(/_+/g, '_')
    .replace(/-+/g, '-')
    .replace(/^[_-]+|[_-]+$/g, '');
}

/** A campaign segment: words joined by `_`, never `-`, since `-` separates segments. */
export function slugSegment(value) {
  return slug(String(value ?? '').replace(/[-:]/g, ' '));
}

const VALUE = /^[a-z0-9]+([_-][a-z0-9]+)*$/;
const SEGMENT = /^[a-z0-9]+(_[a-z0-9]+)*$/;
const DATE = /^(\d{4})_(\d{2})$/;

// ---------------------------------------------------------------- GA4 channel

function matches(cond, row, ga4) {
  if (cond.any) return cond.any.some((c) => matches(c, row, ga4));
  const value = String(row[cond.field] ?? '').toLowerCase();
  if (cond.equals) return cond.equals.includes(value);
  if (cond.contains) return value.includes(cond.contains);
  if (cond.endsWith) return value.endsWith(cond.endsWith);
  if (cond.regex) return new RegExp(cond.regex, 'i').test(value);
  if (cond.category) return (ga4.source_categories[cond.category] ?? []).includes(value);
  throw new Error(`unknown GA4 condition: ${JSON.stringify(cond)}`);
}

/** The GA4 default channel for a manually tagged source, medium and campaign. */
export function ga4Channel({ source, medium, campaign }, ga4) {
  const row = { source, medium, campaign };
  for (const rule of ga4.rules) {
    if (rule.all.every((cond) => matches(cond, row, ga4))) return rule.channel;
  }
  return ga4.fallback;
}

/** The categories GA4 puts a source in: search, social, shopping, video. */
export function sourceCategories(source, ga4) {
  const value = String(source ?? '').toLowerCase();
  return Object.keys(ga4.source_categories).filter((cat) =>
    ga4.source_categories[cat].includes(value)
  );
}

// ---------------------------------------------------------------- convention lookups

export function allChannels(convention) {
  return (convention.channels ?? []).flatMap((group) =>
    (group.channels ?? []).map((channel) => ({
      ...channel,
      group: group.id,
      groupName: group.name,
    }))
  );
}

export function findChannel(convention, id) {
  return allChannels(convention).find((channel) => channel.id === id);
}

/** The sources a channel allows: its own rule, narrowed to sources that pair with its medium. */
export function channelSources(convention, channel) {
  const paired = (convention.sources ?? [])
    .filter((s) => s.mediums.includes(channel.medium))
    .map((s) => s.id);
  if (channel.source?.fixed) return [channel.source.fixed];
  if (channel.source?.one_of) return channel.source.one_of;
  return paired;
}

const isKeyValue = (convention) => convention.campaign?.preset === 'key_value';

/** Split a campaign name into { segmentName: value }, or say why it doesn't fit. */
export function parseCampaign(name, convention) {
  const segments = convention.campaign.segments;
  const parts = String(name ?? '').split('-');
  if (isKeyValue(convention)) {
    const values = {};
    for (const part of parts) {
      const at = part.indexOf(':');
      if (at < 1) return { error: `"${part}" is not key:value` };
      const key = part.slice(0, at);
      const segment = segments.find((s) => s.key === key);
      if (!segment) return { error: `"${key}" is not a key in the convention` };
      if (segment.name in values) return { error: `"${key}" appears twice` };
      values[segment.name] = part.slice(at + 1);
    }
    return { values };
  }
  if (parts.length !== segments.length) {
    return {
      error: `has ${parts.length} segment${parts.length === 1 ? '' : 's'}; the pattern has ${segments.length}`,
    };
  }
  return { values: Object.fromEntries(segments.map((s, i) => [s.name, parts[i]])) };
}

/** Join segment values in the convention's order; a missing one is the placeholder. */
export function assembleCampaign(values, convention) {
  return convention.campaign.segments
    .map((s) => {
      const value = (values?.[s.name] && slugSegment(values[s.name])) || placeholderFor(s);
      return isKeyValue(convention) ? `${s.key}:${value}` : value;
    })
    .join('-');
}

export function campaignPattern(convention) {
  return convention.campaign.segments
    .map((s) => (isKeyValue(convention) ? `${s.key}:${s.name}` : s.name))
    .join('-');
}

// ---------------------------------------------------------------- URL

/** The final URL: UTM keys replaced (never duplicated), before any #fragment. */
export function buildUrl(destination, params) {
  const hashAt = destination.indexOf('#');
  const fragment = hashAt === -1 ? '' : destination.slice(hashAt);
  const beforeHash = hashAt === -1 ? destination : destination.slice(0, hashAt);
  const queryAt = beforeHash.indexOf('?');
  const base = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const query = queryAt === -1 ? '' : beforeHash.slice(queryAt + 1);
  const keyOf = (pair) => {
    const raw = pair.split('=')[0];
    try {
      return decodeURIComponent(raw.replace(/\+/g, ' ')).toLowerCase();
    } catch {
      return raw.toLowerCase();
    }
  };
  const kept = query.split('&').filter((pair) => pair !== '' && !UTM_KEYS.includes(keyOf(pair)));
  const added = UTM_KEYS.filter((key) => params[key]).map(
    (key) => `${key}=${encodeURIComponent(params[key]).replace(/%3A/gi, ':')}`
  );
  const all = [...kept, ...added];
  return `${base}${all.length ? `?${all.join('&')}` : ''}${fragment}`;
}

function hostOf(destination) {
  try {
    const url = new URL(destination);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Is a host one of the team's own domains, or a subdomain of one? */
export function isOwnHost(host, domains) {
  return (domains ?? []).some((d) => host === d || host.endsWith(`.${d}`));
}

/** An http or https address on one of the team's domains, trimmed; null otherwise. */
export function ownDestination(url, domains) {
  if (typeof url !== 'string') return null;
  const value = url.trim();
  const host = hostOf(value);
  return host && isOwnHost(host, domains) ? value : null;
}

/**
 * Destination choices for the builder: the convention's pages by label, then destinations
 * already used in saved links, most used first. A page's url is never listed twice.
 */
export function destinationOptions(convention, links = []) {
  const pages = (convention.pages ?? []).map((p) => ({
    value: p.url,
    label: p.label,
    group: 'Pages',
    count: links.filter((l) => l.destination === p.url).length,
  }));
  const known = new Set(pages.map((p) => p.value));
  const counts = new Map();
  for (const l of links) {
    if (l.destination && !known.has(l.destination))
      counts.set(l.destination, (counts.get(l.destination) ?? 0) + 1);
  }
  const used = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([value, count]) => ({ value, count, group: 'Used in saved links' }));
  return [...pages, ...used];
}

// ---------------------------------------------------------------- Generate

/**
 * The prompt the builder's Generate sends to Claude: the convention, the last 150 active saved
 * links and the description. Claude only maps; validate() checks every value afterwards.
 */
export function buildGeneratePrompt(convention, savedLinks, description) {
  const links = savedLinks
    .filter((l) => l.status !== 'archived')
    .slice(-150)
    .map(({ id, description: d, channel, source, campaign, content, term, destination }) => ({
      id,
      description: d,
      channel,
      source,
      campaign,
      content,
      term,
      destination,
    }));
  const shape =
    convention.campaign.preset === 'simple'
      ? '"campaign": string'
      : `"segments": { ${convention.campaign.segments.map((s) => `"${s.name}": string`).join(', ')} }`;
  return [
    'You map a plain-language description of a marketing link to the fields of a UTM naming convention. You only map: code checks every value afterwards.',
    'Rules:',
    '- Start from the closest saved link and reuse its channel, campaign and content when they fit. Invent a value only when nothing saved fits.',
    '- channel must be one of the convention channel ids. source must be one the channel allows.',
    '- Values are lowercase with words joined by _. A campaign segment that does not apply is "global" for country, "any" for language, and "xx" otherwise. Dates are the launch month as yyyy_mm.',
    '- Never put the source, medium or channel in the campaign name.',
    '- If the description implies several links (one per network or per creative), fill the first and set count to how many.',
    ...(convention.pages?.length
      ? [
          '- Set destination to the page in pages that the description names or implies; null if none fits.',
        ]
      : []),
    `Answer with JSON only: { "channel": string, "source": string, ${shape}, "content": string, "term": string, "destination": string or null, "description": string, "based_on": saved link id or null, "count": number }`,
    `Convention: ${JSON.stringify({ campaign: convention.campaign, channels: convention.channels, default_destination: convention.default_destination, ...(convention.pages?.length ? { pages: convention.pages } : {}) })}`,
    `Saved links: ${JSON.stringify(links)}`,
    `Description: ${description}`,
  ].join('\n');
}

// ---------------------------------------------------------------- saved links

/** Every value already saved, per field, from links.csv rows. */
export function usedValues(links) {
  const used = { channel: new Set(), campaign: new Set(), content: new Set(), term: new Set() };
  for (const link of links ?? []) {
    for (const key of Object.keys(used)) if (link[key]) used[key].add(link[key]);
  }
  return used;
}

// ---------------------------------------------------------------- validate

/**
 * Check a proposed link against the convention.
 *
 * proposal: { channel, source?, medium?, campaign (a name) or segments ({ name: value }),
 *             content?, term?, destination?, placement? ('external' | 'internal' | 'unsure'), utm_id? }
 *
 * Returns { ok, errors[], warnings[], new[], values, url, ga4 }. Every message is
 * { field, message }. Values are slugged first; a value that changed is reported as a warning
 * so the user sees what was saved.
 */
export function validate(convention, proposal, { links = [], ga4, iso } = {}) {
  const errors = [];
  const warnings = [];
  const fresh = [];
  const err = (field, message) => errors.push({ field, message: `${LABEL[field]}: ${message}` });
  const warn = (field, message) =>
    warnings.push({ field, message: `${LABEL[field] ?? field}: ${message}` });
  const p = proposal ?? {};

  // Channel
  const channel = p.channel ? findChannel(convention, p.channel) : undefined;
  if (!p.channel) err('channel', 'pick one. It sets the source and medium.');
  else if (!channel) {
    err(
      'channel',
      `"${p.channel}" is not in the convention. Pick one of: ${allChannels(convention)
        .map((c) => c.id)
        .join(', ')}.`
    );
  }

  // Source and medium
  const values = {};
  for (const field of ['source', 'medium', 'content', 'term']) {
    const raw = p[field] ?? '';
    const clean = slug(raw);
    if (raw && clean !== raw) warn(field, `changed "${raw}" to "${clean}".`);
    values[field] = clean;
  }
  if (channel) {
    if (!values.medium) values.medium = channel.medium;
    const sources = channelSources(convention, channel);
    if (!values.source && sources.length === 1) values.source = sources[0];
  }
  const mediums = (convention.mediums ?? []).map((m) => m.id);
  if (!values.medium) err('medium', 'required. Pick a channel or type a medium.');
  else if (!mediums.includes(values.medium)) {
    err('medium', `"${values.medium}" is not on the list. Use one of: ${mediums.join(', ')}.`);
  } else if (channel && values.medium !== channel.medium) {
    warn(
      'medium',
      `the ${channel.name} channel uses "${channel.medium}". "${values.medium}" overrides it.`
    );
  }
  const sourceEntry = (convention.sources ?? []).find((s) => s.id === values.source);
  if (!values.source) {
    const choices = channel ? channelSources(convention, channel) : [];
    err(
      'source',
      choices.length
        ? `required. For ${channel.name} use one of: ${choices.join(', ')}.`
        : 'required. Type where the click comes from.'
    );
  } else if (!sourceEntry) {
    err(
      'source',
      `"${values.source}" is not on the list. Ask ${convention.approver} to add it, or use one of: ${(convention.sources ?? []).map((s) => s.id).join(', ')}.`
    );
  } else if (values.medium && !sourceEntry.mediums.includes(values.medium)) {
    err(
      'source',
      `"${values.source}" doesn't pair with medium "${values.medium}". It pairs with: ${sourceEntry.mediums.join(', ')}.`
    );
  } else if (channel && !channelSources(convention, channel).includes(values.source)) {
    warn(
      'source',
      `${channel.name} normally uses ${channelSources(convention, channel).join(', ')}, not "${values.source}".`
    );
  }
  if (values.source && isOwnHost(values.source.replace(/_/g, '.'), convention.domains)) {
    err('source', 'is one of your own domains. Links between your own pages are never tagged.');
  }

  // Campaign
  values.campaign = '';
  let segmentValues = null;
  if (p.segments && typeof p.segments === 'object') {
    segmentValues = {};
    for (const s of convention.campaign.segments) {
      const raw = p.segments[s.name] ?? '';
      const clean = slugSegment(raw);
      if (raw && clean !== raw)
        warn('campaign', `${s.label ?? s.name} changed "${raw}" to "${clean}".`);
      segmentValues[s.name] = clean || placeholderFor(s);
    }
    values.campaign = assembleCampaign(segmentValues, convention);
  } else if (p.campaign) {
    const raw = String(p.campaign);
    const clean = slug(raw, { colon: isKeyValue(convention) });
    if (clean !== raw) warn('campaign', `changed "${raw}" to "${clean}".`);
    values.campaign = clean;
    const parsed = parseCampaign(clean, convention);
    if (parsed.error) {
      err('campaign', `${parsed.error}. Use the pattern ${campaignPattern(convention)}.`);
    } else segmentValues = parsed.values;
  }
  if (!values.campaign)
    err('campaign', `required. Use the pattern ${campaignPattern(convention)}.`);
  if (segmentValues) {
    for (const s of convention.campaign.segments) {
      const none = placeholderFor(s);
      const value = segmentValues[s.name] ?? none;
      const label = s.label ?? s.name;
      if (value === none) {
        if (s.required) err('campaign', `${label} is required here; ${none} is not allowed.`);
        continue;
      }
      if (!SEGMENT.test(value)) {
        err('campaign', `${label}: lowercase, numbers and _ only.`);
        continue;
      }
      if (s.type === 'closed' && !(s.values ?? []).includes(value)) {
        err(
          'campaign',
          `${label} "${value}" is not allowed. Use one of: ${(s.values ?? []).join(', ')}.`
        );
      }
      if (s.type === 'date') {
        const m = DATE.exec(value);
        if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[1]) < 2000) {
          err(
            'campaign',
            `${label} "${value}" is not yyyy_mm. Write the launch month, like 2026_03.`
          );
        }
      }
      if (s.type === 'country' || s.type === 'language') {
        const list = s.type === 'country' ? iso?.country : iso?.language;
        const code = s.type === 'country' ? 'ISO 3166-1 alpha-2' : 'ISO 639-1';
        if (!/^[a-z]{2}$/.test(value) || (list && !list.includes(value))) {
          err(
            'campaign',
            `${label} "${value}" is not an ${code} code. Use two lowercase letters, like ${s.type === 'country' ? 'de' : 'en'}.`
          );
        } else if (s.values?.length && !s.values.includes(value)) {
          err(
            'campaign',
            `${label} "${value}" is not in the convention's list: ${s.values.join(', ')}.`
          );
        }
      }
    }
    const words = Object.values(segmentValues).join('_').split('_');
    const channelWords = new Set(
      [values.source, values.medium, channel?.id, ...mediums]
        .filter(Boolean)
        .flatMap((v) => v.split(/[_-]/))
        .filter((w) => w.length > 2)
    );
    const repeated = words.filter((w) => channelWords.has(w));
    if (repeated.length) {
      warn(
        'campaign',
        `"${[...new Set(repeated)].join('", "')}" repeats the source or medium. Keep the channel out of the campaign name; GA4 reads it from source and medium.`
      );
    }
  }

  // Content
  if (values.content && !VALUE.test(values.content)) {
    err('content', 'lowercase, numbers, _ and - only.');
  }
  if (channel) {
    const allowed = channel.content?.values ?? [];
    if (!channel.content && values.content) {
      err('content', `${channel.name} has no sub-channel. Leave it empty.`);
    } else if (values.content && !channel.content?.open && !allowed.includes(values.content)) {
      err(
        'content',
        `"${values.content}" is not allowed for ${channel.name}. Use one of: ${allowed.join(', ')}.`
      );
    }
  }

  // Term
  if (values.term && !VALUE.test(values.term)) err('term', 'lowercase, numbers, _ and - only.');
  if (channel?.term?.pattern && values.term) {
    let re;
    try {
      re = new RegExp(channel.term.pattern);
    } catch {
      warn(
        'term',
        `the convention's pattern for ${channel.name} is not a valid regular expression.`
      );
    }
    if (re && !re.test(values.term)) {
      err(
        'term',
        `"${values.term}" doesn't follow the pattern${channel.term.example ? `, for example ${channel.term.example}` : ''}.`
      );
    }
  }

  // utm_id
  if (convention.utm_id?.enabled && p.utm_id) {
    values.utm_id = slug(p.utm_id);
    if (!VALUE.test(values.utm_id)) err('utm_id', 'lowercase, numbers, _ and - only.');
  }

  // Destination
  const destination = String(p.destination || convention.default_destination || '').trim();
  values.destination = destination;
  const host = destination ? hostOf(destination) : null;
  if (!destination) err('destination', 'required. Paste the full address, starting with https://.');
  else if (!host) err('destination', 'must be a full address starting with http:// or https://.');
  else {
    if (destination.startsWith('http://')) warn('destination', 'uses http, not https.');
    if (p.placement === 'internal') {
      err(
        'destination',
        'this link sits on your own site. Internal links are never tagged: GA4 would start a new session and lose the real source.'
      );
    } else if (p.placement === 'unsure' && isOwnHost(host, convention.domains)) {
      warn(
        'destination',
        "if this link sits on one of your own pages, don't tag it. Tags are for links placed elsewhere."
      );
    }
    if (!isOwnHost(host, convention.domains)) {
      warn(
        'destination',
        `${host} is not one of your domains (${convention.domains.join(', ')}). GA4 only sees tags on sites it measures.`
      );
    }
  }

  // New values
  const used = usedValues(links);
  for (const field of ['campaign', 'content', 'term']) {
    if (values[field] && !used[field].has(values[field])) fresh.push(field);
  }
  if (channel && !used.channel.has(channel.id) && links.length) fresh.push('channel');

  // GA4
  let ga4Result = null;
  if (ga4 && values.source && values.medium) {
    const landed = ga4Channel(
      { source: values.source, medium: values.medium, campaign: values.campaign },
      ga4
    );
    const expected = (convention.mediums ?? []).find((m) => m.id === values.medium)?.ga4;
    ga4Result = { channel: landed, expected: expected ?? null };
    if (landed === 'Unassigned') {
      warn(
        'ga4',
        `this source and medium land in Unassigned in GA4. GA4 doesn't recognise "${values.medium}"; a custom channel group can sort it.`
      );
    } else if (expected && landed !== expected) {
      warn('ga4', `this lands in ${landed}, not ${expected}. ${explain(landed, values, ga4)}`);
    }
  }

  // Platform
  if (channel?.platform === 'google_ads') {
    warn(
      'ga4',
      'with Google Ads auto-tagging on, GA4 takes source, medium and campaign from the ad click. Tag only utm_content and utm_term in Google Ads.'
    );
  }

  const params = {
    utm_source: values.source,
    utm_medium: values.medium,
    utm_campaign: values.campaign,
    utm_content: values.content,
    utm_term: values.term,
    utm_id: values.utm_id,
  };
  const url = errors.length || !host ? null : buildUrl(destination, params);
  if (url && url.length > MAX_URL) {
    warn(
      'destination',
      `the link is ${url.length} characters. Some email clients cut links over ${MAX_URL}.`
    );
  }

  return { ok: errors.length === 0, errors, warnings, new: fresh, values, url, ga4: ga4Result };
}

function explain(landed, values, ga4) {
  const shop = new RegExp(ga4.shop_campaign, 'i');
  if (/Shopping/.test(landed) && shop.test(values.campaign)) {
    return `The campaign name matches GA4's shopping pattern ("shop" or "shopping"), so GA4 counts it as shopping. Reword that segment.`;
  }
  if (landed === 'Cross-network') return 'The campaign name contains "cross-network".';
  if (landed === 'Paid Other') {
    return `GA4 doesn't list "${values.source}" as a search, social, shopping or video site, so a paid medium falls to Paid Other.`;
  }
  return 'Check the source and medium pair.';
}

// ---------------------------------------------------------------- templates

/** URL parameter templates for a channel's ad platform, filled with the convention's values. */
export function platformTemplate(channel, values, platforms) {
  const platform = channel?.platform && platforms.platforms[channel.platform];
  if (!platform) return null;
  const fill = (template) =>
    template
      .replace(/\{source\}/g, values.source ?? '')
      .replace(/\{medium\}/g, values.medium ?? '')
      .replace(/\{campaign\}/g, values.campaign ?? '');
  return {
    platform: platform.name,
    where: platform.where,
    template: fill(platform.template),
    notes: [platform.auto_tagging, ...(platform.notes ?? [])].filter(Boolean),
    sources: platform.sources.map((s) => s.url),
  };
}

// ---------------------------------------------------------------- CSV

export const CSV_COLUMNS = [
  'id',
  'created',
  'status',
  'description',
  'channel',
  'source',
  'medium',
  'campaign',
  'content',
  'term',
  'destination',
  'url',
  'based_on',
];

/** RFC 4180 CSV to an array of objects keyed by the header row. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text ?? '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  const nonEmpty = rows.filter((r) => r.some((cell) => cell !== ''));
  if (!nonEmpty.length) return [];
  const [header, ...body] = nonEmpty;
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), r[i] ?? ''])));
}

const cell = (value) => {
  const s = String(value ?? '');
  // A leading = + - @ would run as a formula in a spreadsheet: prefix it with '.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(links) {
  return `${[CSV_COLUMNS.join(','), ...links.map((l) => CSV_COLUMNS.map((c) => cell(l[c])).join(','))].join('\n')}\n`;
}

/** The next link id: prefix + zero-padded counter, one more than the highest saved. */
export function nextId(links, prefix = 'lnk_') {
  const n = (links ?? []).reduce((max, l) => {
    const m = String(l.id ?? '').match(/(\d+)$/);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  return `${prefix}${String(n + 1).padStart(4, '0')}`;
}

// ---------------------------------------------------------------- lint the convention

/** A small JSON Schema (2020-12 subset) check: enough for the convention schema. */
export function schemaErrors(value, schema, root = schema, path = '') {
  const out = [];
  const at = path || '(root)';
  if (schema.$ref) {
    const target = schema.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce((o, k) => o[k], root);
    return schemaErrors(value, target, root, path);
  }
  if ('const' in schema && JSON.stringify(value) !== JSON.stringify(schema.const)) {
    out.push(`${at}: must be ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum && !schema.enum.includes(value)) {
    out.push(`${at}: must be one of ${schema.enum.join(', ')}`);
  }
  if (schema.oneOf) {
    const passing = schema.oneOf.filter((s) => schemaErrors(value, s, root, path).length === 0);
    if (passing.length !== 1) out.push(`${at}: must match exactly one allowed shape`);
  }
  const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  if (schema.type) {
    const ok = schema.type === 'integer' ? Number.isInteger(value) : schema.type === type;
    if (!ok) return [...out, `${at}: must be ${schema.type}`];
  }
  if (type === 'string') {
    if (schema.minLength && value.length < schema.minLength) out.push(`${at}: too short`);
    if (schema.maxLength && value.length > schema.maxLength) out.push(`${at}: too long`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      out.push(`${at}: "${value}" doesn't match ${schema.pattern}`);
    }
  }
  if (type === 'array') {
    if (schema.minItems && value.length < schema.minItems)
      out.push(`${at}: needs at least ${schema.minItems}`);
    if (schema.items)
      value.forEach((v, i) => out.push(...schemaErrors(v, schema.items, root, `${path}[${i}]`)));
  }
  if (type === 'object') {
    for (const key of schema.required ?? []) if (!(key in value)) out.push(`${at}: missing ${key}`);
    for (const [key, v] of Object.entries(value)) {
      const sub = schema.properties?.[key];
      if (sub) out.push(...schemaErrors(v, sub, root, path ? `${path}.${key}` : key));
      else if (schema.additionalProperties === false) out.push(`${at}: unknown key ${key}`);
    }
  }
  return out;
}

/** Schema errors plus contradictions the schema can't see. */
export function lintConvention(convention, { schema, ga4 } = {}) {
  const errors = schema ? schemaErrors(convention, schema) : [];
  const warnings = [];
  if (errors.length) return { ok: false, errors, warnings };
  const dup = (label, ids) => {
    const seen = new Set();
    for (const id of ids) {
      if (seen.has(id)) errors.push(`${label} "${id}" is listed twice`);
      seen.add(id);
    }
  };
  const mediums = convention.mediums.map((m) => m.id);
  const sources = convention.sources.map((s) => s.id);
  dup('Medium', mediums);
  dup('Source', sources);
  dup(
    'Channel group',
    convention.channels.map((g) => g.id)
  );
  dup(
    'Channel',
    allChannels(convention).map((c) => c.id)
  );
  dup(
    'Campaign segment',
    convention.campaign.segments.map((s) => s.name)
  );
  for (const s of convention.sources) {
    for (const m of s.mediums) {
      if (!mediums.includes(m))
        errors.push(`Source "${s.id}" pairs with medium "${m}", which is not on the mediums list`);
    }
  }
  for (const c of allChannels(convention)) {
    if (!mediums.includes(c.medium))
      errors.push(`Channel "${c.id}" uses medium "${c.medium}", which is not on the mediums list`);
    const named = c.source.fixed ? [c.source.fixed] : (c.source.one_of ?? []);
    for (const s of named) {
      const entry = convention.sources.find((x) => x.id === s);
      if (!entry)
        errors.push(`Channel "${c.id}" uses source "${s}", which is not on the sources list`);
      else if (!entry.mediums.includes(c.medium))
        errors.push(
          `Channel "${c.id}" pairs source "${s}" with medium "${c.medium}", which the sources list doesn't allow`
        );
    }
    if (c.source.any && !channelSources(convention, c).length) {
      warnings.push(
        `Channel "${c.id}" takes any source with medium "${c.medium}", but no source pairs with it yet`
      );
    }
    if (c.term?.pattern) {
      try {
        new RegExp(c.term.pattern);
      } catch {
        errors.push(`Channel "${c.id}" has a term pattern that is not a valid regular expression`);
      }
    }
    if (ga4) {
      for (const s of channelSources(convention, c)) {
        const landed = ga4Channel({ source: s, medium: c.medium, campaign: '' }, ga4);
        const expected = convention.mediums.find((m) => m.id === c.medium)?.ga4;
        if (expected && landed !== expected) {
          warnings.push(
            `Channel "${c.id}": ${s} / ${c.medium} lands in ${landed} in GA4, not ${expected}`
          );
        }
      }
    }
  }
  const kv = isKeyValue(convention);
  for (const s of convention.campaign.segments) {
    if (kv && !s.key) errors.push(`Segment "${s.name}" needs a key in the key_value preset`);
    if (s.type === 'closed' && !(s.values ?? []).length)
      errors.push(`Segment "${s.name}" is closed but lists no values`);
    if (s.values?.includes(placeholderFor(s)))
      errors.push(`Segment "${s.name}" lists "${placeholderFor(s)}", which is its placeholder`);
  }
  if (kv)
    dup(
      'Segment key',
      convention.campaign.segments.map((s) => s.key)
    );
  const pageUrls = (convention.pages ?? []).map((p) => p.url);
  for (const url of pageUrls) {
    if (!ownDestination(url, convention.domains))
      errors.push(`Page "${url}" is not on one of the domains (${convention.domains.join(', ')})`);
  }
  dup('Page', pageUrls);
  if (!hostOf(convention.default_destination))
    errors.push('default_destination is not a valid http or https address');
  else if (!isOwnHost(hostOf(convention.default_destination), convention.domains)) {
    warnings.push('default_destination is not on one of the domains');
  }
  return { ok: errors.length === 0, errors, warnings };
}
