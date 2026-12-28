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

Agy-Context-Saver keeps Google Antigravity sessions lean on Linux, macOS, and Windows (zero npm dependencies). One install ships two modules:

- **Core ACS:** Compresses noisy build, test, lint, and git sync output via [RTK](https://github.com/rtk-ai/rtk), bounds large file reads, paces task and subagent polling loops (allowing one initial check-in timer for direct subagents), and guards config files.
- **ACS-Transcript:** Searches Antigravity JSONL logs in place, reports token, timing, and auto vs. manual compaction health, and exports readable Markdown snapshots.

## What you type

Nothing new. Chat and run coding, test, and build prompts normally while Core ACS guards tool calls in the background. Ask for past work, such as "what command did I run before compaction?" or "export this conversation as Markdown", and the model runs `agy-context transcript` automatically. You can also run the 6 standalone query, health, and export commands directly in a terminal.

## What your agent sees

- **Core ACS:** `0` MCP tool schemas, always-loaded `rules/AGENTS.md` (`3.4 KB`), and 4 on-demand local `context-governance` wiki pages (`<= 5 KiB` each). Live tool calls receive RTK-compressed output and short corrective hints on oversized reads or polling loops.
- **ACS-Transcript:** 6 on-demand transcript wiki pages plus bounded inline output (`<= 9.2 KB`) with step indices, matching line numbers, token and compaction summaries, and resume cursors. Exports return only the saved path (`0` exported bytes enter context).

## Quickstart

Requires Node.js 22+ and Google Antigravity 2.0+. Setup reuses RTK 1.1.0+ or downloads a SHA-256-verified binary. Run `agy-context setup` (not `agy plugin install` alone) to register the global hook, shims, and RTK, then reload Antigravity after setup or uninstall.

```bash
npx --package=agy-context-saver agy-context setup
npx --package=agy-context-saver agy-context status
```

Full file audit: [What setup changes on your machine](https://paragon-ux.github.io/Agy-Context-Saver/installation/#what-setup-changes-on-your-machine).

### To undo it

```bash
# Pause live hook (standalone transcript commands stay active)
agy plugin disable agy-context-saver

# Remove hooks, shims, and registration (add --restore-backups to restore prior hooks and MCP entries)
npx --package=agy-context-saver agy-context uninstall
```

Other plugins' hooks, third-party MCP servers, and user-installed RTK stay untouched. Reload Antigravity after uninstalling.

## Measured context savings

- **Core ACS:** `0` idle MCP schemas (`3,394 B` rules, down from `5,661 B`), **`-53.9%`** median agent-wiki bytes loaded per lookup (8/8 live A/B probe), **`-60.4%` to `-96.0%`** output reduction on verified `rtk 1.1.0` `git status`, `git pull`, and `cargo test` runs (preserving failures and exit codes), plus `800`-line / `45 KiB` read caps and `0`-turn Pure Yield waits.
- **ACS-Transcript** (single matched 214-step audit; earlier iteration three-run median `78 s`, `191.5 KB`):

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/transcript-cli-benchmark.svg)

| Metric | Native Antigravity | With ACS-Transcript |
| :--- | ---: | ---: |
| Wall time | 332 s | 47 s (7.06x faster) |
| Model turns | 47 | 7 (85% fewer) |
| Delivered output | 372.9 KB | 131.3 KB (65% less, 25 -> 0 spills) |

Delivered bytes are not token counts; results vary by task and model. Full metrics: [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/).

## Full Documentation

- [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/): Consolidated Core ACS and ACS-Transcript measurements, ceilings, and methodology.
- [Core ACS](https://paragon-ux.github.io/Agy-Context-Saver/core-acs/): Live session protection, RTK compression, file bounds, timers, and child access controls.
- [ACS-Transcript](https://paragon-ux.github.io/Agy-Context-Saver/transcript/): All 8 commands, chat vs. terminal modes, token/compaction telemetry, and Markdown exports.
- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/): Prerequisites, every file setup modifies, PATH setup, and rollback.
- [Documentation index](https://paragon-ux.github.io/Agy-Context-Saver/): Architecture, RTK support matrix, complete CLI reference, publishing, and roadmap.

## Related projects

Standalone Antigravity plugins that work alone or together: [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) ([docs](https://paragon-ux.github.io/Agy-Squad/)) for `/swarm` multi-agent teams and [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator) ([docs](https://paragon-ux.github.io/Agy-Orchestrator/)) for `/orchestrate` model-aware delegation.

## License

MIT License. Copyright (c) 2026 paragon-ux.
