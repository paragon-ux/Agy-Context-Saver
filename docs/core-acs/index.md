# Core ACS

Core ACS (`agy-context` + hook + RTK) protects active Google Antigravity sessions so terminal noise, oversized file dumps, and polling loops do not crowd out your real work. Setup registers one global `PreToolUse` hook so top-level sessions, subagents, and `/swarm` workers share the same lightweight guard without duplicating hook processes.

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](../assets/default-vs-context-saver.svg)

## Measured savings and enforced ceilings

- **Visual Context Pack (`3` matched multi-file coding & audit workloads, `162 KB` to `265 KB`, `N=3` / 18 runs on `gemini-4-neon-high`):** **`-51.9%`** fresh non-cache input tokens (`361,995` vs. `752,698`, `9/9` wins), **`-53.2%`** average peak context (`35,692` vs. `76,262`, `9/9`; **`-64.1%`** median on the 8-file trace), **`-29.0%`** combined input + cache (`9/9`), **`-27.9%`** estimated net billable tokens (`1 : 0.1 : 5`, `9/9`; `-40.1%` median on 8-file trace), and `99/99` rubric parity (the `+92.8%` output and `1.98x` duration overhead on short 2 to 5 turn tasks came from the retired `v3.0.x` `6x9` layout).
- **Visual Context Pack `v3.1.0` `7x11` density ablation (`37` stream-audited runs across 5 frontier models, `123.9 KB` JS + Rust canary):** Widening cell spacing from `6x9` to `7x11` with boundary-aware wrapping achieved **`12/12` (`100%`)** exact `25/25` on Gemini 4 (up from `0/12` at `6x9`), cut pooled billable cost **`-24.3%`** (`pure`) to **`-30.5%`** (`<= 60`-line slices) vs. native plain text (`+44.0%` at `6x9`), and ran **`1.14x` to `1.28x` faster** than native once packed ([full benchmark](../visual-pack-benchmark.md)).
- **Idle prompt & on-demand reference pages:** `0` MCP tool schemas (`+1,228` to `+1,257` measured Turn-1 input tokens for `3,394 B` `rules/AGENTS.md` + skill metadata, `-40.0%` vs. `v2.1.x`) and **`-53.9%`** median lookup bytes vs. `v2.1.x` monolithic files across `11` pages (`<= 5 KiB` each).
- **RTK shell compression (`rtk 1.1.0` smoke fixtures, `364 B` to `1.2 KB` raw):** **`-60.4%`** (`git status`, `737 B -> 292 B`), **`-95.3%`** (`git pull`, `364 B -> 17 B`), **`-96.0%`** (`cargo test` pass, `998 B -> 40 B`), and **`-68.3%`** (`cargo test` fail, `1,177 B -> 373 B`, keeping panic diff and exit `101`); `rg` stays untouched.
- **Deterministic ceilings:** Direct reads cap at `<= 800` lines / `<= 45 KiB` (on verified Gemini 4 models in `auto` mode, denials on eligible `>= 64 KiB` files suggest `agy-context pack` for bulk comprehension and `read_many_files` auto-packs `>= 64 KiB` workspace code; explicit CLI `agy-context pack` starts at `>= 24 KiB`); background waits use `0`-turn waits (ending turns until completion wakeup) plus exponential backoff.

On short, clean 4-turn edits over small files, Core ACS's `+1,228`-token Turn-1 prompt cost does not pay back immediately (see Workload 1 in [Context savings and benchmarks](../context-savings.md)); it pays off on longer multi-turn sessions, noisy test/build suites, large files (`> 800` lines), and async waits.

## What Core ACS protects during a session

### Selective RTK command compression

