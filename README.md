# Arhaty Claude Code plugins

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/arhaty/claude-plugins/badge)](https://scorecard.dev/viewer/?uri=github.com/arhaty/claude-plugins)

A Claude Code plugin marketplace. Add it once, then install the plugins you want:

```text
/plugin marketplace add arhaty/claude-plugins
/plugin install <plugin>@arhaty
```

| Plugin                    | What it does                                                                                                                                | Install                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| [canon](plugins/canon/)   | A spec, build, review, canon workflow: specs plan the work, `docs/canon/` records how the project works today, hooks enforce the git rules. | `/plugin install canon@arhaty`  |
| [write](plugins/write/)   | Drafts and edits text other people will read, in the project's voice, and strips AI writing tells.                                          | `/plugin install write@arhaty`  |
| [pulse](plugins/pulse/)   | A row above the prompt listing your cloud sessions that are running, queued or waiting on you, each linked to claude.ai/code.               | `/plugin install pulse@arhaty`  |
| [utm](plugins/utm/)       | Builds UTM tracking links from a plain description, checked against the team's naming convention, with the GA4 channel each lands in.       | `/plugin install utm@arhaty`    |
| [budget](plugins/budget/) | A subscription budget as a claude.ai dashboard: actuals from your connectors, forecast, versions and variance, channel by channel.          | `/plugin install budget@arhaty` |

Before installing canon, check its [prerequisites](plugins/canon/README.md#prerequisites) and
[limitations](plugins/canon/README.md#limitations).

Each plugin has its own README, version and changelog. Releases are tagged per plugin
(`canon-v0.1.0`).

## Updating

```text
/plugin marketplace update arhaty
/plugin update <plugin>@arhaty
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
