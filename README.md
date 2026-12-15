# Agy-Context-Saver

[![npm version](https://img.shields.io/npm/v/agy-context-saver.svg)](https://www.npmjs.com/package/agy-context-saver)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-Zensical-purple.svg)](https://paragon-ux.github.io/Agy-Context-Saver/)
[![CI](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml/badge.svg)](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml)
[![CodeQL](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql)

Agy-Context-Saver keeps Google Antigravity sessions focused and fast on Linux, macOS, and Windows (Node.js 22 or newer, zero external npm dependencies). It ships two independent modules in one package:

- **ACS-Transcript** (`agy-context transcript`): A local CLI for searching, auditing, and exporting Antigravity conversation logs. In a matched live audit, it ran 7.06x faster with 85% fewer turns and 65% less delivered context than reading raw logs, while keeping exact earlier commands and outputs recoverable after `/compact`.
- **Core ACS** (`agy-context` + hook + RTK): Live-session context protection that compresses noisy terminal output, keeps large file reads bounded, guards configuration files, and stops background-task polling loops.

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](docs/assets/transcript-cli-benchmark.svg)

## Quickstart

You need Node.js 22 or newer and Google Antigravity 2.0+. Setup installs both Core ACS and ACS-Transcript, reusing an existing RTK 1.1.0+ binary or downloading a SHA-256-verified one automatically.

Run `agy-context setup` rather than `agy plugin install` alone. Setup configures RTK, installs the CLI shims, and registers the global hook so top-level sessions, subagents, and `/swarm` workers all stay covered.

```bash
# Install Core ACS and ACS-Transcript
npx --package=agy-context-saver agy-context setup

# Check installation and active policy status
npx --package=agy-context-saver agy-context status
```

Reload Antigravity Desktop IDE or start a new session after setup or uninstall so the hook reloads cleanly. Disabling the plugin in Antigravity Customizations (or running `agy plugin disable agy-context-saver`) pauses the live-session hook while leaving `agy-context transcript` working from your terminal. For PATH setup, local checkouts, v1.x upgrades, and uninstallation, see the [Installation and setup guide](https://paragon-ux.github.io/Agy-Context-Saver/installation/).

## ACS-Transcript

Google Antigravity saves conversation history as raw JSON Lines files on disk without a built-in search or inspection tool. Reading those files directly means hunting for session IDs across separate folders, piecing together truncated outputs by hand, and triggering ~10 KB terminal spillovers.

ACS-Transcript reads Antigravity's recorded JSONL logs directly and keeps every default response under 9.2 KB so output never spills (for host-internal SQLite diagnostics such as API quota errors or pre-fork rows, Core ACS guards read-only native database fallback separately):

| Command | What it does |
| :--- | :--- |
| `list` | Finds recent sessions by text or ID prefix and traces child subagent or `/swarm` teams. |
| `health` | Summarizes turn counts, errors, silent shell failures, and background tasks. |
| `query` | Searches conversation text and tool calls, pointing to exact matching lines. |
| `step` | Pulls full pre-compaction commands, individual tool calls (`494#7`), outputs, or targeted line slices. |
| `analyze` | Runs bounded local `jq` filters for structured counts and cross-step joins. |
| `export` | Writes readable local Markdown snapshots or redacted summary indexes. |

ACS-Transcript stays isolated from the hook code so it can work on its own and move to a standalone package later. When Core ACS is also active inside Antigravity, the hook automatically fills in the current conversation ID and lets parent sessions restrict child access with `access`.

### Measured performance vs. raw logs

We audited the same 214-step conversation using the same Antigravity model, setup, and prompt (final `v2.3.0` Iteration 9 run, improving on the Iteration 8 three-run median of 78 s and 191.5 KB):

| Metric | Native Antigravity | ACS-Transcript | Difference |
| :--- | :---: | :---: | :---: |
| Wall time | 332 s | 47 s | 7.06x faster |
| Turns | 47 | 7 | 85% fewer |
| Delivered output | 372.9 KB | 131.3 KB | 65% smaller |
| Terminal spillovers | 25 | 0 | Zero spills |

Cutting the payload by nearly two-thirds leaves more room in the active context window for real work. Because `query` and `step` read the full log on disk, Antigravity can still recover exact commands, masked shell failures, and file slices that `/compact` summaries drop. Delivered output bytes are not model token counts, and results vary by task and model.

For the full nine-iteration benchmark, side-by-side diagram, output budgets, and design invariants, read the [ACS-Transcript vs. native Antigravity guide](https://paragon-ux.github.io/Agy-Context-Saver/transcript-cli/).

### Export a conversation

Ask Antigravity to export the current conversation whenever you want a readable copy for review or handoff. After you approve the prompt, ACS-Transcript writes a Markdown file into `~/.gemini/transcripts` using the same zero-dependency CLI. Repeat exports increment the filename (`<convId>.md`, `<convId>-2.md`) so older snapshots stay intact, and only the output path returns to chat so the transcript text never enters model context.

Choose how much detail to keep:

- `--level 1`: Conversation dialogue only.
- `--level 2` (default): Dialogue, cleaned system messages, checkpoints, errors, and compact tool summaries.
- `--level 3`: Full recorded tool arguments and outputs.

Pass `--include-thinking` to include recorded reasoning, and pass `--redact --redact-paths` before sharing externally to scrub potential secrets and local paths (always review the file before sharing). Exports are built from Antigravity's recorded JSONL logs rather than a native database dump.

```bash
# Inside Antigravity chat (pass a conversation ID in a standalone terminal)
agy-context transcript export current --user-export --level 2 --redact --redact-paths
```

## Core ACS

Core ACS runs a lightweight pre-tool hook alongside RTK (1.1.0 or newer) on top of Google Antigravity's built-in shell, file, and task tools. It keeps active sessions clean without replacing the tools you already use:

- Compresses noisy test, build, lint, container, and `git` output through RTK while leaving inspection tools like `rg`, `git diff`, and `ls` lossless.
- Keeps large workspace file reads bounded to explicit line slices while letting normal files (up to 800 lines and 45 KiB) pass directly.
- Blocks accidental edits to protected hook, state, conversation database, and configuration files, and allows verified unrestricted sessions to run strictly read-only native SQLite database diagnostics while denying mutations, bulk copies, non-read-only opens, and restricted child sessions.
- Stops background-task polling loops with exponential backoff so agents wait for completion notifications instead of spinning.
- Lets parent sessions limit which transcripts child subagents and `/swarm` workers can read.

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
