# Architecture & Internals

`Agy-Context-Saver` (`v2.3.0`) separates live-session protection (**Core ACS**) from local log recall and forensics (**ACS-Transcript**): Core ACS pairs a thin lazy-loaded `PreToolUse` hook router (`scripts/execution-guard-hook.mjs` dynamically importing `scripts/hook/{file,shell,task}-guard.mjs`), shared lifecycle helpers (`lib/path-guards.mjs`, `lib/access-policy.mjs`, `lib/backoff.mjs`, `scripts/state-dir.mjs`, `scripts/rtk-run.mjs`), and **RTK (`>= 1.1.0`)**, while ACS-Transcript runs its streaming JSONL engine (`lib/transcript-core.mjs`, `bin/agy-context.mjs`) behind an isolated module boundary ready for standalone extraction.

![Agy-Context-Saver and RTK execution topology](assets/architecture-overview.svg)

---

## Default Session vs. Agy-Context-Saver

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](assets/default-vs-context-saver.svg)

---

## Division of Responsibilities

### Core ACS (`agy-context` + `PreToolUse` hook + RTK `>= 1.1.0`)
- **RTK shell compression (`>= 1.1.0`):** Compresses noisy test, build, lint, container, and `git status`/`push`/`pull`/`fetch` stdout via the Narrow High-ROI Pre-Gate (`rtk hook antigravity`, configurable via `AGY_RTK_MODE=pregate|off`, default `pregate`), reads step spillovers and completed task logs (`rtk read`, including `cat` and single unquoted forward-slash `head -n <N>` / `tail -n <N>` auto-rewrites), and filters command output on demand (`rtk err`, `rtk summary`).
- **Reactive lifecycle backoff:** Enforces per-task Reactive Wakeup backoff, remote CI timers, and conditioned stall-watchdog auto-clamping on `manage_task` and `schedule` (`30s -> 75s -> 188s -> 469s -> 600s` per task/remote CI; `180s -> 450s -> 600s` per direct subagent), backed by a single global `PreToolUse` registration and a 5-strike `force_ask` circuit breaker.
- **Workspace file bounds:** Bounds large workspace `read_file` calls (unified `800` lines / `45 KiB` rule: auto-allowing `<= 800` lines & `<= 45 KiB`, safe multimodal media, and special files; denying omitted bounds on larger files while allowing explicit slices up to `800` lines) while leaving native `grep_search`, `find_by_name`, and `list_dir` unblocked on workspace paths.
- **State, config, and benchmark protection:** Protects `.system_generated/` and the state directory (`getStateDir()`, `~/.local/state/agy-context-saver` on POSIX or `%LOCALAPPDATA%\agy-context-saver` on Windows) across all native file tools (including `multi_replace_file_content`) and symlinks, while cleanly allowing own-session `<ownBrainDir>/.system_generated/swarm/plan.json` (Swarm UI Overview), nested `logs/`/`tasks/`/`steps/` paths inside user `scratch/`/`browser_sandbox/`/`swarm_view/` brain subdirs (rejecting `..`, `$`, dotfiles, and `.system_generated/`), and top-level non-symlink `force_ask` edits to `mcp_config.json` / `config.json`. Also guards benchmark and evaluation files against unapproved edits (`AGY_DISABLE_BENCHMARK_GUARD=1` opt-out for top-level non-evaluation repos).
- **Optional hook bridge to ACS-Transcript:** Auto-injects `--id <callerConvId>` on `agy-context transcript` calls inside Antigravity sessions and enforces parent-controlled child access policies (CLI policies, first-line launch directives, and 10-second single-use capability grants).

### ACS-Transcript (`agy-context transcript`)
- **Bounded log inspection and post-compaction recall:** Streams Markdown and JSON transcript turns, match-centered regex queries, bounded local `jq` projections, session lineage lists, health audits, inline-safe step ranges, and sanitized or readable user Markdown exports via `agy-context transcript` (`read`, `query`, `step`, `analyze`, `health`, `list`, `export`, `access`), recovering full pre-compaction steps and masked exit-0 failures from `transcript_full.jsonl`.
- **Isolated extraction boundary:** Keeps `lib/transcript-core.mjs` and the `transcript` subcommand handlers decoupled from `scripts/hook/*` and `scripts/install-register.mjs` (enforced by `tests/test-transcript-architecture.mjs`) so ACS-Transcript can be moved into a standalone package without taking hook governance along.

---

## Modular Hook Topology & Guardrail Boundary

