# opencode-skills-marketplace

Marketplace support for OpenCode skills. Add a Claude/Copilot-style marketplace
(a Git repo with `.claude-plugin/marketplace.json`), pick the packages you want,
and keep them up to date automatically.

## Install

```sh
opencode plugin add github:miguelcorderocollar/opencode-skills-marketplace
```

Git access uses your existing credentials, so private repos work if `git`/`gh` can clone them.

## Use

In OpenCode type `/marketplace` (or open the command palette and search "Skills marketplace"):

- **Add marketplace**: `owner/repo`, a Git URL or a local path; add `#branch` to pin.
- **Packages**: toggle packages on and off. Skills appear without a restart.
- **Update now**, **Settings** (auto-update, interval), **Status**.

By default marketplaces are checked at startup and every 24 hours.

CLI (same state, usable outside OpenCode):

```sh
opencode-skills-marketplace add acme/team-skills
opencode-skills-marketplace enable acme-team-skills some-package another-package
opencode-skills-marketplace update
```

## How it works

- Config: `~/.config/opencode/skills-marketplace.json`; cache: `~/.local/share/opencode/skills-marketplace`.
- Only skills of enabled packages are registered. Folders such as `cowork/` are not scanned unless a package lists them.
- Duplicate skill IDs are skipped with a warning; existing OpenCode skills win.
- Updates run `git fetch --depth 1` into a cache owned by the plugin.
- Only git/relative-path package sources are supported; npm sources are listed as unsupported.

Auto-updating means whatever lands in a marketplace repo runs in your agent. Pin with `#<commit>` or turn off auto-update to control that.

## Future: native OpenCode support

OpenCode has no built-in marketplace concept yet. This plugin exists to fill that gap and
should be retired once OpenCode supports it natively.

Track: [anomalyco/opencode#28696](https://github.com/anomalyco/opencode/issues/28696) (marketplace request).
It was closed as "not planned" on 2026-11-12 to keep the tracker focused, but a maintainer
[replied on 2026-11-16](https://github.com/anomalyco/opencode/issues/28696#issuecomment-6931979175)
that a plugin marketplace is on the roadmap and should land within a month or two.
Watch the issue and OpenCode release notes for it.

When a native marketplace ships, check whether native support covers Git-hosted `marketplace.json` catalogs,
per-package selection and automatic updates. If it does, deprecate this plugin and point users to the built-in feature.

## Development

```sh
npm install && npm run typecheck && npm test
```
