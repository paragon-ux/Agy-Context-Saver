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

Agy-Context-Saver ships two isolated modules in one package for Google Antigravity (`agy` CLI and Desktop IDE on Linux, macOS, and Windows):

- **Core ACS** (`agy-context`, the global `PreToolUse` hook, and [RTK](https://github.com/rtk-ai/rtk)) guards live tool calls to stop test and subagent doom loops (repeated background polling, verbose build and test log floods, and unbounded file reads) that waste context and cause context rot.
- **ACS-Transcript** (`agy-context transcript`) reads Antigravity's native JSONL logs in place across Desktop, IDE, and CLI session directories for cross-session search, filtering, `jq` analysis, health auditing, Markdown export, and post-compaction recall.

**What you type**

Nothing new. Chat as usual and ask for what you need, such as "what command did I run before compaction?" or "export this conversation as Markdown". The model invokes `agy-context transcript` commands automatically. You can run them directly in a terminal too, without having to memorize them for daily chat use.

In one matched audit of a 214-step session, the transcript CLI finished 7.06x faster than reading raw logs, with 85% fewer turns and 65% less delivered output. See the [benchmark](#benchmark) for the exact scope.

## Quickstart

You need Node.js 22 or newer and Google Antigravity (see the [prerequisites](https://paragon-ux.github.io/Agy-Context-Saver/installation/)). It runs on Linux, macOS, and Windows and has no npm dependencies.

```bash
# Install the plugin, the hook, the CLI shims, and RTK
npx --package=agy-context-saver agy-context setup

# Confirm what is installed
npx --package=agy-context-saver agy-context status
```

Run `agy-context setup`, not `agy plugin install` alone. Setup is what registers the global hook and installs the CLI shims. Afterwards, reload Antigravity or start a new session so the hook loads.

**To undo it**

```bash
# Pause the hook; agy-context transcript keeps working in your terminal
agy plugin disable agy-context-saver

# Remove the plugin link, the hook, and the shims
npx --package=agy-context-saver agy-context uninstall
```

Uninstall leaves other plugins' hooks, third-party MCP servers, and any `rtk` you installed yourself alone. Add `--restore-backups` to also restore your previous `hooks.json`. Reload Antigravity afterwards. `PATH` setup, local checkouts, and upgrades from v1.x are in the [installation guide](https://paragon-ux.github.io/Agy-Context-Saver/installation/).

## What setup changes on your machine

Setup touches your Antigravity profile, so here is the full list:

- Links or copies the package to `~/.gemini/config/plugins/agy-context-saver`. Antigravity loads the plugin's rules file (`rules/AGENTS.md`) and `context-governance` skill from there.
- Registers one global `PreToolUse` hook named `agy-context-saver` in `~/.gemini/config/hooks.json`. It covers your sessions, subagents, and `/swarm` workers. Each governed tool call runs one Node process. If the plugin directory is removed, the hook allows every call.
- Removes retired `execution-guard` entries from `hooks.json` after saving `hooks.json.agy-context-saver.bak` next to it. Other plugins' hooks stay as they are.
- Installs `agy-context` and `agy-context-saver` shims in `~/.gemini/antigravity/bin/`.
- Uses RTK 1.1.0 or newer. It reuses a compatible `rtk` on your `PATH`. If none is found, it downloads a pinned release from github.com/rtk-ai/rtk on supported platforms, checks its SHA-256, and stops without installing on a mismatch (see the [RTK support matrix](https://paragon-ux.github.io/Agy-Context-Saver/RTK-SUPPORT-MATRIX/)). That download is the only one setup makes.
- Sets `suppress_hook_warning = true` in RTK's own config. It does not change your global Git settings.
- Removes its own retired MCP entries from `mcp_config.json` and leaves other servers alone.

The transcript CLI reads Antigravity's conversation logs in place. When those logs lack a detail, verified sessions may query Antigravity's SQLite files read-only through Core ACS.

## Core ACS: execution control and doom-loop prevention

Core ACS is an active execution-control layer that runs before each governed tool call without replacing Antigravity's shell, file, or task tools. It interrupts the patterns that drain context windows and trigger context rot during long builds, test runs, and multi-agent runs: repeated background polling, verbose log floods, and unbounded file reads.

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](docs/assets/default-vs-context-saver.svg)

- Shell output runs noisy test runners, linters, `cargo`, `go`, `docker`, `kubectl`, package installs, and `git status`, `push`, `pull`, and `fetch` through RTK (`>= 1.1.0`). Precision inspection tools (`rg`, `grep`, `find`, `ls`, `wc`, `diff`, `git diff`/`show`/`log`), pipes, and machine-readable flags such as `--json` or `--porcelain` pass through untouched.
- Ordinary workspace files up to 800 lines and 45 KiB open in a single read. Larger files require explicit slices of up to 800 lines so one full-file dump cannot flood the session.
- Repeated polls of a running background task hit an exponential backoff floor (`0s`, `30s`, `75s`, `188s`, `469s`, capped at `600s`; subagent stall watchdogs step `180s`, `450s`, `600s`), keeping agents waiting for completion notices instead of spinning in polling loops. Reading raw `RUNNING` task logs stays blocked, and five cumulative premature denials trigger confirmation.
- Protected edits stop modifications to hook files, state files, `hooks.json`, and Antigravity conversation databases. Verified unrestricted sessions can run strictly read-only SQLite diagnostics when JSONL logs lack a host-internal detail; mutations, bulk copies, and non-read-only opens are denied.
- Parent sessions can restrict which transcripts their child subagents and `/swarm` workers may read using `agy-context transcript access` (`open`, `allowlist`, `self-only`, or `deny`) or first-line launch directives.

## ACS-Transcript: cross-session JSONL query, filtering, and analysis

Antigravity stores conversation history as raw JSON Lines files (`transcript.jsonl`, `transcript_full.jsonl`, and `logs/chunks/`) across separate Desktop, IDE, and CLI brain roots (`~/.gemini/antigravity/brain`, `~/.gemini/antigravity-ide/brain`, and `~/.gemini/antigravity-cli/brain`) with no built-in search. `agy-context transcript` reads those logs in place without changing their format, keeping full access to recorded turns, tool calls, arguments, outputs, and thinking blocks across sessions while keeping default inline responses under 9.2 KB so output does not spill into files.

- **Cross-session discovery and lineage:** Search, audit, and export any authorized session, not just the active chat. Filter by ID prefix (`--id-prefix`), session kind (`--kind top-level|subagent|swarm|all`, `--top-level`), parent (`--parent`), child presence (`--has-children`), opening prompt (`--opening`), or `--lineage`.
- **Filtering and targeted extraction:** Filter `query` results by `--roles` (`user`, `assistant`, `subagent`, `tool`, `system`, `generic`, `checkpoint`, `error`, `all`), `--query` regex or substring, `--start`/`--end` step bounds, `--last-turns`, `--include-tools`, and `--field`. Pull exact individual tool calls (`494#7`) or line slices with `step`.
- **Local `jq` analysis:** Run bounded `jq` filters via `analyze` (trusted system `jq` 1.7 or 1.8, 16 MiB input cap, 5 s timeout) for structured counts and cross-step joins. Arrays over 9.2 KB auto-clamp with `next: ".[K:]"` so callers can paginate cleanly.

![Native Antigravity logs vs. agy-context Transcript CLI](docs/assets/transcript-cli-vs-native.svg)

The model picks the right subcommand automatically. You do not have to memorize these commands; the table below is for reference.

| Command | What it does |
| :--- | :--- |
| `read` | Streams recent turns in Markdown or JSON (`--last-turns`, `--offset`, `--limit`, `--outline`/`--summary`). |
| `list` | Finds recent sessions across Desktop, IDE, and CLI brain roots by text, ID prefix, or kind, and traces child subagent or `/swarm` lineage. |
| `health` | Summarizes turn counts, step ranges, checkpoints, errors, masked exit-0 shell failures, background tasks, RTK status, and polling events (single session or `--parent` cohort). |
| `query` | Searches conversation text and tool calls with `--roles`, range, and `--summary` line pointers (`(NL)` and `[L#]`). |
| `step` | Pulls full pre-compaction commands, individual tool calls (`494#7`), outputs, or targeted line slices from `transcript_full.jsonl`. |
| `analyze` | Runs bounded local `jq` filters (`--jq` or `--jq64`) for structured counts and cross-step joins. |
| `export` | Writes readable local Markdown snapshots (`--user-export`) or redacted summary indexes (`--sanitized`). |
| `access` | Controls which transcripts child subagents and `/swarm` workers can read (`open`, `allowlist`, `self-only`, or `deny`). |

ACS-Transcript lives in `lib/transcript-core.mjs`, isolated from Core ACS hook code so it works standalone from any terminal and can move to a separate package later. When Core ACS is also active inside Antigravity, the hook automatically fills in the current conversation ID and enforces the policies set with `access`. The [CLI and hook reference](https://paragon-ux.github.io/Agy-Context-Saver/tools/) documents every flag.

### Guarded Native SQLite fallback

Most search, recall, and audit tasks read Antigravity's JSONL logs directly, keeping ACS-Transcript decoupled from Antigravity's changing internal database schema. A few host-internal details only exist in Antigravity's SQLite files (`conversations/<id>.db` and `conversation_summaries.db`), including API errors such as HTTP 429 quota limits, post-hook rewritten effective tool arguments, pre-fork history, and database-only metadata.

Rather than reverse-engineering that schema inside ACS-Transcript or blocking those lookups completely, Core ACS enforces Guarded Native access. Verified top-level sessions (and child workers authorized by their parent) can run strictly read-only `python3` (`sqlite3.connect("file:...?mode=ro", uri=True)`) or `sqlite3 -readonly` queries when JSONL logs lack the required detail. The hook denies mutations, bulk copies, non-read-only opens, and restricted child sessions. See the [governance guide](https://paragon-ux.github.io/Agy-Context-Saver/governance/) for the full boundary.

### Export a conversation

Ask Antigravity to export the current conversation when you want a readable copy for review or handoff. After you approve the prompt, it writes a Markdown file to `~/.gemini/transcripts`. Repeat exports get a numbered filename (`<convId>.md`, `<convId>-2.md`), so older snapshots stay intact. Only the output path returns to chat, so the transcript text never enters model context.

Choose the detail level:

- `--level 1`: conversation dialogue only.
- `--level 2` (default): dialogue, cleaned system messages, checkpoints, errors, and compact tool summaries.
- `--level 3`: full recorded tool arguments and outputs.

Add `--include-thinking` to include recorded reasoning. Add `--redact --redact-paths` before sharing to scrub detected secrets and local paths, and review the file before you send it. Exports come from Antigravity's recorded JSONL logs rather than a native database dump.

```bash
# Inside Antigravity chat (pass a conversation ID in a standalone terminal)
agy-context transcript export current --user-export --level 2 --redact --redact-paths
```

### Benchmark

We audited one 214-step conversation (about 1.4 MB of raw log) with the same Antigravity model, setup, and prompt, once with native tools and once with the transcript CLI (`v2.3.0`, a single matched run):

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](docs/assets/transcript-cli-benchmark.svg)

| Metric | Native | Transcript CLI | Difference |
| :--- | :--- | :--- | :--- |
| Wall time | 332 s | 47 s | 7.06x faster (-86%) |
| Turns | 47 | 7 | 85% fewer turns |
| Delivered output | 372.9 KB | 131.3 KB | 65% less output |

Delivered output is measured in bytes, not model tokens, and results vary by task and model. The [full benchmark](https://paragon-ux.github.io/Agy-Context-Saver/transcript-cli/) covers all nine iterations and the output budgets.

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

Agy-Squad, Agy-Orchestrator, and Agy-Context-Saver are standalone Antigravity plugins. Each works on its own, and all three are compatible when installed together. Pairing Core ACS and ACS-Transcript with Agy-Squad cuts polling loops, verbose subagent logs, and transcript bloat across multi-agent runs.

- [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) ([docs](https://paragon-ux.github.io/Agy-Squad/)) adds `/swarm` and `invoke_subagent` orchestration (parallel, asynchronous boards and read-only cohorts) with bounded squads, review skills, and SHA-256 audited reports.
- [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator) ([docs](https://paragon-ux.github.io/Agy-Orchestrator/)) adds `/orchestrate`, model-aware subagent delegation for multi-step coding, porting, and refactoring.

## License

MIT License. Copyright (c) 2026 paragon-ux.
