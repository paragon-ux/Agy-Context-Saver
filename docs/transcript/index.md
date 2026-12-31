# ACS-Transcript

ACS-Transcript (`agy-context transcript`) is a high-speed local transcript engine for Google Antigravity logs, unifying log tracing, cross-surface discovery, token and compaction telemetry, post-compaction recall, cohort auditing, and Markdown exports that stay out of model context. It lives behind a dedicated module boundary (`lib/transcript-core.mjs`) separate from Core ACS's hook code so its `6` core query and export commands stay portable and zero-dependency. Six of the `11` bundled local `context-governance` reference pages cover ACS-Transcript workflows so the agent loads only the specific reference it needs on demand.

![Native Antigravity logs vs. agy-context Transcript CLI](../assets/transcript-cli-vs-native.svg)

## What ACS-Transcript reads and why it stays fast

Google Antigravity writes conversation history as raw JSON Lines files (compact `transcript.jsonl`, which truncates long tool payloads, and full `transcript_full.jsonl`) across Desktop, IDE, and CLI brain directories (`~/.gemini/antigravity/brain`, `~/.gemini/antigravity-ide/brain`, and `~/.gemini/antigravity-cli/brain`). Reading those files directly means hunting for session IDs across folders and hitting Antigravity's `~10 KB` inline terminal spillover cutoff (which dumps oversized stdout to temp files and forces follow-up reads). With `agy-context transcript list "<pattern>" --top-level --opening`, you can search across all three roots newest-first (measured at ~`0.5 s` across `748` local sessions) with child worker counts and redacted opening prompt previews.

ACS-Transcript reads those JSONL files in place and keeps every default inline response under `9.2 KB`, returning exact step numbers, line numbers, and resume cursors when output is clamped. Batching structured lookups (`4.31` vs. `1.41` tools/turn) cuts tool turns and stops re-sending bloated prefixes: across `4` matched transcript workloads against plugin-isolated native Antigravity, ACS-Transcript cut combined input + cache tokens by **`-81.9%`** (`5.54x` fewer; `48.8%` less non-cache input, `84.2%` fewer cache reads; early `N=1` per workload pair), non-thinking output by **`-54.1%`**, and spillovers from `54` to `0` (`1.59x` end-to-end faster); on the 214-step forensic audit, running `31` structured calls locally in `7 s` across `6` tool turns (`7` total) cut the audit tool phase **`7.06x`** (`47 s` vs. `332 s` before final report write, `N=1` final; `N=3` prior median `78 s`, `4.26x`; see [Context savings and benchmarks](../context-savings.md)). When a session stores chunked logs under `logs/chunks/` without a consolidated JSONL file, `export --user-export` (on explicit conversation IDs or `--parent` exports) falls back to `logs/chunks/` automatically; `list` and the other search commands read consolidated JSONL files only.

## Chat usage vs. standalone terminal

Inside Antigravity chat, you do not need to memorize flags. Ask naturally for earlier commands, error checks, token usage, or a Markdown export, and the model runs `agy-context transcript` commands for you while Core ACS injects the active conversation ID and enforces any parent access policy.

Outside chat in any terminal (Node.js 22+):

- **Zero-dependency standalone commands (`read`, `list`, `health`, `query`, `step`, `export`):** Run directly with no external binaries. Outside chat, `current` fails closed if multiple sessions were active within the last 5 minutes (pass an explicit conversation ID instead) and cannot discover chunk-only sessions. Standalone `export --user-export` may also write to an existing custom output directory instead of `~/.gemini/transcripts`.
- **Child access governance (`access`):** Controls which transcripts child subagents and `/swarm` workers can read during live sessions. Standalone mutations fail closed if a parent CLI policy or an active launch-restricted child session is present.
- **Structured `jq` analysis (`analyze`, in-session only):** Runs only inside an authorized Antigravity session with a single-use `PreToolUse` capability grant and a trusted system `jq` `1.7` or `1.8` binary in a fixed system directory (required for `analyze`, optional for the other commands; user `PATH` shims are ignored).

