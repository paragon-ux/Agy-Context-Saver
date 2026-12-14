# Agy-Context-Saver

[![npm version](https://img.shields.io/npm/v/agy-context-saver.svg)](https://www.npmjs.com/package/agy-context-saver)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-Zensical-purple.svg)](https://paragon-ux.github.io/Agy-Context-Saver/)
[![CI](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml/badge.svg)](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml)
[![CodeQL](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql)

Agy-Context-Saver is a PreToolUse execution hook and local transcript CLI for Google Antigravity on Linux, macOS, and Windows (Node.js 22 or newer, zero external npm dependencies). It pairs RTK (1.1.0 or newer) shell compression, bounded file reads, and background-task backoff with `agy-context transcript`, a local CLI that inspects Antigravity logs 4.26x faster with 85% fewer turns, 49% less context payload, and zero stdout spillovers while keeping exact step-level recall intact even after `/compact`.

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](docs/assets/transcript-cli-benchmark.svg)

## Quickstart

Requires Node.js 22 or newer and Google Antigravity 2.0+. Setup uses an existing RTK 1.1.0+ installation or downloads a SHA-256-verified binary automatically. Run `agy-context setup` (rather than `agy plugin install` alone) to provision RTK, install the `agy-context` CLI shims, and register the global `PreToolUse` hook so subagents and `/swarm` workers stay governed.

```bash
# Install the plugin, PreToolUse hook, and agy-context CLI
npx --package=agy-context-saver agy-context setup

# Verify installation and active policy status
npx --package=agy-context-saver agy-context status
```

Reload Antigravity Desktop IDE or start a new session after setup or uninstall finishes so hook registrations activate or clear from memory cleanly. Disabling `agy-context-saver` in Antigravity Customizations (or via `agy plugin disable agy-context-saver`) also pauses the `PreToolUse` hook automatically. For shell PATH configuration, local checkout setup, v1.x upgrades, and clean uninstallation, see the [Installation and setup guide](https://paragon-ux.github.io/Agy-Context-Saver/installation/).

## Transcript CLI vs. native Antigravity

Google Antigravity stores conversation history as raw JSON Lines files on disk without a dedicated transcript tool. Inspecting those logs by hand means locating session IDs across separate folders, matching cut-off outputs between compact and full logs, and risking `~10 KiB` stdout spillovers.

`agy-context transcript` reads those same local logs within a `9,200`-byte inline ceiling: discovering sessions and child worker teams (`list`), checking turns, errors, masked exit-0 failures, and background-task counts (`health`), searching both content and `tool_calls` with match-centered `[L#]` line summaries (`query --summary`), running bounded local `jq` counts and joins (`analyze`), extracting exact fields or line slices (`step`), governing child access (`access`), and exporting readable local Markdown snapshots (`export --user-export`).

In a matched live 214-step session audit (same Antigravity model, setup, and prompt; `N=3` median), `agy-context transcript` finished in `78 s` (`76 s` to `78 s`) across `7` turns with `0` stdout spillovers and `191.5 KB` delivered (`148.0 KB` to `215.3 KB`), compared to `332 s` across `47` turns with `25` spillovers and `372.9 KB` delivered in native Antigravity (`4.26x` faster wall time, `85%` fewer turns, and `49%` less delivered context). Cutting the payload nearly in half keeps the active context window free for ongoing work while letting agents recover exact pre-compaction commands, masked failures, and file slices that `/compact` summaries drop. Delivered output bytes are not model token counts, and results vary by task and model.

For the side-by-side comparison diagram, eight-iteration benchmark breakdown, output budgets, and locked architecture invariants, see the [Transcript CLI vs. native Antigravity guide](https://paragon-ux.github.io/Agy-Context-Saver/transcript-cli/).

### Export a conversation

Ask Antigravity to export the current conversation for review or handoff. `Agy-Context-Saver` writes a local Markdown snapshot directly from the same zero-dependency CLI (no external exporter or separate runtime required) after explicit user approval, saving non-overwriting indexed files (`<convId>.md`, `<convId>-2.md`, `<convId>-3.md`, mode `0600` on POSIX) into `~/.gemini/transcripts` (auto-created with mode `0700` on first approved export) and returning only the path and step receipt so the transcript body never enters model context.

The default Context level (`--level 2`) includes dialogue, cleaned system messages, checkpoints, errors, and compact tool activity. Request conversation only (`--level 1`) or full recorded tool details (`--level 3`) when needed, and request recorded thinking (`--include-thinking`) separately. The exporter balances Markdown code fences and HTML comments per step, strips Antigravity host transport headers, and falls back to `logs/chunks/` when consolidated logs are absent. For external sharing, pass `--redact` and `--redact-paths` for best-effort secret and local-path redaction (ACS also warns on stderr when potential secrets appear without `--redact`) and review the exported file before sharing. Exports come from recorded JSONL logs rather than a native database dump.

```bash
# Inside Antigravity chat (pass an explicit <convId> in a standalone terminal)
agy-context transcript export current --user-export --level 2 --redact --redact-paths
```

## How Agy-Context-Saver guards a default session

Agy-Context-Saver layers a lightweight pre-tool hook on top of Google Antigravity's native shell, file, and background-task tools rather than replacing them. It compresses noisy terminal output through RTK, keeps workspace file reads focused, blocks shell and file mutations targeting protected hook and configuration paths, prevents background polling loops, and lets parent sessions control child transcript access:

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](docs/assets/default-vs-context-saver.svg)

## Documentation

Read the full documentation at [paragon-ux.github.io/Agy-Context-Saver](https://paragon-ux.github.io/Agy-Context-Saver/):

- [Overview](https://paragon-ux.github.io/Agy-Context-Saver/)
- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/)
- [CLI and hook reference](https://paragon-ux.github.io/Agy-Context-Saver/tools/)
- [Transcript CLI vs. native Antigravity](https://paragon-ux.github.io/Agy-Context-Saver/transcript-cli/)
- [Lifecycle governance and transcript access control](https://paragon-ux.github.io/Agy-Context-Saver/governance/)
- [Architecture and internals](https://paragon-ux.github.io/Agy-Context-Saver/architecture/)
- [Installer hardening policy](https://paragon-ux.github.io/Agy-Context-Saver/INSTALLER-HARDENING/)
- [RTK support matrix](https://paragon-ux.github.io/Agy-Context-Saver/RTK-SUPPORT-MATRIX/)
- [Publishing and verification](https://paragon-ux.github.io/Agy-Context-Saver/publishing/)
- [Product roadmap](https://paragon-ux.github.io/Agy-Context-Saver/roadmap/)

For multi-agent cohort planning and SHA-256 proof bundling, see the companion [Agy-Squad](https://paragon-ux.github.io/Agy-Squad/) plugin.

## License

MIT License. Copyright (c) 2026 paragon-ux.
