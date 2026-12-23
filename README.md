<p align="center">
  <img src="assets/logo.svg" width="140" alt="Agy-Context-Saver shield crest enclosing a context-boundary node">
</p>

<h1 align="center">Agy-Context-Saver</h1>

<p align="center"><strong>Keep sessions lean. Recall any turn after compaction.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/agy-context-saver"><img src="https://img.shields.io/npm/v/agy-context-saver.svg" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://paragon-ux.github.io/Agy-Context-Saver/"><img src="https://img.shields.io/badge/docs-Zensical-purple.svg" alt="Docs"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml"><img src="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql"><img src="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql/badge.svg" alt="CodeQL"></a>
</p>

Antigravity keeps your full conversation on disk, but after `/compact` the model can no longer see most of it, and long build and test logs fill the context window long before that. Agy-Context-Saver covers both.

After setup you chat as usual. A hook trims noisy command output and keeps large file reads bounded. When you ask for something from earlier, such as "what command did I run before compaction?" or "export this conversation as Markdown", the model looks it up with `agy-context transcript`. You do not need to learn the transcript commands. They are written for the model, and the table below is for reference.

Agy-Context-Saver keeps Google Antigravity sessions focused and fast on Linux, macOS, and Windows (Node.js 22 or newer, zero external npm dependencies). It ships two independent modules in one package:

- **Core ACS** (`agy-context` + hook + `RTK`, a CLI output compressor): Live-session context protection that trims noisy terminal output, keeps large file reads bounded, guards configuration and database files, and stops background-task polling loops.
- **ACS-Transcript** (`agy-context transcript`): A local CLI for searching, auditing, and exporting Antigravity conversation logs. In a matched live audit of one 214-step session, it ran 7.06x faster with 85% fewer turns and 65% less delivered context than reading raw logs, while keeping exact earlier commands and outputs recoverable after `/compact`.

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

## What setup changes on your machine

Setup touches your Antigravity profile, so here is the full list:

- Registers one global `PreToolUse` hook named `agy-context-saver` in `~/.gemini/config/hooks.json`. It applies to your sessions, subagents, and `/swarm` workers.
- Installs `agy-context` and `agy-context-saver` command shims in `~/.gemini/antigravity/bin/`.
- Uses RTK 1.1.0 or newer. It reuses a compatible `rtk` already on your `PATH`, and only downloads a SHA-256-verified copy when none is found.
- Removes its own retired MCP entries from `mcp_config.json` and leaves other servers alone.
- Reads Antigravity's conversation logs in place. It opens Antigravity's SQLite files read-only, and only for details the logs do not contain.

Run `agy-context status` to check what is installed. Run `agy plugin disable agy-context-saver` to pause the hook. Run `agy-context uninstall` to remove the plugin link, the hook, and the shims. It leaves other plugins' hooks, third-party MCP servers, and any `rtk` you installed yourself alone. Add `--restore-backups` to also restore your previous `hooks.json`.

## Core ACS

Core ACS layers a lightweight pre-tool hook alongside RTK (1.1.0 or newer) on top of Google Antigravity's built-in shell, file, and task tools. It keeps active sessions clean without replacing the tools you already use:

- Compresses noisy test, build, lint, container, and `git` output through RTK while leaving inspection tools like `rg`, `git diff`, and `ls` lossless.
- Keeps large workspace file reads bounded to explicit line slices while letting normal files (up to 800 lines and 45 KiB) pass directly.
- Blocks accidental edits to protected hook, state, conversation database, and configuration files, and enforces **Guarded Native** read-only SQLite access so verified sessions can inspect database-only diagnostics while writes, bulk copies, non-read-only opens, and restricted child sessions stay blocked.
- Stops background-task polling loops with exponential backoff so agents wait for completion notifications instead of spinning.
- Lets parent sessions limit which transcripts child subagents and `/swarm` workers can read.

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](docs/assets/default-vs-context-saver.svg)

## ACS-Transcript

Google Antigravity saves conversation history as raw JSON Lines files on disk without a built-in search or inspection tool. Reading those logs directly means hunting for session IDs across separate folders, stitching together truncated outputs by hand, and triggering ~10 KB terminal spillovers.

`agy-context transcript` reads Antigravity's recorded JSONL logs in place and keeps every default response under 9.2 KB so output never spills:

![Native Antigravity logs vs. agy-context Transcript CLI](docs/assets/transcript-cli-vs-native.svg)

