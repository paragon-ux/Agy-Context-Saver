# Core ACS

Core ACS (`agy-context` + hook + RTK) protects active Google Antigravity sessions so terminal noise, oversized file dumps, and polling loops do not crowd out your real work. Setup registers one global `PreToolUse` hook so top-level sessions, subagents, and `/swarm` workers share the same lightweight guard without duplicating hook processes.

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](../assets/default-vs-context-saver.svg)

## What Core ACS protects during a session

### Selective RTK command compression

Core ACS routes noisy test, build, lint, container, and git sync commands through [RTK](https://github.com/rtk-ai/rtk) (1.1.0 or newer). Inspection commands such as `rg`, `git diff`, and `ls`, along with piped commands, redirects, and machine-readable JSON or verbose reporter outputs, stay untouched so results remain lossless. Non-daemon commands that omit a wait timeout default to a 10-second synchronous window so short commands finish in one turn.

### Bounded file reads and workspace search

Native `grep_search`, `find_by_name`, and `list_dir` run directly on workspace paths while staying blocked on internal `.system_generated/` and runtime state directories. Ordinary workspace files up to 800 lines and 45 KiB (plus safe media files and Antigravity rules or skills) read in a single call. Larger files require explicit line ranges up to 800 lines so one stray read cannot consume a large share of the context window.

### Background-task and subagent timer pacing

When a background command or subagent is already running, Core ACS stops repeated polling loops so Antigravity's reactive wakeup can resume automatically once work finishes:

- Background task polling follows a per-task exponential backoff ladder (`0 s` to `600 s`), while conditioned stall watchdogs auto-clamp to the required floor instead of dropping monitoring.
- Direct subagents allow a single Check #1 expected-completion timer (`DurationSeconds >= 30`, bound to a strict non-self subagent conversation UUID in `TimerCondition`) with zero polling violations. Repeat checks on the same subagent step onto `180 s -> 450 s -> 600 s` backoff.
- One-shot `schedule` timers inside `/swarm` sessions stay blocked so swarm boards rely on reactive notifications.

## How the agent learns ACS without prompt bloat

Core ACS separates always-loaded rules from deep reference material so every prompt stays small:

- `rules/AGENTS.md` (`3.4 KB`) stays always loaded with core execution bounds, batching discipline, and transcript routing cues.
- The bundled `context-governance` skill splits deeper operational references into 10 compact topic pages under `skills/context-governance/references/` (each under 5 KiB, between 2.9 KiB and 4.3 KiB). Antigravity opens only the specific page needed for tasks such as transcript exports, access policies, watchdogs, or RTK troubleshooting.
- An automated offline legibility gate in `tests/test-transcript-architecture.mjs` and an opt-in live legibility probe verify that agents can still locate exact rules quickly after splitting the reference files.

## Safety boundaries and child access controls

### Protected configuration and state files

Core ACS blocks accidental edits to `~/.gemini/config/hooks.json`, backup files, plugin files, conversation databases, and hook state. Restricted child sessions are also blocked from running mutating `agy-context` lifecycle commands or editing governance files mid-run.

### Parent-controlled child transcript access

By default, sessions can inspect transcripts openly. A parent session can tighten visibility for its child subagents and `/swarm` workers using `agy-context transcript access` (`open`, `allowlist`, `self-only`, or `deny`) or immutable first-line launch directives in a child prompt. When Core ACS is active, the hook automatically fills in the active conversation ID and enforces the parent's policy before transcript commands execute.

### Guarded Native SQLite fallback

Most search, recall, and audit tasks use Antigravity's local JSONL logs through [ACS-Transcript](../transcript/index.md). A few host-internal records exist only in Antigravity's SQLite databases (`conversations/<id>.db` and `conversation_summaries.db`), including HTTP 429 API quota errors, post-hook rewritten effective tool arguments, and pre-fork history.

Core ACS enforces **Guarded Native** access for those cases: verified unrestricted top-level sessions (and child sessions authorized by their parent) can run strictly read-only `python3` (`sqlite3.connect("file:...?mode=ro", uri=True)`) or `sqlite3 -readonly` queries for small excerpts. Writes, bulk copies, non-read-only opens, lock-bypassing flags, and restricted child sessions stay hard-denied.

## Go deeper

- [Lifecycle governance and transcript access control](../governance.md): Backoff curves, file bounds, access modes, and Guarded Native SQLite rules.
- [Architecture and internals](../architecture.md): Hook dispatch topology, RTK Pre-Gate routing, capability grants, and streaming bounds.
- [RTK support matrix](../RTK-SUPPORT-MATRIX.md): Supported platforms, RTK configuration, and command rewrite coverage.
- [Installer hardening](../INSTALLER-HARDENING.md): SHA-256 binary verification, backup key-merging, and fail-closed checks.
- [Installation and setup](../installation.md): Prerequisites, what setup modifies, status checks, and uninstall.
- [ACS-Transcript guide](../transcript/index.md): Searching, auditing tokens and compactions, and exporting Markdown transcripts.
