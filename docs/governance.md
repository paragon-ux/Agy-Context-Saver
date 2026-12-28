# Lifecycle Governance & Hooks

The single global `PreToolUse` hook (`agy-context-saver`, registered in `~/.gemini/config/hooks.json` and routed via `scripts/execution-guard-hook.mjs` into lazy-loaded `scripts/hook/{file,shell,task}-guard.mjs` modules) evaluates tool calls before Antigravity executes shell commands, file reads/writes, or background task checks.

![PreToolUse hook interception flow](assets/hook-interception-flow.svg)

---

## 3-Layer Governance Rules

### Layer 1: Reactive Lifecycle & Polling Backoff

#### 1. Pure Yield Default, Per-Task Exponential Backoff & Opt-In Watchdogs
Instead of polling `manage_task(Action='status')` in loops or firing intermediate timers on routine local builds, agents default to **Pure Yield**, ending their turn immediately (no `schedule` timer, no Pre-Yield Status Card) and letting **Reactive Wakeup** (`<SYSTEM_MESSAGE>`) resume execution once on process exit. Diagnostic status checks and opt-in conditioned stall watchdogs are tracked per task (`session.taskBackoff[taskKey]`, automatically pruned when `getTaskState()` reports `COMPLETED` or past TTL, with flat `session.pollCount` kept only as a fallback for unkeyed calls) along an exponential cooldown curve:

```text
requiredBackoffSeconds = min(600, round(30 * 2.5^max(0, pollCount - 1)))
```

| Check # | Required Cooldown | Purpose | Action if Premature |
| :---: | :---: | :--- | :--- |
| **Check 1** | **0s (immediate)** | Initial check upon launch (isolated per task) | **Allowed** (`pollCount = 1`) |
| **Check 2** | **30s** | Check for fast tasks | **Denied** with remaining cooldown and Pure Yield guidance |
| **Check 3** | **75s** | Standard build progress | **Denied** with remaining cooldown and Pure Yield guidance |
| **Check 4** | **188s** | Test suite check | **Denied** with remaining cooldown and Pure Yield guidance |
| **Check 5** | **469s** | Long build or hung process | **Denied** with remaining cooldown and Pure Yield guidance |
| **Check 6+** | **600s** | Prolonged process | **Denied**; trips `force_ask` circuit breaker at 5 denials |

