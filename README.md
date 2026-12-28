<p align="center">
  <img src="https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/assets/logo.svg" width="140" alt="Agy-Context-Saver shield crest">
</p>

<h1 align="center">Agy-Context-Saver</h1>

<p align="center"><strong>Keep sessions lean. Recall any turn after compaction.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/agy-context-saver"><img src="https://img.shields.io/npm/v/agy-context-saver.svg" alt="npm version"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://paragon-ux.github.io/Agy-Context-Saver/"><img src="https://img.shields.io/badge/docs-Zensical-purple.svg" alt="Docs"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml"><img src="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql"><img src="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql/badge.svg" alt="CodeQL"></a>
</p>

Agy-Context-Saver keeps Google Antigravity sessions lean on Linux, macOS, and Windows (Node.js 22+, zero external npm dependencies):

- **Core ACS (live session protection):** Compresses noisy build, test, lint, and git sync output through [RTK](https://github.com/rtk-ai/rtk), bounds large file reads, stops runaway polling loops (while allowing a first expected-completion timer for direct subagents), and protects config files.
- **ACS-Transcript (search, telemetry, and export):** Searches Antigravity JSONL logs in place, reports token usage, timing, and auto vs. manual compactions, and exports Markdown snapshots without flooding context.
- **Compact agent reference wiki:** Splits deep agent guidance into 10 local topic pages (under 5 KiB each, verified offline and live) so Antigravity loads only the page it needs.

## What you type

Nothing new. Chat as usual and ask for what you need, such as "what command did I run before compaction?" or "export this conversation as Markdown". The model runs `agy-context transcript` commands automatically. You can also run the query, health, and export commands directly in a terminal.

## Quickstart

Requires Node.js 22+ and Google Antigravity 2.0+. Setup reuses an existing RTK 1.1.0+ binary or downloads a SHA-256-verified one automatically. Run `agy-context setup` (not `agy plugin install` alone), then reload Antigravity after setup or uninstall so hooks update cleanly.

```bash
npx --package=agy-context-saver agy-context setup
npx --package=agy-context-saver agy-context status
```

See [What setup changes on your machine](https://paragon-ux.github.io/Agy-Context-Saver/installation/#what-setup-changes-on-your-machine) for every file setup touches.

### To undo it

```bash
# Pause live hook (transcript CLI keeps working)
agy plugin disable agy-context-saver

# Remove hooks, shims, and plugin registration (add --restore-backups to restore prior entries)
npx --package=agy-context-saver agy-context uninstall
```

Reload Antigravity after uninstalling so cached hooks clear.

## Benchmark

Single matched 214-step audit using the same model, setup, and prompt (improving on an earlier three-run median of 78 s and 191.5 KB):

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/transcript-cli-benchmark.svg)

| Metric | Native Antigravity | With ACS-Transcript |
| :--- | ---: | ---: |
| Wall time | 332 s | 47 s (7.06x faster) |
| Model turns | 47 | 7 (85% fewer) |
| Delivered output | 372.9 KB | 131.3 KB (65% less) |

Delivered output bytes are not model token counts; results vary by task and model. Read the full nine-iteration benchmark in [ACS-Transcript vs. native Antigravity](https://paragon-ux.github.io/Agy-Context-Saver/transcript-cli/).

## Choose your guide

- [Core ACS guide](https://paragon-ux.github.io/Agy-Context-Saver/core-acs/): Live session protection, RTK compression, file bounds, timers, agent wiki layout, and child access controls.
- [ACS-Transcript guide](https://paragon-ux.github.io/Agy-Context-Saver/transcript/): All 8 commands, chat vs. terminal usage, token and compaction telemetry, and Markdown exports.
- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/): Prerequisites, every file setup changes, PATH setup, and rollback.
- [Full documentation site](https://paragon-ux.github.io/Agy-Context-Saver/): Architecture, RTK support matrix, full CLI flag reference, publishing checks, and roadmap.

## Related projects

Agy-Squad, Agy-Orchestrator, and Agy-Context-Saver are standalone plugins that work alone or together.

- [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) ([docs](https://paragon-ux.github.io/Agy-Squad/)): `/swarm` and subagent teams with bounded squads, read-only reviewers, and SHA-256 audited reports.
- [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator) ([docs](https://paragon-ux.github.io/Agy-Orchestrator/)): `/orchestrate` model-aware subagent delegation for multi-step coding, porting, and refactoring.

## License

MIT License. Copyright (c) 2026 paragon-ux.
