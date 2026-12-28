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

Agy-Context-Saver keeps Google Antigravity sessions lean on Linux, macOS, and Windows (Node.js 22+, zero external npm dependencies) through two modules:

- **Core ACS:** Compresses noisy build, test, lint, and git sync output via [RTK](https://github.com/rtk-ai/rtk), bounds large file reads, paces task and direct-subagent polling loops (allowing a first expected-completion timer), and guards config files.
- **ACS-Transcript:** Searches Antigravity JSONL logs in place, reports token, timing, and auto vs. manual compaction health, and exports readable Markdown snapshots.

## What you type

Nothing new. Chat normally and ask for what you need, such as "what command did I run before compaction?" or "export this conversation as Markdown". The model runs `agy-context transcript` automatically; you can also run standalone query, health, and export commands in a terminal.

## What your agent sees

- **Core ACS:** An always-loaded `rules/AGENTS.md` (`3.4 KB`) plus 10 on-demand local `context-governance` wiki pages (under 5 KiB each, verified offline and live). Live tool calls receive RTK-compressed output and brief corrective hints on oversized reads or polling loops.
- **ACS-Transcript:** Bounded inline output (`<= 9.2 KB`) with step indices, matching line numbers, token and compaction summaries, and resume cursors instead of raw JSONL logs. Exports return only the saved file path so transcript text stays out of context.

## Quickstart

Requires Node.js 22+ and Google Antigravity 2.0+. Setup reuses an existing RTK 1.1.0+ binary or downloads a SHA-256-verified one automatically. Run `agy-context setup` (not `agy plugin install` alone), then reload Antigravity after setup or uninstall so hooks update cleanly.

```bash
npx --package=agy-context-saver agy-context setup
npx --package=agy-context-saver agy-context status
```

Full file and config audit: [What setup changes on your machine](https://paragon-ux.github.io/Agy-Context-Saver/installation/#what-setup-changes-on-your-machine).

### To undo it

```bash
# Pause live hook (transcript CLI stays active)
agy plugin disable agy-context-saver

# Remove hooks, shims, and registration (add --restore-backups to restore)
npx --package=agy-context-saver agy-context uninstall
```

Reload Antigravity after uninstalling so cached hooks clear.

## Benchmark

Single matched 214-step audit with the same model, setup, and prompt (prior three-run median: 78 s, 191.5 KB):

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/transcript-cli-benchmark.svg)

| Metric | Native Antigravity | With ACS-Transcript |
| :--- | ---: | ---: |
| Wall time | 332 s | 47 s (7.06x faster) |
| Model turns | 47 | 7 (85% fewer) |
| Delivered output | 372.9 KB | 131.3 KB (65% less) |

Delivered output bytes are not token counts; results vary by task and model. Full nine-iteration benchmark: [ACS-Transcript vs. native Antigravity](https://paragon-ux.github.io/Agy-Context-Saver/transcript-cli/).

## Full Documentation

- [Core ACS](https://paragon-ux.github.io/Agy-Context-Saver/core-acs/): Live session protection, RTK compression, file bounds, timers, agent wiki layout, and child access controls.
- [ACS-Transcript](https://paragon-ux.github.io/Agy-Context-Saver/transcript/): All 8 commands, chat vs. terminal modes, token and compaction telemetry, and Markdown exports.
- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/): Prerequisites, every file setup modifies, PATH setup, and rollback.
- [Documentation index](https://paragon-ux.github.io/Agy-Context-Saver/): Architecture, RTK support matrix, complete CLI reference, publishing checks, and roadmap.

## Related projects

Standalone plugins that work alone or together:

- [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) ([docs](https://paragon-ux.github.io/Agy-Squad/)): `/swarm` and subagent teams with bounded squads, read-only reviewers, and SHA-256 audited reports.
- [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator) ([docs](https://paragon-ux.github.io/Agy-Orchestrator/)): `/orchestrate` model-aware subagent delegation for multi-step coding, porting, and refactoring.

## License

MIT License. Copyright (c) 2026 paragon-ux.