- **Immediate operations:** `manage_task(Action='kill')` and `manage_task(Action='send_input')` are always allowed immediately (`0s` cooldown, zero penalties).
- **Blocking CI watch loops denied & remote CI timers:** `gh pr checks --watch` / `-w` and `gh run watch` inside `run_command` are denied because CI runner queues can hang indefinitely; run one-shot snapshots (`gh pr checks`, `gh run list`) paired with backoff-compliant remote CI `schedule` timers (`DurationSeconds >= 30`, scaling `30s -> 75s -> 188s -> 469s -> 600s`, auto-clamping `15..required-1`; no local `task-X` `TimerCondition` required).
- **Pure Yield default vs. opt-in conditioned task watchdogs:** For routine local background `run_command` jobs, yield immediately without calling `schedule` or printing a Pre-Yield Status Card. On unattended `/goal` runs or hang-prone jobs, agents may opt into a conditioned watchdog (`schedule(DurationSeconds=<N>, TimerCondition="<convId>/task-X")`, recommended `45-60s` for quick/hang-risk scripts, `120-180s` for full local test suites/builds, `300-600s` for heavy E2E/Docker sweeps). Perform an immediate Check #1 (`0s`) *before* arming `schedule` if needed (once `schedule` arms a watchdog, Check #1 waits for that watchdog cooldown by design). Conditioned task watchdogs with `DurationSeconds >= 15` shorter than the task's current required backoff (`30s -> 75s -> 188s -> 469s -> 600s`) auto-clamp via `overwrite: { DurationSeconds: requiredBackoffSeconds }`; abusive micro-polls (`< 15s`) and unconditioned task polling loops remain hard-denied.
- **Direct `invoke_subagent` timers vs. `/swarm` ban:** One-shot `schedule` timers polling `/swarm`, `swarm_wait`, `swarm_monitor`, `swarm board`/`worker`/`status`, `board message`, or `TimerCondition="any"` poll loops remain strictly denied (`swarm_wait` sleeps at zero token cost while `swarm_monitor` `*/3` handles stall detection; ordinary reminders mentioning `squad` or `board` alone and conditioned `task-*` watchdogs are allowed). Direct `invoke_subagent` runs may optionally arm a Check #1 expected-completion timer (`>= 30s`, allowed unclamped with zero violations) bound strictly to the target subagent's non-self conversation UUID (`TimerCondition="<subagentConvId>"`); repeat checks (Check #2+) enforce `180s -> 450s -> 600s` per subagent UUID (auto-clamping shorter `>= 30s` calls via hook `overwrite`, while `< 30s`, non-UUID aliases, caller self-UUIDs, and unconditioned subagent timers remain hard-denied).
- **Independent 5-strike circuit breakers:** Two separate 5-strike `force_ask` counters pause execution and prompt the user: (1) task polling and `RUNNING` task-log denials (`session.denials`, resetting on an allowed check) and (2) restricted `agy-context transcript` access denials (`session.transcriptDenials`). Direct `.system_generated/` and `<stateDir>/` access attempts remain hard-`deny` on every attempt without triggering a `force_ask` prompt.
- **Task log lifecycle gating:**
  - *While running:* reading `tasks/<taskId>.log` via file tools or shell commands is **always prohibited** (even once the `manage_task(Action='status')` backoff window has elapsed); inspect progress via `manage_task(Action='status')` or wait for Reactive Wakeup.
  - *When completed:* reading own non-symlink `tasks/<taskId>.log` is allowed via `read_file` with omitted bounds when `<= 800` lines and `<= 45 KiB` (no `ByteOffset`), bounded `read_file` slices spanning at most 800 lines on larger logs, or a single unchained `rtk read tasks/<taskId>.log` call (`cat`, and single unquoted forward-slash `head -n <N>` / `tail -n <N>` auto-rewrite via `rtk`, with explicit `--head-lines 800` / `--tail-lines 800` required on `> 45 KiB` logs; bare `tail`, quoted/spaced paths, Windows backslash `head`/`tail`, and env-prefixed calls require explicit `rtk read <path>`; for unknown-state logs, this fallback is available only to unrestricted sessions).

---

### Layer 2: Narrow High-ROI RTK Pre-Gate, File Bounds & Transcript Governance

