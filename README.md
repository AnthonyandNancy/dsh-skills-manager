# dsh-skills-manager

English | [简体中文](README.zh.md)

`dsh-skills-manager` is a visual manager for **DSH Native Skills**. It keeps DSH's native Skill Registry, Loader, Runtime, discovery, progressive loading, and context injection as the source of truth. The plugin adds a Settings surface and a manual External Skills import pipeline with safe deduplication; it does not implement a second Skills runtime.

## Features

- Settings → Skills: search, view, create, edit, and delete DSH Native Skills.
- External Skills Import for Claude Code, OpenAI Codex, Cursor, and Gemini CLI.
- Canonical-path, content-fingerprint, and name-conflict deduplication.
- No overwrite of existing DSH skills and no modification of external source files.
- Bilingual UI that follows DSH's native Locale Runtime without a page reload.
- Responsive table with visual two-line Description clamping, per-row expansion, path tooltips, and a compact Actions menu.

## Screenshots

The main surface is the DSH Settings → Skills page. It contains a title row, a wrapped search/import toolbar, an adaptive import summary, and a fixed-layout Skills table designed for narrow Settings panels.

## Requirements

- DSH with the current web client Locale, Settings Slots, UI Primitives, and Client Modules packages.
- Node.js 20 or newer.
- A DSH Web profile with the native Skills service available.

## Installation

Install the published Bundle into a profile:

```bash
dsh plugin add dsh-skills-manager
```

For a separate verification profile:

```bash
dsh plugin --profile skills-test add dsh-skills-manager
dsh --profile skills-test --dump-config
```

The package declares `dsh.bundle` and ships `cordis.patch.yml`. DSH adds the bundle layer automatically and activates the Host plugin plus its browser client entry; no manual edit to `~/.dsh/cordis.patch.yml` is required.

## Usage

Open DSH Web and choose Settings → Skills. The navigation label follows the active DSH language: `技能` in Chinese and `Skills` in English. Changing Settings → Language updates the plugin UI live.

Descriptions are clamped to two visual lines. A More/展开 control appears only when the rendered text overflows; each row expands and collapses independently. Long paths stay ellipsized and are available through hover/focus tooltip text.

## External Skills Import

External import is manual only. Use the Scan External Skills action in the Settings UI to scan the supported external skill roots, then use the conflict-resolution page when needed. The Host never scans or imports those roots during plugin load. Import is intentionally explicit about conflict handling and only writes DSH-managed skill directories.

## Deduplication

Import classification uses three layers:

1. Canonical real path prevents the same source from being scanned twice.
2. Deterministic content fingerprints identify identical Skills from different roots.
3. Name conflicts are surfaced instead of silently overwriting a DSH-managed Skill.

## Safety

The plugin delegates all runtime behavior to DSH Native Skills. It does not replace the registry, loader, runtime, discovery, progressive loading, or context injection. Delete and import operations are fenced to DSH-managed roots; external source files are never deleted or overwritten. No npm `postinstall` hook scans Skills.

## Development

This repository contains the Host entry in `src/index.ts` and the DSH ModuleLoader client entry in `src/client/index.ts`. `@deepseek-ai/dsh-api-remotes` is a direct Client composition dependency and is included in the declared Client injection. A local DSH checkout can be selected with `DSH_CHECKOUT` for the build helper:

```bash
DSH_CHECKOUT=/path/to/deepseek-harness bash scripts/build.sh
```

## Build

```bash
pnpm run typecheck
pnpm run typecheck:client
pnpm run test
pnpm run build
pnpm pack
```

`prepack` builds both Host and Client artifacts and checks the Bundle metadata. The published tarball contains prebuilt `lib/index.js`, `lib/client.js`, declarations, `cordis.patch.yml`, both READMEs, and `LICENSE`. `lib/` is committed as well, so a git install (`dsh plugin add github:AnthonyandNancy/dsh-skills-manager`) needs no pnpm build approval; rebuild with `pnpm run build` and commit `lib/` before tagging a release.

The Host registers one exact `/api/skills-manager` Fetch route on DSH's shared `/api` channel. DSH's carrier owns the Host/Origin trust fence and browser-session authentication; the plugin does not create a server, transport, or request-trust policy. The client continues to use the existing CJS ModuleLoader and prebuilt `lib` architecture.

## Publish

After updating the version and verifying the tarball:

```bash
npm pack
npm publish
```

The client build remains a CJS closure factory that calls `window.__ModuleLoader__.load({ id: 'dsh-skills-manager', factory })`; it is not converted to a standalone browser ESM bundle.

## Compatibility

The verified development and compatibility baseline is DSH `0.3.0-rc.1`; stable `0.3.0` is not the validation target for this work. This baseline includes React 19, Cordis 4.2, and Schemastery 3.20. The package uses the DSH Locale Runtime (`ctx.locale.register`, `ctx.locale.bind`, and the locale-aware settings section slot), UI Primitives (`Button`, `Input`, `Menu`, and `Tooltip`), the shared Fetch route, and the current Bundle patch contract.

The plugin keeps DSH Native Skill Registry, Loader, Runtime, discovery, progressive loading, and context injection as the source of truth. It reads and writes through DSH-managed skill directories, does not scan external roots during plugin load, and only scans or imports external roots after the user explicitly starts the import action. The default preset scope is used when DSH provides it; if that scope cannot be acquired, the manager falls back to the global layer and reports the degradation.

Metadata follows the host seam that is available. On a legacy host that exposes `ctx.settings.register()`, successful namespace metadata is mirrored to the plugin-owned `$DSH_HOME/skills-manager/metadata.json` file. A host without that seam reads the plugin-owned file, so import history remains available across the seam change. This is plugin-owned mirroring; DSH does not automatically recover an old namespace into the new file.

Opening the skills directory remains capability and trust gated: the current session Remote is used when it provides the path capability, the older `connection.api.host.openPath()` facade is used when that is the only available carrier, and the control is unavailable when neither exists. Either path requires a loopback connection. Import and delete operations remain fenced to DSH-managed roots, and external source files are never overwritten or deleted.

Legacy compatibility notes for older releases:

- **Preset skill scope.** `agentPresets.standingKeyFor()` (≤0.1.6) or `agentPresets.acquireScope()` (≥0.1.7, a reference lease the plugin releases after every read). Neither available — or the preset unusable — the manager lists the global layer and says so in diagnostics.
- **Import metadata.** The legacy `ctx.settings.register()` namespace is mirrored into the plugin-owned file described above; hosts without that seam use the file directly. DSH 0.1.7's profile-patch form projection models composed entries rather than plugin-private data and does not restore the old namespace by itself.
- **Opening the skills folder.** The session Remote (`canOpenWorkspacePath` / `openWorkspacePath`) on releases that mount it, the older `connection.api.host.openPath()` facade on releases that still publish one, and no control at all when neither exists.
- **Chevron glyph.** `IconChevronDownOutlineMedium`/`Regular` (≥0.1.7) or `IconChevronDownOutline14` (≤0.1.6), resolved at runtime; a kit that ships none renders without the glyph.

The plugin's own devDependencies track the verified DSH release it is developed against (`0.3.0-rc.1`), with React 19, Cordis 4.2, and Schemastery 3.20, so type checks see the same contracts the Host enforces.

## License

BSD-3-Clause. See [LICENSE](LICENSE).
