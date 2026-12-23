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

Long builds and test runs fill Antigravity's context window with log noise. After `/compact`, the model can no longer see most of the earlier conversation, even though Antigravity keeps the full log on disk. Agy-Context-Saver addresses both.

**What changes after install**

- A `PreToolUse` hook compresses noisy test, build, lint, container, and `git` output through [RTK](https://github.com/rtk-ai/rtk), a CLI output compressor, before it reaches the model. `rg`, `git diff`, `ls`, and other inspection commands are left untouched.
- Large workspace files are read in line slices. Files up to 800 lines and 45 KiB still open in one read.
- The hook adds a wait between repeated polls of the same background task, so the model stops spinning and waits for the completion notice.
- The model can search and recover any earlier turn, including exact commands and outputs from before `/compact`, with `agy-context transcript`.

**What you type**

Nothing new. Chat as usual and ask for what you need, such as "what command did I run before compaction?" or "export this conversation as Markdown". The model runs the `agy-context transcript` commands itself. You can run them in a terminal too, but you do not have to learn them.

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

Uninstall leaves other plugins' hooks, third-party MCP servers, and any `rtk` you installed yourself alone. Add `--restore-backups` to also restore your previous `hooks.json`. Reload Antigravity afterwards. PATH setup, local checkouts, and upgrades from v1.x are in the [installation guide](https://paragon-ux.github.io/Agy-Context-Saver/installation/).

## What setup changes on your machine

Setup touches your Antigravity profile, so here is the full list:

- Links or copies the package to `~/.gemini/config/plugins/agy-context-saver`. Antigravity loads the plugin's rules file and `context-governance` skill from there.
- Registers one global `PreToolUse` hook named `agy-context-saver` in `~/.gemini/config/hooks.json`. It covers your sessions, subagents, and `/swarm` workers. Each governed tool call runs one Node process. If the plugin directory is removed, the hook allows every call.
- Removes retired `execution-guard` entries from `hooks.json` after saving `hooks.json.agy-context-saver.bak` next to it. Other plugins' hooks stay as they are.
- Installs `agy-context` and `agy-context-saver` shims in `~/.gemini/antigravity/bin/`.
- Uses RTK 1.1.0 or newer. It reuses a compatible `rtk` on your `PATH`. If none is found, it downloads a pinned release from github.com/rtk-ai/rtk on supported platforms, checks its SHA-256, and stops without installing on a mismatch (see the [RTK support matrix](https://paragon-ux.github.io/Agy-Context-Saver/RTK-SUPPORT-MATRIX/)). That download is the only one setup makes.
- Sets `suppress_hook_warning = true` in RTK's own config. It does not change your global Git settings.
- Removes its own retired MCP entries from `mcp_config.json` and leaves other servers alone.

The transcript CLI reads Antigravity's conversation logs in place. When those logs lack a detail, the model may query Antigravity's SQLite files read-only through Core ACS.

## How it works

Agy-Context-Saver ships two modules in one package: **Core ACS** (the hook, `agy-context`, and RTK) and **ACS-Transcript** (`agy-context transcript`). Core ACS runs before each tool call and does not replace Antigravity's shell, file, or task tools.

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](docs/assets/default-vs-context-saver.svg)

- **Shell output:** RTK compresses test runners, linters, `cargo`, `go`, `docker`, `kubectl`, package-manager installs, and `git status`, `push`, `pull`, and `fetch`. Commands with machine-readable output flags such as `--json`, and commands with pipes, are left alone.
- **File reads:** Ordinary files up to 800 lines and 45 KiB pass through. Larger files must be read in slices of up to 800 lines.
- **Protected files:** The hook blocks edits to its own hook and state files, Antigravity's conversation databases, and hook configuration. Verified sessions may inspect Antigravity's SQLite files with read-only queries. Writes, copies, and non-read-only opens are denied.
- **Background tasks:** Repeated polls of one task get a growing wait, from 30 seconds up to 10 minutes.
- **Child sessions:** A parent session can limit which transcripts its subagents and `/swarm` workers may read with `agy-context transcript access` (`open`, `allowlist`, `self-only`, or `deny`).

## Export a conversation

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

## ACS-Transcript

Antigravity stores conversation history as raw JSON Lines files with no built-in search. `agy-context transcript` reads those logs in place and keeps every default response under 9.2 KB, so output does not spill into files.

![Native Antigravity logs vs. agy-context Transcript CLI](docs/assets/transcript-cli-vs-native.svg)

The model picks the right subcommand automatically. You do not have to memorize these commands; the table below is for reference.

| Command | What it does |
| :--- | :--- |
| `list` | Finds recent sessions by text or ID prefix and traces child subagent or `/swarm` teams. |
| `health` | Summarizes turn counts, errors, silent or masked shell failures, and background tasks. |
| `query` | Searches conversation text and tool calls, pointing to exact matching lines. |
| `step` | Pulls full pre-compaction commands, individual tool calls (`494#7`), outputs, or targeted line slices. |
| `analyze` | Runs bounded local `jq` filters for structured counts and cross-step joins. |
| `export` | Writes readable local Markdown snapshots or redacted summary indexes. |
| `access` | Controls which transcripts child subagents and `/swarm` workers can read (`open`, `allowlist`, `self-only`, or `deny`). |

ACS-Transcript stays isolated from the hook code so it can work on its own and move to a standalone package later. When Core ACS is also active inside Antigravity, the hook automatically fills in the current conversation ID and enforces the policies set with `access`. The [CLI and hook reference](https://paragon-ux.github.io/Agy-Context-Saver/tools/) documents every flag.

### Guarded Native SQLite fallback

Most search, recall, and audit tasks read Antigravity's JSONL logs directly, keeping ACS-Transcript decoupled from Antigravity's changing internal database schema. A few host-internal details only exist in Antigravity's SQLite files (`conversations/<id>.db` and `conversation_summaries.db`), including API errors such as HTTP 429 quota limits, post-hook rewritten effective tool arguments, pre-fork history, and database-only metadata.

Rather than reverse-engineering that schema inside ACS-Transcript or blocking those lookups completely, Core ACS enforces **Guarded Native** access. Verified top-level sessions (and child workers authorized by their parent) can run strictly read-only `python3` (`sqlite3.connect("file:...?mode=ro", uri=True)`) or `sqlite3 -readonly` queries when JSONL logs lack the required detail. The hook denies mutations, bulk copies, non-read-only opens, and restricted child sessions. See the [governance guide](https://paragon-ux.github.io/Agy-Context-Saver/governance/) for the full boundary.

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

- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/)
- [CLI and hook reference](https://paragon-ux.github.io/Agy-Context-Saver/tools/)
- [Lifecycle governance and transcript access control](https://paragon-ux.github.io/Agy-Context-Saver/governance/)
- [Architecture and internals](https://paragon-ux.github.io/Agy-Context-Saver/architecture/)
- [RTK support matrix](https://paragon-ux.github.io/Agy-Context-Saver/RTK-SUPPORT-MATRIX/)
- [Installer hardening policy](https://paragon-ux.github.io/Agy-Context-Saver/INSTALLER-HARDENING/)
- [Publishing and verification](https://paragon-ux.github.io/Agy-Context-Saver/publishing/)
- [Product roadmap](https://paragon-ux.github.io/Agy-Context-Saver/roadmap/)

## Related projects

Agy-Squad, Agy-Orchestrator, and Agy-Context-Saver are standalone Antigravity plugins. Each works on its own, and all three are compatible when installed together.

- [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) ([docs](https://paragon-ux.github.io/Agy-Squad/)) adds `/swarm` and subagent teams (parallel, asynchronous boards) with bounded squads, read-only reviewers, and SHA-256 audited reports.
- [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator) ([docs](https://paragon-ux.github.io/Agy-Orchestrator/)) adds `/orchestrate`, model-aware subagent delegation for multi-step coding, porting, and refactoring.

## License

MIT License. Copyright (c) 2026 paragon-ux.