1. **Narrow High-ROI RTK Pre-Gate:** `run_command` segments delegate to `rtk hook antigravity` only for noisy test, build, lint, container, and `git status`/`push`/`pull`/`fetch` runners (plus `npm`/`pnpm` `lint` & `run lint`, `pnpm install`/`outdated`/`tsc`/`list`, `bun test`/`build`/`install`/`add`, and scoped internal spillover/completed task-log `cat`/`head`/`tail` reads), configurable via `AGY_RTK_MODE=pregate|off` (default `pregate`; `2>&1` and `2>/dev/null` stderr redirects pass through). Precision inspection commands (`find`, `grep`, `rg`, `ls`, `wc`, `diff`, `ps`, `git diff`/`show`/`log`, workspace `cat`/`head`/`tail`), generic `npm`/`pnpm`/`bun` `run` scripts, pipes, stdout/file redirects, machine-readable flags (`--json`, `--porcelain`, `git status -sb`, `-o json`, etc.), any explicit `--reporter`/`--reporters` flag on `vitest`/`jest`, global-`PATH`-shadowed `npx`/`bunx`/`pnpm tsc` local binaries, and `vitest >= 5` projects on RTK `< 1.2.0` (`1.1.0`) run natively and losslessly without spawning `rtk`.
2. **Workspace file bounds & native discovery:** Native `grep_search`, `find_by_name`, and `list_dir`, where exposed, are allowed on workspace paths (while remaining blocked on `.system_generated/`, `getStateDir()`, and protected brain roots). For `read_file` / `view_file`: files `<= 800` lines and `<= 45 KiB`, safe workspace multimodal media (`.png`, `.jpg`, `.webp`, `.pdf`, audio/video), and Antigravity special files (`SKILL.md`, `AGENTS.md`, `CLAUDE.md`, customization rules/skills, Antigravity MCP files, permitted brain artifacts, own `.system_generated/swarm/plan.json`, `swarm_view/`, `.gemini/config/`) pass without slice bounds; larger files (`> 800` lines or `> 45 KiB`) deny omitted bounds and accept explicit `StartLine`/`EndLine` slices up to `800` lines (EOF-clamped via `1 MiB` newline scan, single-bound supported). `read_many_files` is denied. Ordinary files require line bounds when using `ByteOffset`. The Swarm UI Overview allowlist (`<ownBrainDir>/.system_generated/swarm/plan.json`) applies strictly to single-file `read_file`/`view_file`/`write_file`/`edit_file` on the active session's own non-symlink path (symlinks, sibling sessions, other `.system_generated/` files, `ByteOffset`-only reads, `read_many_files`, and discovery tools stay denied).
3. **Step output spillovers:** Own non-symlink `.system_generated/steps/<step>/output.txt` files are readable via `read_file` with omitted bounds when `<= 800` lines and `<= 45 KiB` (no `ByteOffset`), bounded `read_file` slices spanning at most 800 lines above that, or a single unchained `rtk read <path>` command (`cat`, and single unquoted forward-slash `head -n <N>` / `tail -n <N>` auto-rewrite via `rtk`; explicit `--head-lines 800` / `--tail-lines 800` required above `45 KiB`). Cross-conversation spillovers, task logs, and brain artifacts are isolated under Parent Transcript Access Control.
4. **Transcript, brain subdir & state protection:** Direct file or shell access (including via `multi_replace_file_content` or symlinks) to `.system_generated/logs/transcript*` and `getStateDir()` (`~/.local/state/agy-context-saver` on POSIX or `%LOCALAPPDATA%\agy-context-saver` on Windows) is blocked. Inside a conversation's brain directory (`<brainDir>/<convId>/`), user-owned `scratch/`, `browser_sandbox/`, and `swarm_view/` subtrees allow nested `logs/`, `tasks/`, and `steps/` paths (while `..` traversal, `$`, dotfiles, `.system_generated/`, and `transcript*.jsonl` remain denied everywhere), and direct shell artifact operations allow safe extensions (`.md`, `.txt`, `.json`, `.csv`, `.tsv`, `.yaml`, `.yml`, `.xml`, `.zip`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.svg`, `.html`, `.css`, `.webp`, `.bmp`, `.ico`, `.pdf`, `.mp3`, `.wav`, `.mp4`, `.webm`, `.mov`) while keeping `.jsonl`, `.log`, dotfiles, and bare brain directories denied. Authorized sessions inspect transcripts via `agy-context transcript` commands (single command or piped strictly to stdin-only read-only filters `rg`/`grep`/`head`/`tail`/`jq`/`wc`/`cut`/`sort`/`uniq`/`tr` with optional `2>/dev/null`; `&&`, `||`, `;`, write redirects, subshells, and file-operand pipes stay denied; `open` and `self-only` modes auto-inject `--id <convId>` on Segment 0 when omitted or `current`).

---

### Layer 3: Synchronous Execution & Benchmark Integrity

1. **10s synchronous window:** On non-daemon `run_command` calls where `WaitMsBeforeAsync` is omitted, the hook sets `WaitMsBeforeAsync` to `10,000ms` while preserving explicit caller timeouts. `AGY_MAX_WAIT_MS` overrides the default.
2. **Benchmark file protection:** Edits or writes targeting `benchmarks/`, `evaluation/`, `evaluators/`, `scoring/`, `ground_truth/`, or `prompt_templates/` require `force_ask` user confirmation by default to prevent evaluation contamination. For normal application repositories that contain source directories with those names, set `AGY_DISABLE_BENCHMARK_GUARD=1` in your shell or IDE environment to disable this prompt for top-level non-restricted sessions (restricted child sessions keep benchmark protection active).

