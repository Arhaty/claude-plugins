---
name: link
description: Build a UTM tracking link or campaign URL from a plain description, checked against the team's convention in utm/convention.json
argument-hint: <describe the link>
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/utm.mjs" validate *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/utm.mjs" channel *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/utm.mjs" template *)
  - Read
  - Glob
  - Grep
---

# Build a tracking link

The user describes a link in their own words ("Instagram story for the spring sale in Germany,
pointing to the runners page"). You map the description to the team's convention. **You only
map: the rules are applied by `scripts/utm.mjs`, or, where it can't run, by the checklist in
[references/checklist.md](references/checklist.md), step by step.** Never call a value valid
because it looks right.

## 1. Find the convention

Read `utm/convention.json` and `utm/links.csv` in the working folder. If the folder has another
name, `Glob` for `**/convention.json` and use the one whose `$schema` ends in
`plugins/utm/schemas/convention.schema.json`. With no convention, say so in one line and offer
`/utm:setup`. Don't build a link without one.

**Where the links are.** If `convention.json` has an `artifact`, the team's links are in that
builder artifact's storage, in the collection `links`: read them all with your artifact
storage tool and save them to a file in the scratch area as JSON (an array, or one document
per line). That file is the `--links` below. `links.csv` is then only an old export. Without
an `artifact`, the links are `utm/links.csv`, which may not exist yet: then nothing is saved
and every value is new.

## 2. Map the description

Work out: `channel` (a channel `id`), `source` (only if the channel allows several), the
campaign (`segments` as `{ name: value }`, or `campaign` for the simple preset), `content`,
`term`, `destination`, and `placement` (`internal` if the link sits on one of the team's own
sites, `unsure` if you can't tell, otherwise leave it out).

- **Start from the closest saved link** in `links.csv`: same channel, same campaign, similar
  description. Reuse its channel, campaign and content whenever they fit. Invent a value only
  when nothing saved fits.
- Words inside a segment are joined by `_`; a segment that doesn't apply is `global` for country, `any` for language, `xx` otherwise; dates are
  the launch month as `yyyy_mm`. Never put the source, medium or channel in the campaign name.
- **Pick the destination.** If the convention has `pages`, set `destination` to the page the
  description names or implies ("the trail running guide" is the page labelled that way). If
  none fits, use a URL the user gave, or leave `destination` out so it falls back to
  `default_destination`. Never invent a URL, and never use one off the convention's `domains`.
- If the description implies several links (one per network, one per creative), say so and
  build each one as a batch.
- If the description can't be matched to a channel, list the channels and ask. Don't guess.

## 3. Check it

Where the script runs (Claude Code, or a sandbox with Node 20 or later):

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/utm.mjs" validate --convention utm/convention.json --links utm/links.csv --json '<proposal>'
```

`${CLAUDE_PLUGIN_ROOT}` is this plugin's folder; where it isn't set, the script is
`scripts/utm.mjs` two levels above this file. The result has `errors`, `warnings`, `new` (the
fields with a value not saved before), `values`, `url` and `ga4.channel`. Exit code 1 means
errors.

Where it can't run (no Node, no file access to the plugin), apply
[references/checklist.md](references/checklist.md) yourself, every step, and say in the answer:
"Checked by hand against the convention; the script couldn't run here."

**An error blocks the link.** A value outside a closed list is refused: show the allowed
values. Don't swap in a value the user didn't ask for; ask which one they meant.

## 4. Show the result

For each link:

1. The final URL, in a code block.
2. A table of `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, each with
   its value, and **new** next to each field listed in `new`.
3. **The GA4 channel it lands in**, from `ga4.channel`, with any GA4 warning in plain words
   (Unassigned, a "shop" campaign that moves to a shopping channel, a paid medium on a source
   GA4 doesn't list).
4. What it started from: "Started from lnk_0007, the March Instagram story", or "Nothing
   similar saved, so this is new."
5. Which page it points to, by its label from `pages` ("Points to Trail running guide"), or
   that it uses the default destination, so the user can correct it.
6. Every warning, naming the field and the fix.

**For a paid channel with a `platform`** (`google_ads`, `meta`, `linkedin`, `microsoft_ads`),
also give the platform's URL parameter template: the link is built once in the ad platform,
not by hand per ad.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/utm.mjs" template --convention utm/convention.json --json '<proposal>'
```

Without the script, read the platform in `data/ad-platforms.json` and fill its `template`.
Give its notes, and for Google Ads say plainly that with auto-tagging on GA4 takes source,
medium and campaign from the ad click, so only content and term are tagged there. Never offer
a macro listed under `unconfirmed`.

## 5. Save only on a yes

Ask whether to save. **Never save without a yes for that link.** On yes:

**With a builder artifact**, build the row and write it to the artifact:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/utm.mjs" append --convention utm/convention.json --links <stored links file> --dry-run --json '<proposal with "description" and "based_on">'
```

It checks again and refuses if there is an error. Write its `row` to the artifact's storage
as the new document `links/<row.id>`, then give the builder's link: the team sees the link
there at once. Without the script, build the row yourself in the column order of
[references/checklist.md](references/checklist.md#linkscsv), with the next free id.

**Without one**, append to `links.csv`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/utm.mjs" append --convention utm/convention.json --links utm/links.csv --json '<proposal with "description" and "based_on">'
```

`append` checks again and refuses, writing nothing, if there is an error. Without the script,
append one row to `links.csv` yourself in the column order of
[references/checklist.md](references/checklist.md#linkscsv), creating the file with its header
if it is missing. Then offer to publish the builder with `/utm:setup`, so the team has one
place for its links.

## The builder app

The builder is the team's page for its links: a links table, a form that checks as you type
and asks Claude to fill the fields, and the convention's reference pages.

- **As a Claude artifact** (the usual case): `/utm:setup` publishes it and saves it in
  `convention.json` as `artifact`. When the user wants to browse links or click instead of
  type, give them its link. If there's no `artifact` yet and you can publish one, publish it
  as `/utm:setup` does under "Publish the builder".
- **As a local file**, where no artifact can be published: run `node "${CLAUDE_PLUGIN_ROOT}/scripts/utm.mjs" builder --convention
utm/convention.json --links utm/links.csv --out utm/builder.html`, or copy
  `assets/builder.html` to `utm/builder.html` and put
  `{"convention": <convention.json>, "links": [<rows of links.csv as objects>]}` between
  `<script type="application/json" id="utm-data">` and its `</script>`, writing each `<` as
  `\u003c`. Tell the user to open it in a browser. Its Save downloads an updated `links.csv`;
  Generate hands the description back to you.

To open the builder with a link already filled in, add `"prefill": <proposal>` to the data.

## Limits

- Never edit `convention.json` here. A new source, medium, channel or closed value goes
  through `/utm:setup` and the approver named in the convention.
- Never tag a link between the team's own pages.
