# Core ACS

Core ACS (`agy-context` + hook + RTK) protects active Google Antigravity sessions so terminal noise, oversized file dumps, and polling loops do not crowd out your real work. Setup registers one global `PreToolUse` hook so top-level sessions, subagents, and `/swarm` workers share the same lightweight guard without duplicating hook processes.

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](../assets/default-vs-context-saver.svg)

## Measured savings and enforced ceilings

| Core ACS layer | Measured result or ceiling vs. native Antigravity |
| :--- | :--- |
| Matched 5-workload suite (with ACS-Transcript) | **`-46.8%`** non-cache input, **`-82.8%`** cache reads, **`-80.4%`** combined (`5.09x` fewer), **`0` vs. `54`** spills |
| Idle prompt & agent wiki | `0` MCP schemas (`3,394 B` rules, `+1,228` Turn-1 input tokens); **`-53.9%`** median lookup bytes across 10 pages (`<= 5 KiB`) |
| RTK compression (`rtk 1.1.0`) | **`-60.4%`** (`git status`), **`-95.3%`** (`git pull`), **`-96.0%`** (`cargo test` pass), **`-68.3%`** (fail, keeping diff/exit `101`); `rg` untouched |
| File bounds & polling prevention | `<= 800` lines / `<= 45 KiB` cap (`read_many_files` blocked; `-54.0%` bytes, `-6.6%` input on matched coding); `0`-turn Pure Yield + backoff |

See [Context savings and benchmarks](../context-savings.md) for per-workload tables, trade-offs, and methodology.

## What Core ACS protects during a session

### Selective RTK command compression

Core ACS routes noisy test, build, lint, container, and git sync commands through [RTK](https://github.com/rtk-ai/rtk) (1.1.0 or newer). Inspection commands such as `rg`, `git diff`, and `ls`, along with piped commands, redirects, and machine-readable JSON or verbose reporter outputs, stay untouched so results remain lossless. Non-daemon commands that omit a wait timeout default to a 10-second synchronous window so short commands finish in one turn.

### Bounded file reads and workspace search

Native `grep_search`, `find_by_name`, and `list_dir` run directly on workspace paths while staying blocked on internal `.system_generated/` and runtime state directories. Ordinary workspace files up to `800` lines and `45 KiB` (plus safe media files and Antigravity rules or skills) read in a single call. Larger files require explicit line ranges up to `800` lines, and `read_many_files` is denied so one call cannot dump multiple large files into context. Own step spillovers and `COMPLETED` task logs follow the same `800`-line / `45 KiB` read bounds, while `RUNNING` task logs stay blocked until the task finishes.

### Background-task and subagent timer pacing

When a background command or subagent is already running, Core ACS stops repeated polling loops so Antigravity's reactive wakeup can resume automatically once work finishes:

- Background task polling follows a per-task exponential backoff ladder (`0 s` to `600 s`). Conditioned task stall watchdogs (`TimerCondition="<convId>/task-X"`) auto-clamp values from `15 s` up to the required floor (`30 s -> 75 s -> 188 s -> 469 s -> 600 s`); unconditioned task timers or durations under `15 s` are hard-denied.
- Direct subagents allow one initial expected-completion timer (`DurationSeconds >= 30`, bound to a strict non-self subagent conversation UUID in `TimerCondition`) with zero polling violations. Repeat checks on the same subagent auto-clamp values from `30 s` up to the required floor (`180 s -> 450 s -> 600 s`), while durations under `30 s` or invalid `TimerCondition` values are hard-denied.
- One-shot `schedule` timers that poll `/swarm` boards or workers (or `TimerCondition="any"` poll loops) stay blocked so swarm boards rely on reactive notifications. Conditioned `task-*` watchdogs and remote CI timers remain allowed inside `/swarm`.

## How the agent loads guidance without prompt bloat

Agy-Context-Saver splits always-loaded rules from deep reference material across a shared agent knowledge layer so routine turns stay small:

- `rules/AGENTS.md` (`3.4 KB`) stays always loaded with core execution bounds, batching discipline, and transcript routing cues.
- The bundled `context-governance` skill splits deeper operational references into 10 compact topic pages under `skills/context-governance/references/` (each under `5 KiB`): 4 pages cover Core ACS (timers, RTK and lifecycle, file and config guards, and access policies) and 6 pages cover ACS-Transcript workflows. Antigravity opens only the specific page needed for a task.
- An automated offline legibility check and an opt-in live legibility probe verify that agents locate exact rules accurately across the split pages.

## Safety boundaries and child access controls

Core ACS is an application-layer guardrail designed to keep sessions lean and stop accidental tool misuse, not an OS sandbox or security boundary for untrusted code. See [SECURITY.md](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/SECURITY.md) for the full threat model and trust boundaries.

### Protected configuration, state, and benchmark files

Core ACS hard-denies edits to `~/.gemini/config/hooks.json`, backup files, plugin files, conversation databases, and hook state. Non-destructive edits to `~/.gemini/config/{config,mcp_config}.json` (or `~/.gemini/antigravity/{config,mcp_config}.json`) prompt for confirmation (`force_ask`) in unrestricted top-level sessions, while all child sessions are hard-denied from editing those config files or running `--user-export`, and restricted child sessions are also hard-denied from running mutating `agy-context` lifecycle commands. Edits to benchmark or evaluation directories (`benchmarks/`, `evaluation/`, `evaluators/`, `scoring/`, `ground_truth/`, `prompt_templates/`) also prompt for confirmation unless opted out with `AGY_DISABLE_BENCHMARK_GUARD=1`.

### Parent-controlled child transcript access

By default, sessions can inspect transcripts openly. A parent session can tighten visibility for its child subagents and `/swarm` workers using `agy-context transcript access` (`open`, `allowlist`, `self-only`, or `deny`) or immutable first-line launch directives in a child prompt. When Core ACS is active, the hook automatically fills in the active conversation ID and enforces the parent's policy before transcript commands execute.

### Guarded Native SQLite fallback

Most search, recall, and audit tasks use Antigravity's local JSONL logs through [ACS-Transcript](../transcript/index.md). A few host-internal records exist only in Antigravity's SQLite databases (`conversations/<id>.db` and `conversation_summaries.db`), including HTTP 429 API quota errors, post-hook rewritten effective tool arguments, and pre-fork history.

Core ACS enforces **Guarded Native** access for those cases: verified unrestricted top-level sessions (and child sessions authorized by their parent) can run strictly read-only `python3` (`sqlite3.connect("file:...?mode=ro", uri=True)`) or `sqlite3 -readonly` queries for small excerpts. Writes, bulk copies, non-read-only opens, lock-bypassing flags, and restricted child sessions stay hard-denied.

## Go deeper

- [Context savings and benchmarks](../context-savings.md): Consolidated Core ACS and ACS-Transcript measurements, ceilings, and methodology.
- [Lifecycle governance and transcript access control](../governance.md): Backoff curves, file bounds, access modes, and Guarded Native SQLite rules.
- [Architecture and internals](../architecture.md): Hook dispatch topology, RTK Pre-Gate routing, capability grants, and streaming bounds.
- [RTK support matrix](../RTK-SUPPORT-MATRIX.md): Supported platforms, RTK configuration, and command rewrite coverage.
- [Installer hardening](../INSTALLER-HARDENING.md): SHA-256 binary verification, backup key-merging, and fail-closed checks.
- [Installation and setup](../installation.md): Prerequisites, what setup modifies, status checks, and uninstall.
- [ACS-Transcript guide](../transcript/index.md): Faster transcript engine covering log tracing, token and compaction telemetry, and Markdown exports.