---

## Parent Transcript Access Control

In multi-agent runs (`define_subagent`, `invoke_subagent`, `/swarm`, and Agy-Squad), a parent coordinator can isolate child workers from reading parent or sibling transcripts while allowing integrity auditors to inspect worker trajectories.

![Parent transcript access precedence and capability grants](assets/transcript-access-governance.svg)

### 1. CLI Control (`agy-context transcript access` / `policy`)

```bash
# Check active policy status (shorthand: status)
agy-context transcript access --status
agy-context transcript policy status

# Deny transcript access to all child subagents and /swarm workers (shorthand: off)
agy-context transcript access --off

# Restrict children to reading only their own conversation transcript (shorthand: self-only)
agy-context transcript access --self-only

# Allow designated reviewer workers via @roster* prefix globs while blocking other children
agy-context transcript access --mode allowlist --allow @reviewer-*,@verifier

# Deny specific workers or set a custom TTL in seconds
agy-context transcript access --mode open --deny @worker* --ttl 1800

# Restore open access for the parent cohort CLI policy (shorthands: on, reset)
# Clears policies[ownerId] overrides only; Tier 4 launch directives stay enforced
agy-context transcript access --on
```

### 2. First-Line Launch Directives

To scope an individual child at launch without changing the cohort-wide CLI policy, place a directive on the **first non-empty line** of a `define_subagent` `SystemPrompt`, `invoke_subagent` `Prompt`, or `/swarm` `brief`:

- `[agy-transcript-access: deny]`: blocks all `agy-context transcript` commands for that child.
- `[agy-transcript-access: self-only]`: restricts that child to its own `<callerConvId>` transcript (disabling `list`/`ls` and cross-session `--file` paths outside `<brainDir>/<callerConvId>`).
- `[agy-transcript-access: allow]`: allows transcript reads for that child even when the cohort default mode is `deny` or `self-only` (unless overridden by an explicit CLI `--deny`).

The lineage parser checks only the first non-empty line of the child's initial assignment (`Step 0` / `Step 1`), ignoring directives mentioned in later paragraphs or code blocks.

### 3. 5-Tier Precedence Order

| Tier | Rule | Behavior |
| :---: | :--- | :--- |
| **1** | **Policy Owner** | Parent session (`ownerId`) always has full read and policy mutation access |
| **2** | **Explicit CLI `--deny`** | Denies matching `<convId>` or `@roster*` prefix glob immediately |
| **3** | **Explicit CLI `--allow`** | Allows matching `<convId>` or `@roster*` prefix glob (such as `@reviewer-*`) |
| **4** | **First-Line Launch Directive** | Applies `[agy-transcript-access: deny \| self-only \| allow]` from child launch brief |
| **5** | **Cohort Default Mode** | Applies base policy mode (`open`, `allowlist`, `self-only`, or `deny`) |

### 4. Stale-Lock Protection & Runtime Hardening

