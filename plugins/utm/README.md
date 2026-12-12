# utm

A Claude plugin for teams that tag their links with UTM parameters. You set the naming convention
once with `/utm:setup`, and Claude publishes a builder: a Claude artifact your team shares, with
every saved link in it and a form that checks each new one against the convention. Describe a link
in plain words ("Instagram story for the spring sale in Germany, pointing to the runners page"),
in the builder or in chat, and Claude fills the fields, reuses values your team already saved, and
refuses a value the convention doesn't allow.

Each link comes back with the GA4 default channel it will land in, so a link that would end up in
Unassigned shows up before anyone clicks it.

## Prerequisites

- Claude Code, Claude Cowork, or Claude chat with "Code execution and file creation" turned on
- macOS or Linux for Claude Code
- Node 20 or later makes the checks exact. It uses only Node built-ins; nothing is installed.
  Without Node the skill checks each link by hand against the same rules and says so.

## Install

```text
/plugin marketplace add arhaty/claude-plugins
/plugin install utm@arhaty
/utm:setup
```

## Two minutes

1. Run `/utm:setup`. It asks a few short rounds of questions: your brand, domains and main pages, how
   campaign names are built (pick a preset), which channels you use, and who approves a new
   value. It writes three files to a `utm/` folder and publishes the builder as an artifact.
   Share it with your team from Claude; anyone who saves links needs edit access.
2. Ask for a link:

   ```text
   /utm:link Instagram story for the spring sale in Germany, March 2026, to the runners page
   ```

   With the `geo` preset you get:

   ```text
   https://www.example.com/runners?utm_source=instagram&utm_medium=social&utm_campaign=de-spring_sale-2026_03&utm_content=story
   ```

   with a table of the five values, **new** next to the ones nobody saved before, and the GA4
   channel: Organic Social.

3. Say yes to save it to the builder, where the whole team sees it. Nothing is saved without a
   yes.

You don't have to type `/utm:link`: "make me a tracking link for the newsletter" starts the same
skill.

For a paid channel tied to an ad platform (Google Ads, Meta, LinkedIn, Microsoft Advertising), the
answer also gives the platform's URL parameter template, to paste once into the platform.

## The builder

The builder is where the team works. It has a links table with filters, a form that validates as
you type, and reference pages for the channels, the naming rules and the fields. Generate fills
the form from a description, and Download CSV exports every link.

It's a Claude artifact. Its storage holds the team's links, so a link saved from the form or from
`/utm:link` in chat shows up for everyone the artifact is shared with. When the convention
changes, `/utm:setup` publishes a new version of the same artifact.

Where Claude can't publish an artifact, links go to `utm/links.csv` and the builder is a local
file, `utm/builder.html`, to open in a browser. There, Save downloads an updated `links.csv` and
Generate gives you a `/utm:link` line to paste back.

## Presets

Every preset joins segments with `-` and words inside a segment with `_`. A segment that doesn't
apply is `global` for country, `any` for language, and `xx` for anything else.
Dates are the launch month.

| Preset          | Campaign name                                    | Example                                                  |
| --------------- | ------------------------------------------------ | -------------------------------------------------------- |
| `simple`        | campaign                                         | `spring_sale`                                            |
| `dated`         | campaign, date                                   | `spring_sale-2026_03`                                    |
| `geo`           | country, campaign, date                          | `de-spring_sale-2026_03`                                 |
| `geo_lang`      | country, language, campaign, date                | `ch-de-spring_sale-2026_03`                              |
| `multi_product` | country, language, product, campaign, date       | `de-de-trail_shoes-spring_sale-2026_03`                  |
| `full`          | country, language, product, goal, campaign, date | `de-de-trail_shoes-acquisition-spring_sale-2026_03`      |
| `key_value`     | the same segments, each with a key               | `geo:de-prd:trail_shoes-init:spring_sale-launch:2026_03` |

Countries are ISO 3166-1 alpha-2 and languages ISO 639-1, both lowercase. The presets come with
14 channels in 9 groups (paid search, paid social, email, organic social, partners, QR codes,
affiliates, display, video) for a fictional brand. Setup replaces the brand, the domains and any
channel you don't use.

## Files

Setup writes these to `utm/` in your folder. Nothing else is written outside it.

| File              | What it is                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| `convention.json` | The rules: campaign segments, channels, mediums, sources, closed lists, the approver, and the builder artifact. |
| `CONVENTION.md`   | The same rules as a page to share with people who don't use Claude.                                             |
| `links.csv`       | Every saved link, one row each, when there's no builder artifact. Otherwise an export.                          |
| `builder.html`    | The builder as a local file, where no artifact can be published.                                                |

`convention.json` follows [schemas/convention.schema.json](schemas/convention.schema.json). Change
it through `/utm:setup`, which checks it and writes `CONVENTION.md` again.