Core ACS routes noisy test, build, lint, container, and git sync commands through [RTK](https://github.com/rtk-ai/rtk) (1.1.0 or newer). Inspection commands such as `rg`, `git diff`, and `ls`, along with piped commands, redirects, and machine-readable JSON or verbose reporter outputs, stay untouched so results remain lossless. Set `AGY_RTK_MODE=off` to bypass RTK rewriting while keeping all other Core ACS guardrails active. Non-daemon commands that omit a wait timeout default to a 10-second synchronous window (`AGY_MAX_WAIT_MS` overrides that ceiling) so short commands finish in one turn.

### Visual Context Pack (proxy-free, pxpipe-style PNG reads for Gemini 4)

![Core ACS Visual Context Pack vs. Native File Reading N=3 Benchmark](../assets/visual-pack-benchmark.svg)

When a task needs whole-codebase context across large multi-file workspace code (`>= 64 KiB` spontaneous / `read_many_files` auto-pack; `>= 24 KiB` explicit CLI floor), `agy-context pack [paths...]` renders full line-numbered source code into `<= 1568x728` Spleen `7x11`-spaced PNG pages (`222` columns on verified Gemini 4 models including Argon, Neon, Carbon, Hydrogen, Pro, Flash, Helium, and Orchestrator Neon/Carbon, excluding `lite` variants; token- and line-boundary-aware wrapping; `20`-page default cap and `32`-page hard cap) plus a code-tuned verbatim factsheet (`[REGEXES]`, `[CONSTANTS]`, `[LOOP_BOUNDS]`, `[SYMBOLS]`, `[UNICODE_VERBATIM]`, `[TOKENS]`) using Node's built-in `zlib` and a `5.4 KB` SHA-256-verified gzipped atlas (automatically switching to 3-column indentation-preserving layouts for Python, YAML, Makefile, Haskell, and Nim, and 2 columns for `git diff`). The agent loads the pages in one parallel native `read_file` turn (`MediaResolution: "high"`, zero MCP schemas, zero API proxy), avoids re-reading packed files in full as text, and takes narrow `<= 60`-line `read_file` slices before calling `edit_file`, quoting exact syntax, or verifying un-factsheeted inline literals and comments. Persist a default across Antigravity Desktop, IDE, and CLI with `agy-context pack --set-mode <auto|manual|off>` (stored in `<stateDir>/px-config.json`), or override per shell with `AGY_PX_MODE=auto|manual|off`. `manual` disables `read_many_files` auto-packing and asks for confirmation (`force_ask`) before running CLI `pack` or `transcript export --visual` inside chat; `off` hard-denies visual packing inside `PreToolUse` with no `--force` bypass.

### Bounded file reads and workspace search

Native `grep_search`, `find_by_name`, and `list_dir` run directly on workspace paths while staying blocked on internal `.system_generated/` and runtime state directories. Ordinary workspace files up to `800` lines and `45 KiB` (plus safe media files and Antigravity rules or skills) read in a single call. Larger files require explicit line ranges up to `800` lines (on verified Gemini 4 models in `auto` mode, denials for eligible `>= 64 KiB` workspace files also suggest `agy-context pack`), and `read_many_files` is intercepted so one call cannot dump raw multi-file payloads into context (workspace code packs `>= 64 KiB` auto-pack on verified Gemini 4 models; otherwise it falls back to bounded text reads). Own step spillovers and `COMPLETED` task logs follow the same `800`-line / `45 KiB` read bounds, while `RUNNING` task logs stay blocked until the task finishes.

### Background-task and subagent timer pacing

When a background command or subagent is already running, Core ACS stops repeated polling loops so Antigravity's reactive wakeup can resume automatically once work finishes:

- Background task polling follows a per-task exponential backoff ladder (`0 s` to `600 s`). Conditioned task stall watchdogs (`TimerCondition="<convId>/task-X"`) auto-clamp values from `15 s` up to the required floor (`30 s -> 75 s -> 188 s -> 469 s -> 600 s`); unconditioned task timers or durations under `15 s` are hard-denied.
- Direct subagents allow one initial expected-completion timer (`DurationSeconds >= 30`, bound to a strict non-self subagent conversation UUID in `TimerCondition`) with zero polling violations. Repeat checks on the same subagent auto-clamp values from `30 s` up to the required floor (`180 s -> 450 s -> 600 s`), while durations under `30 s` or invalid `TimerCondition` values are hard-denied.
- One-shot `schedule` timers that poll `/swarm` boards or workers (or `TimerCondition="any"` poll loops) stay blocked so swarm boards rely on reactive notifications. Conditioned `task-*` watchdogs and remote CI timers remain allowed inside `/swarm`.

## How the agent loads guidance without prompt bloat

Always-loaded `rules/AGENTS.md` carries only core execution bounds, batching discipline, visual-pack routing, and transcript cues. Deeper operational references live in the bundled `context-governance` skill as `11` topic pages under `skills/context-governance/references/` (`5` for Core ACS timers, RTK/lifecycle, file/config guards, visual packing, and access policies; `6` for ACS-Transcript), verified by automated offline and live legibility checks so Antigravity opens only the page it needs.

## Safety boundaries and child access controls

Core ACS is an application-layer guardrail designed to keep sessions lean and stop accidental tool misuse, not an OS sandbox or security boundary for untrusted code. See [SECURITY.md](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/SECURITY.md) for the full threat model and trust boundaries.

### Protected configuration, state, and benchmark files

Core ACS hard-denies edits to `~/.gemini/config/hooks.json`, backup files, plugin files, conversation databases, and hook state. Non-destructive edits to `~/.gemini/config/{config,mcp_config}.json` (or `~/.gemini/antigravity/{config,mcp_config}.json`) prompt for confirmation (`force_ask`) in unrestricted top-level sessions, while all child sessions are hard-denied from editing those config files or running `--user-export`, and restricted child sessions are also hard-denied from running mutating `agy-context` lifecycle commands. Edits to benchmark or evaluation directories (`benchmarks/`, `evaluation/`, `evaluators/`, `scoring/`, `ground_truth/`, `prompt_templates/`) also prompt for confirmation unless opted out with `AGY_DISABLE_BENCHMARK_GUARD=1` (ignored in `deny` and `self-only` restricted child sessions).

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
- [ACS-Transcript guide](../transcript/index.md): High-speed local transcript engine covering log tracing, token and compaction telemetry, and Markdown exports.
