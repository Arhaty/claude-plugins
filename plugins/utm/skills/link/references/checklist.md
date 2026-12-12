# Checking a link by hand

Use this only where `scripts/utm.mjs` can't run. Apply every step, in order, to the proposed
values, and stop at the first error in each field. These are the same rules the script applies
(`scripts/lib/core.mjs`).

## 1. Clean every value

Lowercase and trim. Remove accents (`é` to `e`). Turn spaces into `_`. Keep only `a-z`, `0-9`,
`_` and `-` (and `:` inside a key-value campaign). Collapse repeated `_`. Tell the user about
any value that changed.

## 2. Channel, source and medium

1. The channel `id` must be in `channels[].channels[]`. Otherwise: error, list the channels.
2. Medium: the channel's `medium` unless the user overrode it. It must be in `mediums[].id`.
3. Source: from the channel's `source` rule: `fixed` is that value, `one_of` is one of the
   list, `any` is any entry of `sources` whose `mediums` include the medium. It must be in
   `sources[].id`, **and** that entry's `mediums` must include the medium. A valid source alone
   is not enough.
4. A source that is one of the convention's `domains` is an error: internal links are never
   tagged.

## 3. Campaign

1. Segments are joined by `-`; words inside a segment by `_`. A segment never holds `-`.
2. The number of segments equals `campaign.segments.length`. With `key_value`, each part is
   `key:value`, every key appears once, in any order.
3. An unused segment holds its placeholder: `global` for a country segment, `any` for a
   language segment, `xx` for any other. A placeholder is refused for a segment with
   `required: true`.
4. `closed`: the value is one of `values`. `date`: `yyyy_mm`, month 01 to 12, the launch
   month. `country`: two letters on the ISO 3166-1 alpha-2 list in `data/iso.json` (and in
   `values`, if listed). `language`: two letters on the ISO 639-1 list there. `free`: any
   slug.
5. Warn when a word of the source or medium appears in the campaign name.

## 4. Content and term

- Content: a channel with no `content` key takes no content. With `content.open` false the
  value must be one of `content.values`. Otherwise any slug.
- Term: any slug; if the channel has `term.pattern`, the value must match it.

## 5. Destination

1. A full `http://` or `https://` address. Warn on `http`.
2. Error when the link sits on the team's own site (`placement` internal). Warn when unsure
   and the destination is on one of `domains`.
3. Warn when the destination's host is not one of `domains` or a subdomain of one.

## 6. Build the URL

Split off any `#fragment`. Remove any `utm_source`, `utm_medium`, `utm_campaign`,
`utm_content`, `utm_term` or `utm_id` already in the query. Append the non-empty values with
`&` (or `?` when there is no query) in that order, then put the fragment back. Warn when the
URL is longer than 2,000 characters.

## 7. GA4 channel

Go down this list and stop at the first match. Compare lowercase. "Paid medium" means the
medium matches `^(.*cp.*|ppc|retargeting|paid.*)$`. "Shop campaign" means the campaign
matches `^(.*(([^a-df-z]|^)shop|shopping).*)$`. The search, social, shopping and video lists
are `source_categories` in `data/ga4-channels.json`.
Source: <https://support.google.com/analytics/answer/9756891>.

| Channel                   | When                                                                                                                       |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Direct                    | source is `(direct)` and medium is `(not set)` or `(none)`                                                                 |
| Cross-network             | campaign contains `cross-network`                                                                                          |
| Paid Shopping             | (source on the shopping list or shop campaign) and paid medium                                                             |
| Paid Search               | source on the search list and paid medium                                                                                  |
| Paid Social               | source on the social list and paid medium                                                                                  |
| Paid Video                | source on the video list and paid medium                                                                                   |
| Display                   | medium is `display`, `banner`, `expandable`, `interstitial` or `cpm`                                                       |
| Paid Other                | paid medium                                                                                                                |
| Organic Shopping          | source on the shopping list, or shop campaign                                                                              |
| Organic Social            | source on the social list, or medium is `social`, `social-network`, `social-media`, `sm`, `social network`, `social media` |
| Organic Video             | source on the video list, or medium contains `video`                                                                       |
| Organic Search            | source on the search list, or medium is `organic`                                                                          |
| AI Assistant              | medium is `ai-assistant`                                                                                                   |
| Referral                  | medium is `referral`, `app` or `link`                                                                                      |
| Email                     | source or medium is `email`, `e-mail`, `e_mail` or `e mail`                                                                |
| Affiliates                | medium is `affiliate`                                                                                                      |
| Audio                     | medium is `audio`                                                                                                          |
| SMS                       | source or medium is `sms`                                                                                                  |
| Mobile Push Notifications | medium ends with `push` or contains `mobile` or `notification`, or source is `firebase`                                    |
| Unassigned                | nothing above matched                                                                                                      |

Warn when the result is Unassigned, or differs from the `ga4` the convention gives the medium.
For a channel with `platform: google_ads`, warn that auto-tagging overrides manual source,
medium and campaign in GA4, so only content and term should be tagged there.

## 8. New values

A campaign, content or term value that no row of `links.csv` has is **new**. Mark it.

## links.csv

One row per link, with this header, in this order:

```text
id,created,status,description,channel,source,medium,campaign,content,term,destination,url,based_on
```

- `id`: `lnk_` (or the convention's `utm_id.prefix`) and a four-digit counter, one above the
  highest saved: `lnk_0008`.
- `created`: today as `yyyy-mm-dd`. `status`: `active` or `archived`.
- `based_on`: the id of the link this one started from, or empty.
- Quote a value that holds a comma, a quote or a line break, and double any quote inside it.
  Put `'` before a value that starts with `=`, `+`, `-` or `@`, so a spreadsheet doesn't run
  it.