| Command | What it does |
| :--- | :--- |
| `list` | Finds recent sessions by text or ID prefix and traces child subagent or `/swarm` teams. |
| `health` | Summarizes turn counts, errors, silent shell failures, and background tasks. |
| `query` | Searches conversation text and tool calls, pointing to exact matching lines. |
| `step` | Pulls full pre-compaction commands, individual tool calls (`494#7`), outputs, or targeted line slices. |
| `analyze` | Runs bounded local `jq` filters for structured counts and cross-step joins. |
| `export` | Writes readable local Markdown snapshots or redacted summary indexes. |
| `access` | Controls which transcripts child subagents and `/swarm` workers can read (`open`, `allowlist`, `self-only`, or `deny`). |

ACS-Transcript stays isolated from the hook code so it can work on its own and move to a standalone package later. When Core ACS is also active inside Antigravity, the hook automatically fills in the current conversation ID and enforces the policies set with `access`.

### Guarded Native SQLite fallback

Most daily search, recall, and audit tasks are answered directly from Antigravity's JSONL logs, keeping ACS-Transcript independent of Antigravity's changing internal database schema. A few host-internal details only exist in Antigravity's SQLite files (`conversations/<id>.db` and `conversation_summaries.db`), including API errors such as HTTP 429 quota limits, post-hook rewritten effective tool arguments, pre-fork history, and database-only metadata.

Rather than reverse-engineering that schema inside ACS-Transcript or blocking those lookups completely, Core ACS enforces **Guarded Native** access. Verified top-level sessions (and child workers authorized by their parent) can run strictly read-only `python3` (`sqlite3.connect("file:...?mode=ro", uri=True)`) or `sqlite3 -readonly` queries when JSONL is missing required evidence, while the hook denies mutations, bulk copies, non-read-only opens, and restricted child sessions.

### Measured performance

We audited the same 214-step conversation using the same Antigravity model, setup, and prompt (`v2.3.0` Iteration 9 run, improving on the Iteration 8 three-run median of 78 s and 191.5 KB):

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](docs/assets/transcript-cli-benchmark.svg)

Cutting delivered output by nearly two-thirds leaves more room in the active context window for real work, while `query` and `step` keep exact commands, masked shell failures, and file slices recoverable after `/compact`. Delivered output bytes are not model token counts, and results vary by task and model. For the full nine-iteration benchmark, output budgets, and design invariants, read the [ACS-Transcript vs. native Antigravity guide](https://paragon-ux.github.io/Agy-Context-Saver/transcript-cli/).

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

## Documentation

Read the full documentation at [paragon-ux.github.io/Agy-Context-Saver](https://paragon-ux.github.io/Agy-Context-Saver/):

**Core ACS (`agy-context` + hook + RTK)**

- [Lifecycle governance and transcript access control](https://paragon-ux.github.io/Agy-Context-Saver/governance/)
- [Architecture and internals](https://paragon-ux.github.io/Agy-Context-Saver/architecture/)
- [RTK support matrix](https://paragon-ux.github.io/Agy-Context-Saver/RTK-SUPPORT-MATRIX/)
- [Installer hardening policy](https://paragon-ux.github.io/Agy-Context-Saver/INSTALLER-HARDENING/)

**ACS-Transcript (`agy-context transcript`)**

- [ACS-Transcript vs. native Antigravity](https://paragon-ux.github.io/Agy-Context-Saver/transcript-cli/)
- [CLI and hook reference](https://paragon-ux.github.io/Agy-Context-Saver/tools/)

**Setup and project**

- [Overview](https://paragon-ux.github.io/Agy-Context-Saver/)
- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/)
- [Publishing and verification](https://paragon-ux.github.io/Agy-Context-Saver/publishing/)
- [Product roadmap](https://paragon-ux.github.io/Agy-Context-Saver/roadmap/)

## Related projects

Agy-Squad, Agy-Orchestrator, and Agy-Context-Saver are standalone Antigravity plugins. Each works on its own, and all three are compatible when installed together.

- [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) ([docs](https://paragon-ux.github.io/Agy-Squad/)) adds `/swarm` and subagent teams (parallel, asynchronous boards) with bounded squads, read-only reviewers, and SHA-256 audited reports.
- [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator) ([docs](https://paragon-ux.github.io/Agy-Orchestrator/)) adds `/orchestrate`, model-aware subagent delegation for multi-step coding, porting, and refactoring.

## License

MIT License. Copyright (c) 2026 paragon-ux.