`pages` is optional: the pages links usually point to, each a `url` on one of your `domains` and
a short `label`. Setup can read them from your `sitemap.xml`. With `pages`, a link described as
"to the pricing page" goes to that page, and the builder's Destination URL lists them by label.
Without it, every link goes to `default_destination` unless you give a URL.

`links.csv` has these columns, in this order:

```text
id,created,status,description,channel,source,medium,campaign,content,term,destination,url,based_on
```

`based_on` is the id of the saved link a new one started from. A cell that starts with `=`, `+`,
`-` or `@` is written with a leading `'` so a spreadsheet doesn't run it as a formula.

## The rules it checks

A link is refused when:

- the source or medium doesn't belong to the channel, or a fixed source was changed
- a campaign segment is missing, outside its closed list, or not a valid ISO code or date
- content or term breaks the channel's list or pattern
- the destination isn't an `http` or `https` address
- the link sits on one of your own pages: tags on internal links start a new session in GA4

It gets a warning when the campaign name repeats the source or medium, the destination isn't one
of your domains, GA4 would put it in Unassigned or in a channel other than the expected one, or
the URL is over 2,000 characters.

You can run the checks yourself:

```bash
node ~/.claude/plugins/marketplaces/arhaty/plugins/utm/scripts/utm.mjs validate --convention utm/convention.json --links utm/links.csv --json '{"channel":"newsletter","segments":{"country":"de","campaign":"spring_sale","date":"2026_03"},"destination":"https://www.example.com/"}'
```

## Learn more

The [UTM tracking guide](https://arhaty.com/guides/utm-tracking?utm_source=github&utm_medium=referral&utm_campaign=claude_plugins&utm_content=utm_readme)
covers UTMs from the basics to rolling a convention out across a team.

## Privacy

utm has no server and no telemetry, and its scripts make no network calls. Your links are kept in
the builder artifact's storage in Claude, readable by whoever you share the artifact with. The
convention is in your `utm/` folder and in the artifact's page. Without an artifact, everything
stays in your `utm/` folder. The builder's Generate button
in an artifact sends the description you typed and your convention to Claude, as any message to
Claude does. The local builder makes no requests at all.

The builder shows the Arhaty logo and a "Made by Arhaty" link at the bottom of its sidebar, and
setup ends with a link to the UTM tracking guide. Both are plain links: nothing is loaded from
them unless you click.

## What it does not do

- Short links, QR codes or analytics.
- Calls to GA4, Google Ads, Meta, LinkedIn or any other API. Templates are text to paste.
- Accounts or permissions. Anyone who can edit the files can change the convention.
- Auditing the UTM values already in your GA4 data. That would be a reasonable next step.

## Limitations

- **GA4 changes its channel rules.** The mapping follows Google's
  [default channel group](https://support.google.com/analytics/answer/9756891) and its source
  list as of December 2026, applied in the order the page lists them. Google doesn't say in words
  that the first matching rule wins; the plugin assumes it does.
- **Ad platform macros.** Only macros confirmed on each platform's own documentation are used.
  Meta's `{{site_source_name}}` and `{{placement}}`, and Microsoft's `{Campaign}`, `{AdGroup}`
  and `{QueryString}`, couldn't be confirmed and are listed as unconfirmed in
  [data/ad-platforms.json](data/ad-platforms.json).
- **Google Ads with auto-tagging on**: GA4 takes source, medium and campaign from the ad click
  ([Google Ads help](https://support.google.com/google-ads/answer/3095550)), so the template only
  sets content and term.

## Sources

| What                               | Where                                                                                                       |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| GA4 default channel group          | <https://support.google.com/analytics/answer/9756891>                                                       |
| Google Ads ValueTrack parameters   | <https://support.google.com/google-ads/answer/6305348>                                                      |
| Google Ads final URL suffix        | <https://support.google.com/google-ads/answer/9054021>                                                      |
| Google Ads auto-tagging            | <https://support.google.com/google-ads/answer/3095550>                                                      |
| Meta URL parameters                | <https://developers.facebook.com/documentation/ads-commerce/instagram/ads-api/guides/url-tags-for-tracking> |
| LinkedIn tracking parameters       | <https://www.linkedin.com/help/lms/answer/a5968064>                                                         |
| Microsoft Advertising URL tracking | <https://learn.microsoft.com/en-us/advertising/guides/url-tracking-upgraded-urls>                           |
| ISO 3166-1 alpha-2 country codes   | <https://github.com/datasets/country-list>                                                                  |
| ISO 639-1 language codes           | <https://github.com/datasets/language-codes>                                                                |

Inter is by The Inter Project Authors, under the [SIL Open Font License](assets/fonts/OFL.txt).