- **1-hour TTL, immutable Tier 4 directives, bounded sweeps, and manual recovery:** Parent CLI policies live under `policies[ownerId]` in `<stateDir>/transcript-access.json` with a 3600-second default TTL; expired per-conversation `agy-session-*.json` files are automatically pruned past TTL (up to `512` entries per sweep), and launch-restriction scans in `verifyTranscriptCoreAccess()` cap state-directory traversal at `512` entries and `256` fresh records (failing closed if exceeded). Running `--on` / `--reset` clears only the caller's `policies[ownerId]` overrides (Tiers 2, 3, and 5) without erasing Tier 4 `[agy-transcript-access: deny | self-only]` launch directives stored on child session files. If `<stateDir>/transcript-access.json` is corrupt, `--on` / `--reset` cannot rewrite the store; stop active writers and repair or remove `transcript-access.json` manually. State updates acquire an exclusive regular `.lock` file (waiting up to `2500ms` on `EEXIST` contention) and leave any orphaned `.lock` file for manual operator removal after stopping active writers. Both `agy-context transcript access --status` and `agy-context status` preserve parent policy fields and append `launchRestrictions` disclosing recently active (`300s` window) launch-restricted child sessions alongside `policies[ownerId]` (or `Launch restrictions: UNAVAILABLE` when `status` cannot scan session files while the policy store remains readable).
- **Top-level session bypass:** A root user conversation (`Step 0` is `USER_INPUT` without a `<SYSTEM_MESSAGE>` `sender=<parentConvId>` header) is never restricted by another session's policy.
- **Single-use capability grants and `--file` containment:** When a restriction is active (or on any in-session `analyze` or `--user-export` run), `PreToolUse` writes a single-use atomic grant file under `<stateDir>/grants/` right before returning `allow` or `force_ask` (10-second TTL for standard reads and mutations; 5-minute TTL for `force_ask`-approved `user-export`): read grants (`grant-*.json`) bind `callerConvId`, canonical `subcommand`, `targetConvId` (`parent:<uuid>` or `multi:<id1,id2,...>` on `health` and `export`, `null` or `parent:<uuid>` on `list`, and canonical realpath-derived conversation ID on brain-contained `--file` reads), `mode`, and `requestDigest` (binding the jq expression on `analyze` and effective `--level`, `--include-thinking`, `--redact`, `--redact-paths`, `--start`, `--end`, and `--limit` on `user-export`), while policy mutation grants (`mut-*.json`) bind `callerConvId`. `lib/access-policy.mjs` and `lib/transcript-core.mjs` atomically claim (`renameSync`) and verify all bound fields (failing closed on missing or mismatched `requestDigest`), unlink the claimed grant upon resolution (including open-mode `user-export` runs) and on any subcommand-matched early error, and independently restrict `--file` to `<brainDir>/<callerConvId>` in `self-only` mode and `<brainDir>` under any active policy, launch restriction, or in-session `--user-export` run (using shared symlink-following `lib/path-guards.mjs`). Caller identity resolves `ANTIGRAVITY_CONVERSATION_ID` first (native `run_command`) with `GEMINI_CONVERSATION_ID` fallback and fail-closed conflict denial, and hooks block overriding or unsetting those variables in shell commands and restricted child scripts. These controls provide user-space application-layer governance within a single-OS-account cooperating-writer boundary rather than an OS-kernel sandbox.
- **Native conversation database protection:** Direct access to Antigravity's native conversation databases (`~/.gemini/antigravity*/conversations/`, `annotations/`, `chapter_titles/`, `conversation_summaries.db*`, and `*_summaries_proto.pb`, including workspace symlinks resolving to those targets) is governed under the same application-layer boundary. Direct writes, SQL mutations (`INSERT`, `UPDATE ... SET`, `DELETE`, `DROP`, `ALTER`, `CREATE`, `REPLACE`, `VACUUM`, `ATTACH`, `PRAGMA ...=`, `.backup`, `.dump`, `.shell`), bulk copies or dumps (`cp`, `tar`, `zip`, `dd`, `cat >`, `| tee`, `sqlite3 ... >`), non-read-only opens, `immutable=1`/`nolock=1` URIs, unverified/global callers, and restricted children (`deny` and `self-only`, including written scripts referencing those paths) are hard-denied. Verified unrestricted sessions (top-level sessions and explicitly allowed children) may run strictly read-only SQLite diagnostics using inline literal read-only options (`sqlite3 -readonly <db> "SELECT ..."` with `-readonly` before the database filename, `sqlite3.connect("file:...?mode=ro", uri=True)`, or `new DatabaseSync(path, { readOnly: true })`) when recovering evidence absent from JSONL logs (such as step gaps, HTTP 429 API errors, post-hook rewritten effective arguments, or pre-fork rows).
- **Configuration, user export, child lifecycle & file protection:** Top-level unrestricted user sessions (`isTopLevelUnrestrictedSession`) editing non-symlink `~/.gemini/{config,antigravity*}/{mcp_config.json,config.json}` via native file edits or non-destructive shell edits (including write redirections, `tee`, `cp`, `install`, GNU/BSD `sed -i`/`-I`/`--in-place`, and `perl -i`, including commands with leading file-descriptor redirections) prompt via `force_ask` (supporting `/plugin`, `/migrate-agent-settings`, and MCP setup). Verified top-level user sessions running `agy-context transcript export --user-export [dir]` (supporting `--level 1|2|3`, default `2`, independent `--include-thinking`, and opt-in `--redact` and `--redact-paths`) undergo strict pre-prompt validation of allowed flags, boolean/integer arguments, canonical `node` script paths, existing regular transcript sources (including sibling `transcript_full.jsonl` containment, contained multi-chunk `logs/chunks/` fallback when primary files are absent, and non-empty `--parent` child checks after verifying the caller is a top-level session), and non-symlink destination indexed `<convId>[-N].md` filenames so invalid or impossible exports return `deny` with zero minted grants instead of prompting via `force_ask`. Valid exports prompt via `force_ask` and are locked to `<profileHome>/.gemini/transcripts` (supporting bare `--user-export`, exact leading `~/`, and same-distro WSL UNC translation); the CLI creates `<profileHome>/.gemini/transcripts` with mode `0700` strictly after grant approval and source validation (rejecting world-writable directories) and publishes non-overwriting indexed snapshots (`<convId>.md`, `<convId>-2.md`, `<convId>-3.md`) via `linkSync`. `PreToolUse` hard-denies any other in-chat export directory, blocks `--out` from writing into `<profileHome>/.gemini/transcripts`, and hard-denies direct agent file, shell, `mkdir`/`cd`/`env -C`, `xargs`, `git clone`/`init` (including `--git-dir` and `--separate-git-dir`), destructive ancestor, and script mutations against `<profileHome>/.gemini/transcripts`. Restricted child sessions (`deny` and `self-only`) are also blocked from reading `<profileHome>/.gemini/transcripts` through native file tools, shell commands, or written scripts, while top-level sessions may read exported transcripts normally. Global `~/.gemini/config/hooks.json`, `*.bak` backups, `~/.gemini/config/plugins/agy-context-saver/`, `<stateDir>/transcript-access.json`, symlinks, destructive shell verbs (`rm`, `del`, `remove-item`, `unlink`, `mv`, `ln`, `truncate`, `shred`, `dd`, `chmod`, `chown`, `find`, `rmdir`), compound deny+ask commands, transcript `--out` targets, and **all** child sessions (subagents and `/swarm` workers, restricted or unrestricted, including `--user-export` attempts) remain hard-`deny`. Restricted children also cannot run `setup`, `install`, `uninstall`, or `restore-backups`.