### Single Global Hook Surface (No Standalone Mirror)
`agy-context setup` registers a single `PreToolUse` entry in `~/.gemini/config/hooks.json` pointing directly to `~/.gemini/config/plugins/agy-context-saver/scripts/execution-guard-hook.mjs` (the plugin's own `hooks.json` is `{}`). Every governed tool call across top-level sessions, subagents, and `/swarm` workers spawns **1** Node.js process with zero standalone `~/.gemini/config/scripts/` mirror copy and zero dual-hook deduplication or lockfile overhead (`setup` and `uninstall` automatically remove any legacy `~/.gemini/config/scripts/execution-guard-hook.mjs` mirror from earlier v2.x releases). The router honors `plugins["agy-context-saver"].enabled === false` in `~/.gemini/config/config.json`, and the global hook command returns `{"decision":"allow"}` cleanly with exit `0` if the plugin directory is uninstalled from the UI or CLI.

### Lazy-Loaded 3-Module Hook & Shared Libraries
Running directly inside the installed plugin directory allows the hook to stay modular and share single-source-of-truth helpers across the hook, CLI, and installer:
- **`scripts/execution-guard-hook.mjs`**: Thin stdin/stdout router that exits immediately for non-governed tools and dynamically `import()`s only the matching tool-family module:
  - **`scripts/hook/file-guard.mjs`**: Workspace discovery, unified `800L / 45 KiB` `read_file` bounds, spillover and completed task-log reads (single-shot up to `800` lines and `45 KiB`; bounded `<= 800`-line slices above that), narrow own-session `.system_generated/swarm/plan.json` allowlist (`read_file`/`write_file`/`edit_file` only), and file-write internal-state, user-config (`force_ask` for top-level non-symlink `mcp_config.json`/`config.json`; hard-`deny` for global `hooks.json`, `*.bak`, symlinks, ACS files, and all child sessions), and benchmark checks.
  - **`scripts/hook/shell-guard.mjs`**: Segment-level Narrow High-ROI RTK Pre-Gate (`AGY_RTK_MODE=pregate|off`), direct `.system_generated/` and `getStateDir()` checks, linear brain subdir carve-outs (`scratch/`/`browser_sandbox/`/`swarm_view/`) and safe direct artifact extensions, non-destructive top-level `force_ask` vs. destructive/child hard-`deny` on user configs, simple shell wrapper unwrapping (`sh -c`, `bash -c`, `cmd /c`), `agy-context transcript` CLI governance, and `gh` blocking-watch protection.
  - **`scripts/hook/task-guard.mjs`**: Per-task and direct-subagent backoff ledger, remote CI `schedule` timers, conditioned watchdog auto-clamping, and 5-strike `force_ask` circuit breaker.
  - **`scripts/hook/common.mjs`**: Shared hook session-state, logging, and decision-response helpers.
- **Shared libraries**: `lib/path-guards.mjs` (canonical symlink-following `resolveRealOrAncestorPath()` and containment helpers), `lib/access-policy.mjs` (parent policies, launch directives, lineage, and atomic capability grants), `lib/backoff.mjs` (shared backoff curve and polling detectors), `scripts/state-dir.mjs`, and `scripts/rtk-run.mjs`.

### Narrow Application-Layer Guardrail Boundary
`Agy-Context-Saver` provides **user-space application-layer governance within a single-OS-account cooperating-writer boundary** for accidental context bloat, direct internal-state access (`.system_generated/`, `getStateDir()`), symlinks, simple shell wrappers (`sh -c`, `bash -c`, `cmd /c`), and single-use CLI capability grants, **not** an OS-kernel sandbox (`seccomp`, `Landlock`, or container namespace isolation). It intentionally does not attempt obfuscation decoding (such as Base64/Hex/encoded-command brute-force) or multi-language static analysis, and never blocks unrestricted top-level developer scripts.

---

## Technical Subsystems

### 1. Narrow High-ROI RTK Pre-Gate (`>= 1.1.0`)
The `PreToolUse` hook intercepts `run_command` via `scripts/hook/shell-guard.mjs`. After running internal state, transcript access, and task backoff checks, it evaluates each shell segment before spawning `rtk hook antigravity`:
- High-ROI noisy runners (`pytest`, `python -m pytest`/`mypy`, `uv run pytest`/`ruff`/`mypy`/`ty`, `cargo test`/`build`/`clippy`, `go test`/`build`/`vet`, `vitest`, `jest`, `tsc`, `eslint`, `ruff`, `npm run lint` / `npm lint`, `pnpm run lint` / `pnpm install`/`outdated`/`lint`/`tsc`/`list`, `bun test`/`build`/`install`/`add`, `docker build`/`ps`/`logs`/`compose ps|logs|build`, `kubectl get`/`logs`/`describe`/`apply`, `git status`/`push`/`pull`/`fetch`) and scoped internal spillover/completed task-log reads receive compact `rtk` rewrites (including inside `bash -c` / `sh -c` / `cmd /c` wrappers and `2>&1`/`2>/dev/null` stderr redirects).
- Precision inspection tools (`find`, `grep`, `rg`, `ls`, `wc`, `diff`, `ps`, `git diff`/`show`/`log`, workspace `cat`/`head`/`tail`), generic `npm run`/`pnpm run`/`bun run` scripts (which only wrap `rtk <pm> run` for ~0.1% boilerplate stripping), pipes, stdout/file redirects, machine-readable outputs (`--json`, `--porcelain`, `git status -sb`, `-o json`, etc.), any explicit `--reporter`/`--reporters` flag on `vitest`/`jest` (direct or via `npx`/`bunx`, preventing RTK JSON-parser override and failure truncation), `npx`/`bunx` (and `pnpm tsc`) when a project-local `node_modules/.bin/<tool>` is shadowed by a different binary on global `PATH` (preventing WSL2 Windows-`tsc` crashes and version skew), and `vitest >= 5` projects when host RTK is `< 1.2.0` (`1.1.0`) bypass `rtk` completely (zero subprocess spawn, lossless output). Bare `rg` stays completely untouched and lossless even when host `rg` is absent (no silent `rg -> grep` transpilation). Explicit `rtk ...` invocations stay intact, and plugin-local off-`PATH` `rtk` (including `uv run rtk ...`) rewrites cleanly.
- Authorized `agy-context transcript` calls in both `open` and `self-only` modes have `--id <callerConvId>` injected when `--id` is omitted or `current`.
- Unset `WaitMsBeforeAsync` on non-daemon commands is upgraded to `10,000ms` so short commands finish in-turn.

### 2. Workspace File Bounds & Output Inspection
To prevent multi-thousand-line file dumps without obstructing normal exploration:
1. **Native workspace discovery:** `grep_search`, `find_by_name`, and `list_dir` run directly on workspace paths while remaining blocked on `.system_generated/` and `getStateDir()`.
2. **Unified `read_file` / `view_file` bounds:** Workspace files (`<= 800` lines and `<= 45 KiB`), safe workspace multimodal media (`.png`, `.jpg`, `.webp`, `.pdf`, audio/video), and Antigravity special files (`SKILL.md`, `AGENTS.md`, own brain artifacts, own `.system_generated/swarm/plan.json`, `swarm_view/`, `.gemini/config/`) pass without slice bounds. Larger files (`> 800` lines or `> 45 KiB`) deny omitted bounds and accept explicit slices up to `800` lines (EOF-clamped). `read_many_files` and `ByteOffset`-only reads remain denied.
3. **Spillovers and completed task logs:** Own non-symlink step output spillovers (`.system_generated/steps/<step>/output.txt`) and completed background task logs (`tasks/<taskId>.log`) allow single-shot `read_file` without line bounds when `<= 800` lines and `<= 45 KiB` (no `ByteOffset`), bounded `read_file` slices (`<= 800` lines) on larger files, or single unchained `rtk read <path>` calls once finished (`cat`, and single unquoted forward-slash `head -n <N>` / `tail -n <N>` auto-rewrite via `rtk`; `--head-lines 800` / `--tail-lines 800` required above `45 KiB`; `RUNNING` task logs are always denied).

### 3. Internal State, State Directory & Shell Wrapper Checks
Segment-, quote-, and heredoc-aware shell parsing and shared symlink-following path guards (`lib/path-guards.mjs`) protect `.system_generated/` and `getStateDir()`:
- Direct file tool or shell access to `.system_generated/logs/transcript*`, running `tasks/*.log`, `<stateDir>/transcript-access.json`, and `agy-session-*.json` is denied in `PreToolUse` (after stripping leading shell redirections and resolving GNU and BSD `sed` in-place flags plus `cp`/`ln`/`mv`/`install` destination flags). Narrow ergonomic carve-outs keep normal Antigravity workflows unblocked without weakening isolation: own-session `<ownBrainDir>/.system_generated/swarm/plan.json` allows non-symlink `read_file`/`write_file`/`edit_file` (denying symlinks, sibling sessions, `ByteOffset`, `read_many_files`, and discovery tools); linear `isProtectedBrainSubpath()` exempts user `scratch/`, `browser_sandbox/`, and `swarm_view/` subdirs from `logs/`|`tasks/`|`steps/` denials while keeping `..`, `$`, dotfiles, and `.system_generated/` denied everywhere alongside expanded safe direct artifact extensions (`.csv`, `.zip`, `.mp4`, etc.); and top-level unrestricted non-symlink edits to `mcp_config.json`/`config.json` prompt via `force_ask` while global `hooks.json`, `*.bak`, destructive shell verbs (`rm`/`mv`/`ln`/etc.), plugin files, and all child sessions stay hard-`deny`.
- Simple shell wrappers (`sh -c`, `bash -c`, `cmd /c`) are unwrapped for direct `.system_generated/` and `getStateDir()` checks, and restricted child sessions are blocked from directly importing `transcript-core.mjs` or running `bin/agy-context.mjs`, while unrestricted top-level developer scripts are allowed without obstruction.
- When a child session is restricted (`deny` or `self-only`), `.system_generated` denial messages state that transcript access is disabled by parent policy rather than suggesting `agy-context transcript`, avoiding futile retry turns.

### 4. Per-Task Lifecycle Ledger
Polling and watchdog counters are tracked per task and per direct subagent inside `<stateDir>/agy-session-<convId>.json` (`session.taskBackoff[taskKey]`, capped at 64 entries and automatically pruned when `getTaskState()` reports `COMPLETED` or past the 1-hour TTL, with flat `session.pollCount` kept only as a fallback for unkeyed calls; expired per-conversation `agy-session-*.json` files are also automatically pruned past the 1-hour TTL):
- Fresh background tasks always start at Level 0 (`0s` immediate Check #1 and `>= 30s` / `45s` conditioned watchdog) without cross-task bleed from earlier tasks.
- Conditioned task watchdogs (`>= 15s`) and conditioned direct-subagent stall watchdogs (`>= 30s`, bound to `TimerCondition="<subagentConvId>"`) auto-clamp via `overwrite: { DurationSeconds: requiredBackoffSec }` instead of stripping monitoring, while abusive micro-polls, unconditioned polling loops, and `/swarm` one-shot timers remain hard-denied.
- Prompt keywords (`debug`, `stuck`, `timeout`) do not bypass backoff rules.
- Reaching 5 cumulative denials across polling, internal state, or transcript access guards triggers `force_ask`, pausing autonomous execution and prompting the user.

---

## Parent Transcript Access Governance

![Parent transcript access precedence and capability grants](assets/transcript-access-governance.svg)

### 1. Control Surfaces: CLI Policy and Launch Directives
- **CLI policy (`agy-context transcript access` / `policy`):** Parents update cohort access via `--status`, `--off` (`--deny-children`), `--on` (`--reset`), `--self-only`, `--mode <open|allowlist|self-only|deny>`, `--allow <id,@roster*...>`, `--deny <id,@roster*...>`, `--ttl <sec>`, and `--json` (plus positional shorthands `status`, `off`, `on`, `reset`, `self-only`).
- **First-line launch directives:** Placing `[agy-transcript-access: deny]`, `[agy-transcript-access: self-only]`, or `[agy-transcript-access: allow]` on the first non-empty line of a `define_subagent` prompt, `invoke_subagent` prompt, or `/swarm` `brief` scopes that child at launch.
- **Prompt-echo immunity:** Lineage parsing inspects only the first non-empty line of the child's initial assignment (`Step 0` / `Step 1`), matching standalone `[agy-transcript-access: ...]` syntax with an optional `@roster` prefix and ignoring directives in later paragraphs or code fences.

### 2. 5-Tier Precedence Order
1. **Tier 1 (Policy Owner):** The parent session (`ownerId`) retains unrestricted read and policy mutation access.
2. **Tier 2 (Explicit CLI `--deny`):** Matches `<convId>` or `@<roster-name>` (including prefix globs such as `@worker*`) and denies access.
3. **Tier 3 (Explicit CLI `--allow`):** Matches `<convId>` or `@<roster-name>` (including prefix globs such as `@reviewer-*`) and allows access.
4. **Tier 4 (First-Line Launch Directive):** Applies the child's `[agy-transcript-access: deny|self-only|allow]` header when present.
5. **Tier 5 (Cohort Default Mode):** Falls back to the policy's base mode (`open`, `allowlist`, `self-only`, or `deny`).

### 3. Stale-Lock Protection
To ensure a parent session running `agy-context transcript access --off` never locks out a later top-level user conversation:
1. **Parent-keyed policies with 1-hour TTL:** Policies are stored under `policies[ownerId]` in `<stateDir>/transcript-access.json` with a default 3600-second TTL and pruned automatically when expired (alongside automatic TTL pruning of expired per-conversation `agy-session-*.json` files).
2. **Top-level `USER_INPUT` bypass and child `sender=` binding:** Top-level user sessions (`Step 0` is `USER_INPUT` with no `<SYSTEM_MESSAGE>` `sender=<parentConvId>` header) bypass foreign parent restrictions, while child subagents and `/swarm` workers bind to their `sender=<parentConvId>` parent policy.
3. **`agy-context status` reporting:** `agy-context status` displays the active policy mode, owner session ID, allow/deny lists, and remaining TTL.

### 4. Single-Use Capability Grants & Path Containment
When `PreToolUse` authorizes a transcript read or policy mutation while a restriction is active, it writes a 10-second single-use atomic grant file under `<stateDir>/grants/`: read grants (`grant-*.json`) bind `callerConvId`, canonical `subcommand`, `targetConvId` (`parent:<uuid>` or `multi:<id1,id2,...>` on `health` and `export`, `null` or `parent:<uuid>` on `list`, and canonical realpath-derived conversation ID on brain-contained `--file` reads), and `mode`, while policy mutation grants (`mut-*.json`) bind `callerConvId`. `verifyTranscriptCoreAccess()` and `manageTranscriptAccessPolicy()` in `lib/access-policy.mjs` / `lib/transcript-core.mjs` atomically claim (`renameSync`) and verify those fields, and unlink the claimed grant upon path resolution and on any subcommand-matched early error, while `resolveTranscriptPath()` and shared `lib/path-guards.mjs` (`resolveRealOrAncestorPath()`) independently restrict `--file` to `<brainDir>/<callerConvId>` in `self-only` mode, `<brainDir>` under any active policy or launch restriction, and symlink-safe targets on `--out`. Caller identity resolves `ANTIGRAVITY_CONVERSATION_ID` first (native `run_command`) with `GEMINI_CONVERSATION_ID` fallback and conflict denial, and launch-restriction directory scans cap traversal at `512` entries and `256` fresh records. Together, the hook and CLI provide user-space application-layer governance within a single-OS-account cooperating-writer boundary (not an OS-kernel sandbox).

---

## Resource and Streaming Design

- **Stream cleanup:** All `readline` and transcript file streams close inside `try / finally` blocks with explicit `fileStream.destroy()`.
- **Lazy hook dispatch & direct RTK delegation:** Non-governed tools exit immediately in `scripts/execution-guard-hook.mjs` without loading guard modules; eligible `run_command` segments spawn `rtk hook antigravity` directly over stdin JSON, falling back to plugin binary paths only on `ENOENT`.
- **256 KB tail-window task resolution & TTL pruning:** Task state checks scan the trailing 256 KB of `transcript.jsonl` once per pruning pass with literal substring matching before falling back to full-file reads, and expired `agy-session-*.json` files are pruned automatically past the 1-hour TTL.
- **Fast denial ordering:** Internal state guards, transcript access checks, and running task log denials execute before spawning `rtk hook antigravity`.
- **Single-pass `transcript_full.jsonl` hydration, RegExp-free query matchers & two-tier clamping:** `queryTranscript` in `lib/transcript-core.mjs` bounds memory with an $O(1)$ `CircularRingBuffer`, compiles queries through `getCompiledRegex(pattern)` into a uniform RegExp-free `{ source, flags: "i", test(input), toString() } | null` matcher (not a native `RegExp` instance and without `.exec()`; pairing the bounded Thompson NFA, including runtime-independent ES2025 alternative-scoped duplicate named capture groups across Node.js 22+, with a zero-allocation $O(N + M)$ KMP literal matcher using ECMA-262 case canonicalization), accumulates truncated candidate step indices during the compact scan, and performs a single streaming pass over `transcript_full.jsonl` in `auto` mode instead of re-reading per chunk. Inline defaults across `read`, `outline`, `query`, `tools`, `step`, and `export --sanitized` enforce a `9,200`-byte inline ceiling (and `analyze` enforces a hard `9,200`-byte JSON output error ceiling, with continuation `nextCursor`, `--line-start`, and `--step` hints, match-centered `[L#]` summaries, collapsed duplicate tool previews, middle-elided paths, and order-independent boilerplate stripping) to stay under `run_command`'s `~10 KiB` spillover boundary, while `--full`, `--max-chars`, and `--out` enable the `512 KB` deep tier and surgical `--line-start`/`--line-end` extraction without intermediate clamp loss.
