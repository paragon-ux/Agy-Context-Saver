# Agy-Context-Saver

Agy-Context-Saver (v2.3.0) keeps Google Antigravity sessions focused and fast on Linux, macOS, and Windows (Node.js 22 or newer, zero external npm dependencies). It packages two independent modules:

- **ACS-Transcript** (`agy-context transcript`): A local CLI for searching, auditing, and exporting Antigravity conversation logs. In a matched 214-step audit, it ran 7.06x faster (47 s vs. 332 s) with 85% fewer turns (7 vs. 47), 65% less delivered context (131.3 KB vs. 372.9 KB), and zero terminal spillovers (vs. 25), while keeping earlier commands and outputs recoverable after `/compact`.
- **Core ACS** (`agy-context` + hook + RTK): Active-session context protection that compresses noisy terminal output through RTK (1.1.0+), keeps large workspace file reads bounded, guards protected state and config files, and backs off background-task polling loops.

![Agy-Context-Saver and RTK execution topology](assets/architecture-overview.svg)

## Start here

**ACS-Transcript**

- **[ACS-Transcript vs. native Antigravity](transcript-cli.md):** Side-by-side comparison, nine-iteration benchmark, output budgets, and design invariants.
- **[CLI and hook reference](tools.md):** Flags, defaults, and examples for `agy-context transcript`, workspace file bounds, and setup commands.

**Core ACS**

- **[Lifecycle governance](governance.md):** Background-task polling backoff, workspace read rules, and parent-controlled child transcript access.
- **[Architecture and internals](architecture.md):** Hook dispatch topology, RTK Pre-Gate routing, capability grants, and streaming bounds.
- **[RTK support matrix](RTK-SUPPORT-MATRIX.md) & [Installer hardening](INSTALLER-HARDENING.md):** RTK configuration details, preflight validation, and SHA-256 binary checks.

**Setup and project**

- **[Installation and setup](installation.md):** Prerequisites, `npx` and local setup, status checks, and rollback steps.
- **[Publishing and verification](publishing.md):** Preflight checks, the 13-suite test matrix, and package verification.
- **[Product roadmap](roadmap.md):** Shipped milestones and upcoming work.

## ACS-Transcript

`agy-context transcript` reads Antigravity's local JSONL logs directly with zero MCP schema overhead and keeps every default response under 9.2 KB so output never spills:

| Command | What it does |
| :--- | :--- |
| `list` | Finds recent sessions across all Antigravity folders and traces child worker teams. |
| `health` | Reports turn counts, step ranges, active and cumulative token usage, last model, elapsed and idle timing, auto vs. manual compactions, errors, silent shell failures, and background tasks. |
| `query` | Searches dialogue and tool calls, returning exact matching line numbers. |
| `step` | Extracts full pre-compaction commands, tool outputs, or targeted line slices. |
| `analyze` | Runs bounded local `jq` filters for structured counts and cross-step joins. |
| `export` | Writes readable local Markdown snapshots or redacted summary indexes. |

ACS-Transcript sits behind a clean module boundary (`lib/transcript-core.mjs`) so it can eventually move to a standalone package. Cutting delivered context by 65% (131.3 KB vs. 372.9 KB) and avoiding 25 spillovers keeps the active context window clear for ongoing work while preserving exact step-level recall after `/compact` (see [ACS-Transcript vs. native Antigravity](transcript-cli.md)):

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](assets/transcript-cli-benchmark.svg)

## Core ACS

Core ACS layers a single global `PreToolUse` hook and RTK (1.1.0 or newer) on top of Google Antigravity's built-in shell, file, and background-task tools (see [Architecture and internals](architecture.md)):

1. **Selective RTK shell compression and a 10 s sync window:** Routes noisy test, build, lint, container, and git sync commands through RTK. Inspection tools like `rg`, `git diff`, and `ls`, along with pipes, redirects, and JSON outputs, stay untouched and lossless. Non-daemon commands with no wait timeout default to 10 seconds so short jobs finish in-turn.
2. **Bounded file reads and native workspace search:** Native `grep_search`, `find_by_name`, and `list_dir` run directly on workspace paths while staying blocked on internal `.system_generated/` and state directories. Normal files up to 800 lines and 45 KiB (plus safe media and Antigravity rule/skill files) read in one shot; larger files require explicit slices up to 800 lines (see [CLI and hook reference](tools.md)).
3. **Background-task polling backoff:** Stops premature status polling loops and `/swarm` one-shot timers along a per-task exponential backoff curve (0 s to 600 s), letting Reactive Wakeup resume execution once a job exits. Optional conditioned stall watchdogs auto-clamp to the required floor instead of dropping monitoring (see [Lifecycle governance](governance.md)).
4. **Optional hook bridge to ACS-Transcript:** Inside live Antigravity sessions, Core ACS fills in the active conversation ID on `agy-context transcript` calls, blocks direct raw log reads, and enforces parent-controlled child access policies set via `agy-context transcript access` or first-line launch directives.

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](assets/default-vs-context-saver.svg)

## Quickstart

=== "NPX"
    ```bash
    npx --package=agy-context-saver agy-context setup
    ```

=== "Local checkout"
    ```bash
    npm run setup
    ```

=== "Check status"
    ```bash
    agy-context status
    # Or without editing PATH:
    npx --package=agy-context-saver agy-context status
    ```

## Companion integration: Agy-Squad

Multi-agent cohort planning, role-separated review gates, and SHA-256 evidence bundling live in the separate [Agy-Squad](https://paragon-ux.github.io/Agy-Squad/) package. When running multi-agent cohorts on `/swarm`, parents can lock down leaf workers while granting cross-session transcript inspection to designated reviewer roles:

```bash
agy-context transcript access --mode allowlist --allow @reviewer-*
```