---

## Safety Invariants

1. **Foreign configuration preservation:** Existing third-party hooks in `~/.gemini/config/hooks.json` and third-party MCP servers in `~/.gemini/config/mcp_config.json` remain untouched during setup, uninstall, and backup restoration.
2. **Namespaced, non-clobbering backups:** Modifying global `hooks.json` or cleaning stale `agy-context-saver*` entries from `mcp_config.json` writes namespaced backups (`hooks.json.agy-context-saver.bak` and `mcp_config.json.agy-context-saver.bak`) first; restores validate JSON before key-merging so other installed plugins' hooks and MCP servers are never overwritten.
3. **Fail-closed on governed tools:** If an unexpected runtime error occurs while evaluating any of the 14 governed tools (`run_command`, `read_file`, `view_file`, `read_many_files`, `grep_search`, `find_by_name`, `list_dir`, `write_file`, `write_to_file`, `edit_file`, `replace_file_content`, `multi_replace_file_content`, `manage_task`, `schedule`), the hook returns `decision: "deny"`. If a lazy-loaded guard module fails to import or parse (or the hook process exits non-zero / emits empty stdout inside the POSIX shell wrapper), the hook returns `decision: "force_ask"` with `check-syntax.mjs` recovery guidance (on Windows, non-zero hook process crashes propagate directly to Antigravity without a shell crash wrapper).
