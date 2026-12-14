# Agy-Context-Saver

[![npm version](https://img.shields.io/npm/v/agy-context-saver.svg)](https://www.npmjs.com/package/agy-context-saver)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-Zensical-purple.svg)](https://paragon-ux.github.io/Agy-Context-Saver/)
[![CI](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml/badge.svg)](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml)
[![CodeQL](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql)

Agy-Context-Saver packages two distinct modules for Google Antigravity on Linux, macOS, and Windows (Node.js 22 or newer, zero external npm dependencies):

- **ACS-Transcript (`agy-context transcript`):** A local recall, forensics, and export CLI for Antigravity's JSONL session logs. It inspects conversations 4.26x faster with 85% fewer turns, 49% less delivered context, and zero stdout spillovers while preserving exact step-level recall after `/compact`. It sits behind an isolated module boundary (`lib/transcript-core.mjs`) so it does not depend on hook governance and can be extracted into a standalone tool later.
- **Core ACS (`agy-context` + `PreToolUse` hook + RTK `>= 1.1.0`):** Active-session context protection that compresses noisy terminal output through RTK, bounds large workspace file reads, guards protected state and configuration files, and backs off background-task polling loops.

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](docs/assets/transcript-cli-benchmark.svg)

## Quickstart

Requires Node.js 22 or newer and Google Antigravity 2.0+. Setup installs both Core ACS and ACS-Transcript, using an existing RTK 1.1.0+ binary or downloading a SHA-256-verified binary automatically. Run `agy-context setup` (rather than `agy plugin install` alone) to provision RTK, install the `agy-context` CLI shims, and register the global `PreToolUse` hook across top-level sessions, subagents, and `/swarm` workers.

```bash
# Install Core ACS (PreToolUse hook + RTK) and ACS-Transcript (agy-context CLI)
npx --package=agy-context-saver agy-context setup

# Verify installation and active policy status
npx --package=agy-context-saver agy-context status
```

Reload Antigravity Desktop IDE or start a new session after setup or uninstall finishes so hook registrations activate or clear from memory cleanly. Disabling `agy-context-saver` in Antigravity Customizations (or via `agy plugin disable agy-context-saver`) pauses the Core ACS `PreToolUse` hook automatically while leaving `agy-context transcript` available from the terminal. For shell PATH configuration, local checkout setup, v1.x upgrades, and clean uninstallation, see the [Installation and setup guide](https://paragon-ux.github.io/Agy-Context-Saver/installation/).

## ACS-Transcript (`agy-context transcript`)

Google Antigravity writes conversation history as raw JSON Lines files on disk without a dedicated transcript tool. Inspecting those logs by hand means locating session IDs across separate folders, matching cut-off outputs between compact and full logs, and risking `~10 KiB` stdout spillovers.

ACS-Transcript reads those same local logs within a `9,200`-byte inline ceiling: discovering sessions and child worker teams (`list`), checking turns, errors, masked exit-0 failures, and background-task counts (`health`), searching both content and `tool_calls` with match-centered `[L#]` line summaries (`query --summary`), running bounded local `jq` counts and joins (`analyze`), extracting exact fields or line slices (`step`), and exporting readable local Markdown snapshots (`export --user-export`). When Core ACS is also active, the `PreToolUse` hook adds automatic `--id` binding inside chat and enforces optional parent-to-child `access` policies.

In a matched live 214-step session audit (same Antigravity model, setup, and prompt; `N=3` median), ACS-Transcript finished in `78 s` (`76 s` to `78 s`) across `7` turns with `0` stdout spillovers and `191.5 KB` delivered (`148.0 KB` to `215.3 KB`), compared to `332 s` across `47` turns with `25` spillovers and `372.9 KB` delivered in native Antigravity (`4.26x` faster wall time, `85%` fewer turns, and `49%` less delivered context). Cutting the payload nearly in half keeps the active context window open for ongoing work while letting agents recover exact pre-compaction commands, masked failures, and file slices that `/compact` summaries drop. Delivered output bytes are not model token counts, and results vary by task and model.

For the side-by-side comparison diagram, eight-iteration benchmark breakdown, output budgets, and locked architecture invariants, see the [ACS-Transcript vs. native Antigravity guide](https://paragon-ux.github.io/Agy-Context-Saver/transcript-cli/).

### Export a conversation

Ask Antigravity to export the current conversation for review or handoff. ACS-Transcript writes a local Markdown snapshot directly from the same zero-dependency CLI (no external exporter or separate runtime required) after explicit user approval, saving non-overwriting indexed files (`<convId>.md`, `<convId>-2.md`, `<convId>-3.md`, mode `0600` on POSIX) into `~/.gemini/transcripts` (auto-created with mode `0700` on first approved export) and returning only the path and step receipt so the transcript body never enters model context.

The default Context level (`--level 2`) includes dialogue, cleaned system messages, checkpoints, errors, and compact tool activity. Request conversation only (`--level 1`) or full recorded tool details (`--level 3`) when needed, and request recorded thinking (`--include-thinking`) separately. The exporter balances Markdown code fences and HTML comments per step, strips Antigravity host transport headers, and falls back to `logs/chunks/` when consolidated logs are absent. For external sharing, pass `--redact` and `--redact-paths` for best-effort secret and local-path redaction (ACS-Transcript also warns on stderr when potential secrets appear without `--redact`) and review the exported file before sharing. Exports come from recorded JSONL logs rather than a native database dump.

```bash
# Inside Antigravity chat (pass an explicit <convId> in a standalone terminal)
agy-context transcript export current --user-export --level 2 --redact --redact-paths
```

## Core ACS (`agy-context` + hook + RTK)

Core ACS layers a lightweight `PreToolUse` hook and RTK (`>= 1.1.0`) proxy on top of Google Antigravity's native shell, file, and background-task tools during live sessions rather than replacing them. It compresses noisy test, build, lint, container, and `git` output through RTK while leaving precision inspection tools lossless, keeps large workspace file reads bounded to explicit slices, blocks shell and file mutations targeting protected hook and configuration paths, prevents background polling loops, and lets parent sessions restrict child transcript access:

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](docs/assets/default-vs-context-saver.svg)

## Documentation

Read the full documentation at [paragon-ux.github.io/Agy-Context-Saver](https://paragon-ux.github.io/Agy-Context-Saver/):

**ACS-Transcript (`agy-context transcript`)**

- [ACS-Transcript vs. native Antigravity](https://paragon-ux.github.io/Agy-Context-Saver/transcript-cli/)
- [CLI and hook reference](https://paragon-ux.github.io/Agy-Context-Saver/tools/)

**Core ACS (`agy-context` + hook + RTK)**

- [Lifecycle governance and transcript access control](https://paragon-ux.github.io/Agy-Context-Saver/governance/)
- [Architecture and internals](https://paragon-ux.github.io/Agy-Context-Saver/architecture/)
- [RTK support matrix](https://paragon-ux.github.io/Agy-Context-Saver/RTK-SUPPORT-MATRIX/)
- [Installer hardening policy](https://paragon-ux.github.io/Agy-Context-Saver/INSTALLER-HARDENING/)

**Setup and project**

- [Overview](https://paragon-ux.github.io/Agy-Context-Saver/)
- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/)
- [Publishing and verification](https://paragon-ux.github.io/Agy-Context-Saver/publishing/)
- [Product roadmap](https://paragon-ux.github.io/Agy-Context-Saver/roadmap/)

For multi-agent cohort planning and SHA-256 proof bundling, see the companion [Agy-Squad](https://paragon-ux.github.io/Agy-Squad/) plugin.

## License

MIT License. Copyright (c) 2026 paragon-ux.