## All 8 commands at a glance

| Command | Mode | What it does |
| :--- | :--- | :--- |
| `read` | Chat & terminal | Reads chronological turns with `[auto-compact]` and `[manual /compact]` labels, cursor pagination, and bounded inline output. |
| `list` | Chat & terminal | Searches across Desktop, IDE, and CLI roots by text, opening prompt (`--opening`), or hex ID prefix, shows `childCount` and redacted previews, and traces `--parent` child teams. |
| `health` | Chat & terminal | Summarizes step ranges, active and cumulative token usage, last model, elapsed and idle timing, `auto` vs. `manual /compact` compactions, errors, masked exit-0 failures, background tasks, and compact `--parent` cohort rollups. |
| `query` | Chat & terminal | Searches conversation text and tool calls across compact and full logs, returning matching `[L#]` line numbers, preceding tool pointers, and compaction labels. |
| `step` | Chat & terminal | Pulls full pre-compaction commands, individual tool calls (`494#7`), outputs, or targeted line slices (`--line-start` / `--line-end`). |
| `analyze` | In-session only | Runs bounded local `jq` filters (requires trusted system `jq` `1.7` or `1.8`) for cross-step counts and joins; auto-clamps top-level JSON arrays at `9.2 KB` up to a `64 KiB` raw `jq` stdout fail-closed ceiling, while non-arrays and arrays whose first item exceeds `9.2 KB` fail closed. |
| `export` | Chat & terminal | Writes readable Markdown snapshots (`--user-export`, with `logs/chunks/` fallback on explicit IDs or `--parent`), sanitized summary indexes (`--sanitized`), or visual PNG timeline indexes (`--visual [--pre-compaction]`). |
| `access` | Live governance | Sets child transcript visibility (`open`, `allowlist`, `self-only`, or `deny`) for subagents and `/swarm` workers. |

## Export a conversation

Ask Antigravity to export the current conversation whenever you want a readable copy for review or handoff. After you approve the prompt, ACS-Transcript writes a `0600` Markdown file into `~/.gemini/transcripts` (creating the `0700` directory on first export). Repeat exports increment the filename (`<convId>.md`, `<convId>-2.md`) so prior snapshots stay intact, and only the output path returns to chat so transcript text never enters model context.

Choose how much detail to include:

- `--level 1`: Conversation dialogue only.
- `--level 2` (default): Dialogue, cleaned system messages, compaction checkpoints, errors, and compact tool summaries.
- `--level 3`: Full recorded tool arguments and outputs.

Add `--include-thinking` to keep recorded reasoning, and add `--redact --redact-paths` before sharing externally to scrub common secret patterns and local paths (always review the exported file before sharing).

```bash
# Inside Antigravity chat (pass a conversation ID in a standalone terminal)
agy-context transcript export current --user-export --level 2 --redact --redact-paths
```

## When JSONL is missing a detail

ACS-Transcript stays independent of Antigravity's internal SQLite schema by reading JSONL logs directly. When you need database-only diagnostics (such as HTTP 429 API quota errors, post-hook rewritten effective tool arguments, or pre-fork history), Core ACS provides strictly read-only **Guarded Native** SQLite access for verified sessions. Read the [Core ACS guide](../core-acs/index.md) or [Lifecycle governance](../governance.md) for the exact boundary rules.

## Go deeper

- [Context savings and benchmarks](../context-savings.md): Consolidated Core ACS and ACS-Transcript measurements, ceilings, and methodology.
- [ACS-Transcript vs. native Antigravity](../transcript-cli.md): Nine-iteration benchmark, output budgets, and design invariants.
- [CLI and hook reference](../tools.md): Every subcommand flag, JSON schema field, filter option, and exit behavior.
- [Core ACS guide](../core-acs/index.md): Live session protection, RTK compression, timers, and Guarded Native boundaries.
- [Installation and setup](../installation.md): Prerequisites, what setup changes on your machine, and uninstall.
