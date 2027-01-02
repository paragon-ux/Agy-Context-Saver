# CLI & Hook Reference

`Agy-Context-Saver` ships two CLI and runtime surfaces through `bin/agy-context.mjs` (installed to `~/.gemini/antigravity/bin/agy-context`):

- **ACS-Transcript (`agy-context transcript`, Sections 1 to 7):** Local transcript discovery, health checks, search, line-bounded step extraction, bounded `jq` analysis, Markdown exports, and optional parent-to-child access policies. For benchmarks and workflow guidance against native Antigravity JSONL logs, see [ACS-Transcript vs. Native Antigravity](transcript-cli.md).
- **Core ACS (`agy-context` + `PreToolUse` hook + RTK `>= 1.1.0`, Workspace File Bounds below and Section 8):** The single global `PreToolUse` hook (`scripts/execution-guard-hook.mjs` routing dynamically to `scripts/hook/{file,shell,task}-guard.mjs`), Narrow High-ROI RTK Pre-Gate (`AGY_RTK_MODE=pregate|off`, default `pregate`), Visual Context Pack (`agy-context pack` and `read_many_files` auto-pack; `AGY_PX_MODE=auto|manual|off`), and lifecycle commands (`status`, `setup`, `uninstall`, `restore-backups`).

![Agy-Context-Saver and RTK execution topology](assets/architecture-overview.svg)

---

## Workspace File Bounds & Output Inspection

Native `grep_search`, `find_by_name`, and `list_dir` run directly on workspace paths (while staying blocked on `.system_generated/` and `getStateDir()`). `read_file` and output inspection guardrails:

| Target | Enforced Guardrail |
| :--- | :--- |
| **Workspace files (`<= 800L` & `<= 45 KiB`) & media** | Files `<= 800` lines and `<= 45 KiB`, safe multimodal media (`.png`, `.jpg`, `.webp`, `.pdf`, audio/video), and Antigravity special files (`SKILL.md`, `AGENTS.md`, `CLAUDE.md`, customization rules/skills, Antigravity MCP files, permitted brain artifacts, own non-symlink `.system_generated/swarm/plan.json`, `swarm_view/`, `.gemini/config/`) need no line bounds. |
| **Large workspace files (`> 800L` or `> 45 KiB`) & bulk reads** | Omitted bounds are denied; pass explicit `StartLine` and/or `EndLine` (`<= 800` lines, EOF-clamped via `1 MiB` newline scan, single-bound supported) to `read_file` / `view_file` (batch parallel `<= 800L` slices in one turn when full coverage is needed). For bulk multi-file comprehension (`>= 64 KiB` spontaneous / `read_many_files` auto-pack; `>= 24 KiB` explicit CLI floor), use `agy-context pack [paths...]` (control via `AGY_PX_MODE=auto|manual|off`), then load the emitted PNGs (`MediaResolution: "high"`) plus `factsheet.txt` via `read_file` without re-reading packed files in full; take narrow `<= 60`-line text `read_file` slices before calling `edit_file`, quoting exact syntax, or verifying un-factsheeted inline literals and comments. Ordinary files require line bounds when using `ByteOffset`. |
| **Spillovers & completed task logs** | Own non-symlink `.system_generated/steps/<step>/output.txt` spillovers and `COMPLETED` `tasks/<taskId>.log` files allow single-shot `read_file` with omitted bounds when `<= 800` lines and `<= 45 KiB` (no `ByteOffset`), bounded `read_file` slices spanning at most 800 lines on larger files, or single unchained `rtk read <path>` (`cat` and single unquoted forward-slash `head -n <N>` / `tail -n <N>` auto-rewrite via `rtk`; `--head-lines 800` / `--tail-lines 800` required above `45 KiB`; `RUNNING` task logs are always denied). Without RTK, use `read_file` or a single bounded `head -n 800` or `tail -n 800` command. |

---

## 1. `agy-context transcript health`

- **Aliases:** `stats`, `info`
- **Usage:** `agy-context transcript health [<id[,id...]>] [--id <uuid[,uuid...]>] [--parent <uuid|current>] [--file <path>] [--json]`

Streams every non-empty JSONL line of `transcript.jsonl` (up to `MAX_HEALTH_LINES`, 100,000 lines, tolerating an unterminated trailing partial line during live appends without inflating `corruptLines` or `totalBytes`) to report step counts, user turns, tool call counts, transcript byte size, `step_index` range (`firstStepIndex..lastStepIndex`, with `stepGapCount` and `duplicateStepCount` when present), additive token, model, and timing telemetry (`totalInputTokens`, `totalOutputTokens`, `totalCacheReadTokens`, `tokenStepCount`, `lastContextTokens`, `peakContextTokens`, `lastModel`, `elapsedSec`, and `idleSec`, omitted when absent; `idleSec` measures time since the last flushed step and climbs during long in-flight commands or thinking), compaction checkpoints (`checkpointCount`, `checkpointSteps`, and sparse single-session `compactions[]` events with `step`, `kind: "auto" | "manual"`, optional `at`, `beforeTokens`, and `afterTokens`), detected error steps (`errorCount` and `errorSteps`), masked exit-0 shell failures (`maskedErrorCount` and `maskedErrorSteps`, hydrating compact-truncated matches from `transcript_full.jsonl` when present), completed background-task pass/fail counts (`backgroundTaskCount` and `failedBackgroundTaskCount`), per-task and direct-subagent backoff-aware busy-polling events (`>= 30s` per task; Check #1 `>= 30s` unclamped and Check #2+ `180s -> 450s -> 600s` per strict non-self UUID direct subagent, while flagging `/swarm` one-shot polls and invalid/unconditioned loops), and local RTK status. Passing multiple `--id` values (comma-separated, repeatable, or positional) or `--parent <uuid|current>` emits a combined cohort health table (including `Errors`, `Ctx`, and `Idle` columns, rendering `-` when absent) or compact `sessions[]` + `totals` JSON in a single call. When every cohort target resolves to canonical `<brainDir>/<convId>/.system_generated/logs/transcript.jsonl` under one brain root, cohort JSON hoists top-level `brainDir` and omits per-session `filePath` (mixed roots, `transcript_full.jsonl` fallbacks, and intra-session symlinks retain per-session `filePath`), aggregates cohort token rollups in `totals`, preserves legacy child counters (including `totalBytes`) while omitting `compactions` and single-session-only token totals, and projects `lastContextTokens`, `idleSec`, and `lastModel` per child. For large cohorts, poll active workers with `--id <u1>,<u2> --json` or pipe `--parent --json` to `jq`.

| Flag / Argument | Value | Required | Description |
| :--- | :---: | :---: | :--- |
| `[<id[,id...]>]` / `--id` | `<uuid[,uuid...]>` | No* | One or more conversation UUIDs (positional, comma-separated, or repeatable `--id`). (*Inside Antigravity sessions, `PreToolUse` auto-injects `--id <callerConvId>` in both `open` and `self-only` modes when omitted or `current`; required only in direct external CLI shells when `>= 2` sessions ran in the last 5 minutes without `ANTIGRAVITY_CONVERSATION_ID` or `GEMINI_CONVERSATION_ID`. Multi-session `--id` is disabled in `self-only` mode.) |
| `--parent` | `<uuid \| current>` | No | Audit health across all child sessions belonging to `<uuid>` in one call (disabled in `self-only` mode). |
| `--file` | `<path>` | No | Explicit path to `transcript.jsonl` inside Antigravity's brain roots (`antigravity`, `antigravity-cli`, `antigravity-ide`; disabled under `self-only` mode outside caller's session). |
| `--json` | `(none)` | No | Output JSON instead of Markdown. |

```bash
agy-context transcript health
agy-context transcript stats 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc
agy-context transcript info --parent 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --json
agy-context transcript health --id <uuid1>,<uuid2> --json
```

| Status | Condition | Action |
| :--- | :--- | :--- |
| **`HEALTHY`** | Polling `= 0`, User turns `<= 40` (advisory reminder from `35-40` turns) | Proceed normally (summarize and start a fresh conversation when turns reach `35+`). Compacted sessions (`checkpointCount >= 1`) keep `status: "HEALTHY"` in JSON while printing a `- Compactions:` bullet and neutral compaction note (`auto`/`manual /compact` breakdown) in Markdown instead of `"✓ Context footprint is well-managed."`. |
| **`WARNING`** | User turns `> 40` or `1-3` polling violations | Stop polling violations immediately and/or summarize progress in a fresh conversation. |
| **`CRITICAL`** | Busy-polling events `> 3` | Stop polling `manage_task(Action='status')` and wait for Reactive Wakeup (`<SYSTEM_MESSAGE>`). |

---

## 2. `agy-context transcript read`

- **Usage:** `agy-context transcript read [<id>] [options]`

Streams conversation turns from `transcript.jsonl` (or `transcript_full.jsonl`) into Markdown (badging `CHECKPOINT` headers with `[auto-compact]` or `[manual /compact]` and emitting `compactionKind: "auto" | "manual"` in `--json`), or delegates to a 1-line-per-step session outline via `query --summary --include-tools` when `--outline` or `--summary` is passed (`outline` / `summary` aliases route directly to `query --summary --include-tools`). Markdown and JSON defaults stay within a `9,200`-byte inline ceiling so standard tool calls avoid `run_command` output spillover while stripping `Created At:` metadata noise, middle-eliding long file paths, and printing continuation `--offset`/`--limit` hints.

| Flag / Argument | Value | Default | Description |
| :--- | :---: | :---: | :--- |
| `[<id>]` / `--id` | `<uuid>` | Active / auto | Conversation UUID (positional or `--id`). |
| `--mode` | `compact \| full` | `compact` | Read `transcript.jsonl` (`compact`) or `transcript_full.jsonl` (`full`). |
| `--last-turns` | `<N>` | `3` | Number of recent turns (`0` returns trailing bounded window up to 200 steps; promptless `/swarm` workers with zero user messages anchor on substantive wakeup `SYSTEM_MESSAGE` steps; aliases: `--last`, `--tail`). |
| `--offset` / `--limit` | `<N>` | `(none)` | 0-indexed forward step ordinal offset (starts at `0` when `--limit` is passed alone) and maximum steps per page (`50` default, hard-capped at `200` for `read`; `500` default / `2000` with piped `--full` or `--out` in `--outline` mode). |
| `--outline` / `--summary` | `(none)` | `false` | Delegate to `query --summary --include-tools` to print a 1-line-per-step outline (ignores `--mode` and `--offset`; honors `--start`, `--end`, and `--last-turns`); with `--json`, emits compact `{ step_index, type, role, created_at, status, summary }` items. |
| `--start` / `--end` | `<N>` | `0` / `999999` | Step index bounds in `--outline` / `--summary` mode. |
| `--full-args` | `(none)` | `false` | Show untruncated tool argument previews in `--outline` mode. |
| `--include-thinking` | `(none)` | `false` | Include model thinking blocks. |
| `--full` | `(none)` | `false` | Opt into the deep `512 KB` rendering tier when piped or paired with `--out` (direct TTY stdout caps at `9,200` bytes), bypassing inline line/arg clamps (`1,000c` lines, `4,000c` thinking, `240c` large bodies). |
| `--max-chars` | `<N>` | `(tier default)` | Override the serialized UTF-8 output budget (capped at `9,200` bytes inline; up to `524,288` bytes with `--out` or piped `--full`). With `--out`, the budget applies to the artifact. |
| `--out` / `--output` | `<path>` | `(none)` | Write deep output (up to `512 KB`, including bounded `--json` artifacts with `jsonTruncated` metadata) to a safe `.md`/`.json`/`.txt` artifact outside protected directories and print a compact summary to stdout. |
| `--file` / `--json` | `<path>` / `(none)` | `(none)` | Explicit `.jsonl` file path or JSON output. |

```bash
agy-context transcript read 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --last-turns 2
agy-context transcript read 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --outline --limit 50
agy-context transcript read 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --mode full --full --out ./session.md
```

---

### Output budgets

`read`, `outline`, `query`, `tools`, `step`, and `export --sanitized` default to 9,200 UTF-8 bytes so inline stdout stays below Antigravity's `~10 KiB` middle-truncation threshold (`step` clamps on line boundaries with `next: --line-start <N>` cursors and packs multi-step batches greedily with `next: --step <rest> (step M is ~X.X KB)`; `analyze` auto-clamps oversized top-level arrays at `9,200` bytes with `clamped: true` and `next: ".[K:]"`, while failing closed on oversized scalars, non-array objects, single oversized items, and `> 64 KiB` raw outputs). Inline `--max-chars` and direct TTY `--full` stay capped at `9,200` bytes; the deep tier (`--out <path>` or piped `--full`, optionally with `--max-chars <N>`) allows up to 524,288 bytes (512 KB). An explicit `--max-chars` budget includes serialization and the trailing newline. With `--out`, stdout reports the write and the limit applies to the file. To stay under `~10 KiB` inline when expanding deep output: pipe read-only `agy-context transcript` commands through stdin-only filters (`| rg`, `| grep`, `| head`, `| tail`, `| jq`, `| wc`, `| cut`, `| sort`, `| uniq`, `| tr`, plus `2>/dev/null`); when a `10-45 KiB` command spills to `output.txt`, inspect `output.txt` directly with `read_file` (no bounds needed when `<= 800` lines and `<= 45 KiB`); and reserve `--out <path>` mainly for `> 45 KiB` extractions (`lineCount` and `bytesWritten` enable parallel `<= 800L` `read_file` slices).

`--out` accepts any safe workspace-relative `.md`, `.json`, or `.txt` path outside protected state, governance, and benchmark directories. If you write artifacts under a `scratch/` folder, add `scratch/` to `.gitignore` or `.git/info/exclude` so exports stay untracked. (In `self-only` child mode, `--out` is scoped to `<workspace>/scratch/` or `<brainDir>/<convId>/scratch/`.)

Bounded JSON stays parseable (using 2-space indentation whenever the serialized page or clamped subset fits inside the budget before falling back to compact single-line JSON). When serialization omits records or raw fields, `jsonTruncated` and the included/total counts describe the reduction (`jsonSessionsIncluded` / `jsonSessionsTotal` and `jsonRowsIncluded` / `jsonRowsTotal` for `export --json`). `nextCursor` describes the serialized page (`export` drops truncated rows/sessions rather than splitting inside individual cells, omitting `nextCursor` when multiple sessions trim rows on the same page). If an individual record is too large for a JSON page, use a larger budget or inspect the step in Markdown with a field or line slice. A budget that cannot fit the required metadata returns a nonzero exit code and a diagnostic. Existing output files are preserved on that error.

## 3. `agy-context transcript query`

- **Aliases:** `grep`, `search`, `find`, `tools`, `outline`, `summary`
- **Usage:** `agy-context transcript query [<pattern>] [<id>] [options]` | `agy-context transcript outline [<id>] [options]`

Searches conversation transcripts by regex or substring, hydrating truncated fields from `transcript_full.jsonl` automatically in `auto` mode. Default inline queries (including inline `--max-chars` and direct TTY `--full`) stay within a `9,200`-byte ceiling in Markdown and JSON (with `date=YYYY-MM-DD UTC` header compaction, collapsed duplicate tool tags `(xN)`, order-independent boilerplate stripping with `[spill: steps/<N>]` surfacing, and `nextCursor` hints); piped `--full` or `--out` (optionally with `--max-chars`) opts into the deep `512 KB` tier.

- `grep`, `search`, `find`: enable `--include-tools` by default so matches inside tool names and arguments are returned.
- `tools`: defaults to `--roles assistant --field tool_args --include-tools --start 0 --end 999999 --limit 500` (widened to `2000` with piped `--full` or `--out`) to list tool calls and arguments across a step range.
- `outline`, `summary`: map to `query --summary --include-tools --start 0 --end 999999 --limit 500` (`2000` with piped `--full` or `--out`, accepting `[<id>]` as the positional conversation ID; under an active restrictive `transcript access` policy, use `query <pattern> --summary` when passing a search pattern instead of `outline --query`).

| Flag / Argument | Value | Default | Description |
| :--- | :---: | :---: | :--- |
| `<pattern>` / `--query` | `<regex>` | `""` | Case-insensitive regex or substring pattern (first positional arg or `--query`). |
| `[<id>]` / `--id` | `<uuid>` | Active / auto | Conversation UUID (second positional arg or `--id`). |
| `--roles` | `<csv>` | `all` (`assistant` for `tools`) | Comma-separated filter: `user`, `assistant`, `subagent`, `tool`, `system`, `generic`, `checkpoint`, `error`, or `all`. (`error` matches `status: "ERROR"`, recognized non-zero command exits including spilled previews and failed `SYSTEM_MESSAGE` background tasks, step/tool execution errors, and masked exit-0 shell stderr failures when paired with an exit masker.) |
| `--mode` | `auto \| compact \| full` | `auto` | `auto` scans `transcript.jsonl` and hydrates `truncated_fields` from `transcript_full.jsonl` when matched. |
| `--start` / `--end` | `<N>` | `(none)` | Inclusive `step_index` bounds. |
| `--last-turns` | `<N>` | `(none)` | Restrict search to the last `N` turns (aliases: `--last`, `--tail`). |
| `--limit` | `<N>` | `25` (`100` with `--summary`, `500` with piped `--full`) | Maximum matching steps. An explicit range can raise the default. The `outline`, `summary`, and `tools` aliases default to 500, or 2,000 with piped `--full` or `--out`. |
| `--summary` / `--outline` | `(none)` | `false` | Print compact 1-line timeline bullets (80-char content / 130-char tool previews when no pattern is given) with `[auto-compact]` / `[manual /compact]` badges on `CHECKPOINT` steps, `[ERROR]`, `[MASKED-ERROR]`, `[prev tool: Step P#idx toolName (hint)]` pointers on `GENERIC` errors (omitting `#0` on single-call turns), `[task-<N> exit <C>]` tags on background-task `SYSTEM_MESSAGE` completions, `[spill: steps/<N>]`, and `[tools: ...]` tags (or compact `{ step_index, type, role, created_at, status, summary }` items with optional `compactionKind`, `maskedError`, `hookRewritten`, `totalLines`, `precedingToolStep`, `precedingToolCallIndex`, `precedingToolName`, and `precedingToolSummary` in `--json`, plus `compactionKind` on non-summary `query --json` `CHECKPOINT` records), disclosing collapsed duplicate `step_index` records in the header and JSON and reporting available `step_index` bounds when a range-bounded query matches zero steps. When a `<pattern>` is supplied, each bullet surfaces `(NL)` total rendered lines (when `> 1`), the first matching line with its `[L#]` `step --field content` line number, and up to four additional line numbers in `(+K more: L#...)` (hydrating truncated records in `auto` mode and centering long matching lines and `[tools: ...]` arguments); piped `--full` or `--full --out` enables the `512 KB` / `500`-step default budget (`--out` alone raises the byte ceiling to `512 KB` while keeping `100` default steps unless `--full`, `--limit`, or `--start`/`--end` is passed), keeping individual bullets compact unless `--full-args` is passed. |
| `--include-tools` | `(none)` | `false` (`true` on `grep`/`search`/`find`/`tools`) | Search and display tool call names and arguments. |
| `--full-args` | `(none)` | `false` | Print full tool call arguments (unclamping `LARGE_BODY_ARG_KEYS` when combined with `--full`). |
| `--field` | `<spec>` | `all` (`tool_args` on `tools`) | Project a single field: `content`, `thinking`, `tool_calls`, `tool_args`, `tool_args:<Key>`, or `all`. |
| `--include-thinking` | `(none)` | `false` | Search and include thinking blocks (thinking text is not matched unless this flag is set). |
| `--full` | `(none)` | `false` | Opt into deep `512 KB` ceiling and `500`-step default cap when piped or paired with `--out` (direct TTY stdout caps at `9,200` bytes; keeps `--summary` lines compact and `LARGE_BODY_ARG_KEYS` summarized unless `--full-args` is passed). |
| `--max-chars` | `<N>` | `(tier default)` | Override the serialized UTF-8 output budget (capped at `9,200` bytes inline; up to `524,288` bytes with `--out` or piped `--full`). With `--out`, the budget applies to the artifact. |
| `--out` / `--output` | `<path>` | `(none)` | Write deep results (up to `512 KB`, including bounded `--json` artifacts with `jsonTruncated` metadata) to a safe `.md`/`.json`/`.txt` artifact outside protected directories and print a compact summary to stdout. |
| `--json` / `--file` | `(none)` / `<path>` | `(none)` | Output JSON or read an explicit `.jsonl` file path. |

```bash
agy-context transcript grep "verification failed" 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --limit 5
agy-context transcript tools "run_command" --field tool_args:CommandLine --full-args
agy-context transcript outline 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --limit 50
agy-context transcript query --id 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --summary --limit 10
agy-context transcript outline 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --full --out ./outline.md
```

---

## 4. `agy-context transcript step`

**Usage:** `agy-context transcript step [<N|N#C|N,M|N-M|N..M>] [<id>] [--call <N>] [options]`

JSON slices use the same normalized values as unsliced projections. Batch pages and continuation cursors follow the serialized UTF-8 byte budget. When line-slicing `--field tool_args:<Key> --json`, present tool argument values must be strings, including when selected steps fall beyond the first page. Content projections preserve `truncated_fields` when the source marks the content as truncated.

Extracts untruncated fields from `transcript_full.jsonl` (falling back to normalized `transcript.jsonl` records when needed) for a single step, a specific tool call (`N#C` or `--call <N>`), a comma-separated list of steps, or a step range, with optional line slicing across every `--field` mode. Rendered Markdown and JSON outputs normalize `\r\n`/`\r` line endings and collapse excess blank lines, trim `<thinking>` trailing newlines before `>` quoting, strip leading duplicate `Created At:`/`Completed At:` headers on non-dialogue steps (including immediately after hook-rewrite or spillover truncation notices while preserving those notices, exit-code lines, and spillover URLs), pretty-print bounded (`<= 64 KB`) single-line JSON outputs in Markdown content renders (including `--field content` and `--full`), compact batched inline `--field tool_calls` Markdown arrays to one JSON call object per line so more steps pack into the `9,200`-byte ceiling (keeping single-step and `--full` `tool_calls` pretty-printed), decode compact `transcript.jsonl` `tool_calls[].args` encodings (gated strictly on compact-sourced steps), include `[Preceding tool turn: Step P ...]` (`precedingToolStep`, `precedingToolCount`, and matched call metadata in JSON) on `GENERIC` and `TOOL_RESULT` steps when using `--field all`, append the next skipped step's byte estimate (`(step M is ~X.X KB)`) to batch `next: --step <rest>` footers, set `upstreamTruncated: true` on recorded Antigravity spillover previews and `hookRewritten: true` on recorded pre-tool hook argument rewrites in JSON metadata (without injecting Markdown banners), and report the transcript's available `step_index` span (distinguishing out-of-range indices from interior step gaps) when requested steps are missing. JSON output (`--json`) is deduplicated: `--field all` emits `step` (`steps[].step` in batch mode), while projected fields emit only `data` (`steps[].data` in batch mode) without repeating raw steps or a duplicate top-level `data` array.

| Flag / Argument | Value | Default | Description |
| :--- | :---: | :---: | :--- |
| `<steps>` / `--step` | `<N\|N#C\|N,M\|N-M\|N..M>` | Required* | Step index, 0-based tool-call selector (`494#7`, matching `[prev tool: Step P#idx]`), comma list (`10,12,15`), hyphen range (`10-15`), or dot range (`10..15`). (*Or pass `--start <N> --end <M>`.) |
| `--call` | `<N>` | `(none)` | Extract a single 0-based tool call from a multi-call turn (equivalent to `N#C` on a single step; defaults `--field` to `tool_args`, and also works with `tool_calls`, `tool_args:<Key>`, or `all`). |
| `[<id>]` / `--id` | `<uuid>` | Active / auto | Conversation UUID (second positional arg or `--id`). |
| `--start` / `--end` | `<N>` | `(none)` | Inclusive step range bounds when `--step` is omitted. |
| `--field` | `<spec>` | `all` (`tool_args` with `N#C` / `--call`) | Target field: `content`, `thinking`, `tool_calls`, `tool_args`, `tool_args:<Key>`, or `all` (defaults to `all` for whole steps, or `tool_args` when `N#C` or `--call <N>` is used). |
| `--head` / `--tail` | `<N>` | `(none)` | Return only the first or last `N` lines across any rendered `--field` Markdown output, or slice textual `--json` projections (`content`, `thinking`, and string-valued `tool_args:<Key>`, adding `lineSlice` metadata while rejecting structured `--json` fields; aliases: `--head-lines`, `--tail-lines`). |
| `--line-start` / `--line-end` | `<N>` | `(none)` | 1-indexed inclusive line slice across any rendered `--field` Markdown output or textual `--json` projection (`content`, `thinking`, string-valued `tool_args:<Key>`; single-line payloads wrap into 120 Unicode code points per slice when line-slicing). |
| `--include-thinking` | `(none)` | `false` | Include model thinking blocks in `--field all` Markdown output (omitted by default; `--field thinking` always works directly). |
| `--full` | `(none)` | `false` | Opt into the deep `512 KB` ceiling when piped or paired with `--out` (direct TTY stdout caps at `9,200` bytes), bypassing `4,000c` thinking, `1,000c` line, and `240c` large-body argument clamps (`9,200`-byte inline ceiling with line-aware continuation applies on inline calls). |
| `--max-chars` | `<N>` | `(tier default)` | Override the serialized UTF-8 output budget (capped at `9,200` bytes inline; up to `524,288` bytes with `--out` or piped `--full`). With `--out`, the budget applies to the artifact. |
| `--out` / `--output` | `<path>` | `(none)` | Write deep single/batch step output (up to `512 KB`, including bounded `--json` artifacts with `jsonTruncated` metadata) to a safe `.md`/`.json`/`.txt` artifact outside protected directories and print a compact summary to stdout. |
| `--file` / `--json` | `<path>` / `(none)` | `(none)` | Explicit `.jsonl` file path or JSON output. |

```bash
agy-context transcript step 1139 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --field content
agy-context transcript step 494#7,503#2 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --field tool_calls
agy-context transcript step 494 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --call 7 --field tool_args:CommandLine
agy-context transcript step 110..115 --field tool_args:CommandLine --tail 40
agy-context transcript step 566 --field tool_args:CommandLine --line-start 1 --line-end 40
agy-context transcript step --step 42 --full --out ./step-42.md
```

---

## 4b. `agy-context transcript analyze`

- **Usage:** `agy-context transcript analyze <id|current> (--jq '<expr>' | --jq64 <base64url>)`

Runs a bounded `jq` filter locally over one authorized transcript record array when structured filtering, projection, counting, or cross-record joining is cheaper than fetching multiple steps. Requires an authorized in-session `PreToolUse` capability grant (no standalone ungranted invocation, no external pipes, redirects, or `--out`) and an optional trusted `jq` `1.7` or `1.8` installation (`--jq64` accepts an unpadded base64url-encoded UTF-8 expression for shell quoting). For security, `analyze` ignores user `PATH` shims (such as `~/.local/bin`, Scoop, Winget, or version managers) and resolves `jq` only from fixed system locations: `/usr/bin/jq`, `/usr/local/bin/jq` (resolving under `/usr/local/bin` or `/usr/local/Cellar/jq`), `/opt/homebrew/bin/jq` (resolving under `/opt/homebrew/bin` or `/opt/homebrew/Cellar/jq`), or `/opt/local/bin/jq` on POSIX (with no group- or world-writable `0o022` ancestor directories), and `%ProgramFiles%\jq\jq.exe` or `%ProgramFiles%\jq.exe` (also checking `%ProgramW6432%`) on Windows.

- **Limits & schema:** Source file and normalized record input are each capped at `16 MiB`; the complete output JSON envelope has a `9,200`-byte budget, and filter execution times out after `5` seconds. When a single top-level array exceeds `9,200` bytes (up to `64 KiB` raw `jq` stdout), `analyze` auto-clamps to the longest fitting prefix and exits `0` with `{ source, records, incompleteTrailingRecordOmitted, results, clamped: true, shownItems, totalItems, next: ".[K:]" }` so you can append `| .[K:]` to continue; scalars, non-array objects, multi-value streams, and single oversized items (`<= 64 KiB` raw stdout) fail closed with exact byte counts, while outputs over `64 KiB` fail closed reporting that they exceed `65,536` bytes. Top-level thinking blocks are omitted, and output is not sanitized. Expression validation blocks `\(...)` string interpolation (reporting an explicit interpolation error suggesting `+` and `tostring`), unterminated string literals, and unsafe operators (`env`, `import`, `debug`, `#` comments) in code positions while allowing quoted search literals such as `\\(` or `"# Evidence Report"`. Because `jq` recompiles regular expressions on every `test()`/`match()`/`scan()` call, pre-filter records (or filter to a specific `step_index`) before `split("\n")[] | select(test(...))`, or use `query` for full-transcript regex searches. Each normalized record includes `fileOrdinal` (zero-based physical row), `step_index` (may repeat or be `null`), `type` (`USER_INPUT`, `PLANNER_RESPONSE`, `GENERIC`, `SYSTEM_MESSAGE`, `CHECKPOINT`), `status`, and optional `source`, `created_at`, `model`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `exit_code`, `content`, `tool_calls`, `truncated_fields`, `upstreamTruncated`, `hookRewritten`, `detectedError`, `maskedError`, and `compactionKind` (guard optional fields with `// []`, `// ""`, or `?`; top-level thinking and unlisted keys are omitted). Unclamped success JSON returns `{ source, records, incompleteTrailingRecordOmitted, results }`. See `skills/context-governance/references/transcript-analyze-db.md` and `skills/context-governance/SKILL.md` for full guidance.
- **Error handling:** Recoverable errors (oversized non-array, single-item, or `> 64 KiB` outputs with exact byte counts up to `64 KiB` and per-item envelope budget hints, classified zero-leak `jq` compile/type/null-runtime errors with canonical `Record keys:` guidance and no echoed transcript keys, timed-out filter, missing or unsupported `jq`, or `16 MiB` normalized cap) suggest narrowing the filter, guarding optional fields, or using bounded authorized `query`/`step` calls. Authorization denials, missing grants, and integrity failures stop without suggesting fallback reads.

```bash
agy-context transcript analyze current --jq 'length'
agy-context transcript analyze 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --jq '[.[] | select(.status=="ERROR" or .detectedError==true) | {fileOrdinal,step_index}]'
```

---

## 5. `agy-context transcript list`

- **Alias:** `ls`
- **Usage:** `agy-context transcript list [<pattern>] [--query <regex>] [--id-prefix <hex>] [--opening] [--kind top-level|subagent|swarm|all] [--top-level] [--has-children] [--limit <N>] [--parent <uuid|current>] [--lineage] [--preview] [--json]`

Lists and searches conversation directories across Antigravity brain roots (`~/.gemini/antigravity/brain`, `~/.gemini/antigravity-cli/brain`, `~/.gemini/antigravity-ide/brain`) containing a `.system_generated/logs/transcript.jsonl` (or `transcript_full.jsonl`) file, sorted newest-first by modification time (`mtime`). Disabled when the caller is restricted by a `self-only` or `deny` parent access policy.

| Flag / Argument | Value | Default | Description |
| :--- | :---: | :---: | :--- |
| `<pattern>` / `--query` | `<regex>` | `(none)` | Case-insensitive regex or substring search across conversations (opening prompt checked regardless of `step_index`, hydrating truncated openings from `transcript_full.jsonl`). |
| `--id-prefix` | `<hex>` | `(none)` | Case-insensitive prefix match against conversation directory IDs (any non-empty prefix; works standalone or alongside other filters). |
| `--opening` | `(none)` | `false` | Requires `<pattern>` / `--query`; restricts search strictly to each session's opening prompt or task brief. |
| `--kind` | `top-level \| subagent \| swarm \| all` | `(all)` | Filter sessions by detected lineage kind (`--top-level` is shorthand for `--kind top-level`). |
| `--has-children` | `(none)` | `false` | Filter to parent sessions that spawned at least one child session (reports `childCount`). |
| `--parent` | `<uuid \| current>` | `(none)` | Filter strictly to child sessions belonging to a parent conversation (raises default `--limit` to `50`). |
| `--lineage` | `(none)` | `false` | Include `sessionKind`, `stepCount`, `firstStepIndex`, `parentConvId`, `@rosterName`, and redacted `prompt:` previews in Markdown. Passing a bare positional UUID with `--lineage` fails closed with guidance to pass `--parent <uuid> --lineage` (child sessions) or `--query <uuid> --lineage` (UUID text search). |
| `--preview` | `(none)` | `false` | Include redacted `openingPrompt` snippets in `--json` output (omitted from default JSON to keep cohort payloads compact). |
| `--limit` | `<N>` | `10` (`50` with `--parent`) | Maximum conversations to return. |
| `--json` | `(none)` | `false` | Emit structured JSON (includes `totalDiscovered`, `candidateCount`, `scannedCount`, `stoppedEarly` on extended filters, plus any non-zero scan caveats). |

Markdown output clamps strictly to `9,200` UTF-8 bytes and discloses any unreadable directories/files, unknown-kind skipped sessions, malformed JSONL files, or unhydrated compact tails instead of claiming an exhaustive scan.

```bash
agy-context transcript ls --limit 5
agy-context transcript list --id-prefix 68cbb7bc --top-level
agy-context transcript list "suggested fixes" --top-level --opening
agy-context transcript list --top-level --has-children --limit 10
agy-context transcript list --parent 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --lineage --json
```

---

## 6. `agy-context transcript export`

- **Alias:** `dump`
- **Usage:** `agy-context transcript export [<id>] [--id <conv[,conv...]>] [--parent <id>] (--sanitized [index options] | --visual [--pre-compaction] [--model <id>] [--max-pages <N>] [--out-dir <dir>] [--force] | --user-export [dir] [--level 1|2|3] [--include-thinking] [--redact] [--redact-paths]) [--start N] [--end N] [--limit N] [--file <path>] [--json]`

Supports three mutually exclusive export modes:

- **Sanitized index (`--sanitized`):** Generates a transcript-isolated sanitized Markdown (or `--json`) summary index of executed steps and compact tool calls, omitting raw `.system_generated/` JSONL lines, `thinking` blocks, and large file bodies while redacting embedded media/base64 payloads and token strings. Inline stdout exports (including inline `--max-chars` and direct TTY `--full`) obey the `9,200`-byte inline ceiling, while piped `--full` or `--out` raises the ceiling to the `524,288`-byte (`512 KB`) deep tier (`--max-chars` sets any custom ceiling up to `9,200` bytes inline or `524,288` bytes with `--out` or piped `--full`, sizing Markdown and JSON independently in UTF-8 bytes and failing nonzero without overwriting existing files if metadata cannot fit).
- **Visual timeline index (`--visual`):** Renders up to `500` sanitized steps (`>= 12 KiB` default floor; `--pre-compaction` slices up to the latest `CHECKPOINT` before applying `--limit`) into `<= 1568x728` PNG pages (`page-NNN.png`) plus `factsheet.txt` and `manifest.json` under own `<brainDir>/<convId>/scratch/px/` (or `~/.gemini/cache/agy-context-px/` in standalone terminals; custom `--out-dir` stays confined to own `scratch/` under `self-only`). Inside `PreToolUse`, `AGY_PX_MODE=manual` prompts for confirmation (`force_ask`) and `AGY_PX_MODE=off` denies without `--force` bypass. Mutually exclusive with `--sanitized`, `--user-export`, `--out`, `--full`, and `--max-chars`.
- **User-only readable export (`--user-export [dir]`):** Streams unclamped, human-readable Markdown into indexed owner-only `0600` files (`<convId>.md`, `<convId>-2.md`, `<convId>-3.md`, published atomically via `linkSync` so earlier snapshots are never overwritten; non-hard-link filesystems such as WSL `/mnt/c` DrvFS, FAT32/exFAT, and SMB fail cleanly without falling back to an overwriting rename) from `transcript_full.jsonl` (falling back to `transcript.jsonl` with a compact-source header warning, or contained multi-chunk `logs/chunks/` files when primary files are absent). Each export writes bolded header metadata with the full `Source Log` and resolved `Workspace` paths, preserves source blank lines and indentation without ragged trailing newlines, strips host timestamp headers before fencing tool outputs, places `**Error:**` outside code fences, and reports already-written files if a multi-session export fails mid-batch. Use `--level 1|2|3` (default `2`) to select detail: Level `1` (`Conversation`) keeps dialogue and strips `USER_INPUT` XML wrappers outside fenced code blocks; Level `2` (`Context`, default) adds `SYSTEM_MESSAGE` (with host preamble and outer XML tags stripped), `CHECKPOINT` (badged `[auto-compact]` or `[manual /compact]`), error steps, and compact `Tool Activity` (`name` plus scrubbed `toolSummary` or safe allowlisted metadata hints such as file basename, `focus`, `Role`, `TypeName`, or `Action`); Level `3` (`Full`) retains all step types (including unknown future step types and badged `CHECKPOINT` headers), raw XML wrappers, structured fenced JSON tool call blocks (`**Tool:**` + dynamic JSON fence), and fenced tool outputs. Pass `--include-thinking` to include model thinking blocks, `--redact` for best-effort secret redaction (otherwise ACS prints a stderr warning when potential credentials appear), and `--redact-paths` to replace workspace and home paths with `<workspace>` and `<home>` in both the header and body. Inside Antigravity chat, `PreToolUse` validates flags, ranges, targets, and destinations before prompting via `force_ask` for verified top-level user sessions, binds effective options in the single-use grant via `requestDigest`, locks exports to `<profileHome>/.gemini/transcripts` (auto-created with mode `0700` strictly after grant approval and source validation, rejecting world-writable directories), hard-denies all child, subagent, swarm, and unverified sessions, hard-denies direct agent mutations against `<profileHome>/.gemini/transcripts`, and blocks restricted children from reading it. Standalone terminal runs auto-initialize bare or explicit `~/.gemini/transcripts` when absent and require any other custom directory to already exist. Path rules for `--user-export`: exact leading `~/` expands via `getProfileHomeDir()`, while bare `~`, `~user/`, and unexpanded environment variables stay rejected; Windows local paths and same-distro WSL loopback UNC paths (`\\wsl.localhost\<distro>\...`, `\\wsl$\<distro>\...`) work while remote UNC paths, `~/.ssh`/`~/.gnupg`/`~/.aws`/`~/.kube`, filesystem roots, and protected Antigravity directories stay blocked.

| Flag / Argument | Value | Default | Description |
| :--- | :---: | :---: | :--- |
| `[<id>]` / `--id` | `<uuid[,uuid...]>` | Active / auto | One or more conversation UUIDs (positional, comma-separated, or repeatable `--id`). |
| `--parent` | `<uuid \| current>` | `(none)` | Export all child sessions belonging to `<uuid>`. |
| `--sanitized` | `(none)` | Required for index | Explicit sanitization opt-in for agent-safe summary exports. Mutually exclusive with `--user-export` and `--visual`. |
| `--visual` | `(none)` | `false` | Render a sanitized visual PNG timeline index (`page-NNN.png` + `factsheet.txt` + `manifest.json`, `<= 1568x728`, `>= 12 KiB` default floor) for multi-step session navigation. Supports `--pre-compaction` (slice up to the latest `CHECKPOINT` before applying `--limit`), `--model <id>` (auto-injected by `PreToolUse` in chat), `--max-pages <N>` (default `20`, max `32`), `--out-dir <dir>` (default own `<brainDir>/<convId>/scratch/px/` or `~/.gemini/cache/agy-context-px/`, restricted to own `scratch/` under `self-only`), and `--force` (bypass `12 KiB` floor, `35%` profitability gate, unsupported-model gate, or terminal `AGY_PX_MODE=off`). Mutually exclusive with `--sanitized` and `--user-export`. |
| `--user-export` | `[dir]` | `~/.gemini/transcripts` | User-only readable Markdown export writing non-overwriting indexed `<convId>[-N].md` files (in chat, locked to `<profileHome>/.gemini/transcripts`, auto-created `0700` on first approved export; standalone custom dirs must already exist). Mutually exclusive with `--sanitized`, `--out`/`--output`, `--full`, and `--max-chars`. |
| `--level` | `<1\|2\|3>` | `2` (`Context`) | Detail level for `--user-export` only (rejected on `--sanitized` and other subcommands): `1`=`Conversation`, `2`=`Context` (default), `3`=`Full`. Exact string `"1"`, `"2"`, or `"3"` only. |
| `--include-thinking` | `(none)` | `false` | Include model `thinking` blocks in `--user-export` Markdown files across all detail levels (rejected on `--sanitized`). |
| `--redact` | `(none)` | `false` | Best-effort redaction of detected tokens, keys, PEM private keys, JWTs, and credential assignments in `--user-export` output (rejected on `--sanitized`). When omitted, ACS prints a stderr warning if potential secrets appear. |
| `--redact-paths` | `(none)` | `false` | Replace detected workspace and home directory paths with `<workspace>` and `<home>` across the `--user-export` header and body (rejected on `--sanitized`). |
| `--start` / `--end` | `<N>` | `(none)` | Inclusive `step_index` range filter. |
| `--limit` | `<N>` | `150` (`500` `--visual`) / unlimited | Maximum retained steps per exported session (`150` default / `500` max with `--sanitized`; `500` default with `--visual`; unlimited with `--user-export`, counted after level filtering). |
| `--full` | `(none)` | `false` | Opt into the deep `524,288`-byte (`512 KB`) rendering tier when piped or paired with `--out` (direct TTY stdout caps at `9,200` bytes; sanitized mode only). |
| `--max-chars` | `<N>` | `(tier default)` | Override the serialized UTF-8 byte ceiling (capped at `9,200` bytes inline; up to `524,288` bytes with `--out` or piped `--full`) in sanitized mode only. With `--out`, applies to the written artifact. |
| `--out` / `--output` | `<path>` | `(stdout)` | Safely write a sanitized index to a literal `.md`, `.json`, or `.txt` path (no `~/` expansion; for example `./transcript-index.md`, up to `524,288` bytes), rejecting `..`, symlinks, UNC paths, and protected state/config paths. Add `scratch/` to `.gitignore` or `.git/info/exclude` if you store exports there. |
| `--file` / `--json` | `<path>` / `(none)` | `(none)` | Explicit single-session `.jsonl` path, or structured JSON output (bounded index payload for `--sanitized`; compact write receipt with `outputDir` and `files[]` for `--user-export`). |

```bash
# Agent-safe sanitized summary index
agy-context transcript export --parent 68cbb7bc-ce63-4be7-accb-b0e3d37f8ecc --sanitized --out ./transcript-index.md

# Visual sanitized PNG timeline index (all matching steps or pre-compaction slice)
agy-context transcript export current --visual
agy-context transcript export current --visual --pre-compaction

# User-only readable Markdown export (auto-initializes ~/.gemini/transcripts on first use; indexed snapshots never overwrite)
agy-context transcript export current --user-export
agy-context transcript export current --user-export --level 3 --include-thinking
agy-context transcript export current --user-export --redact --redact-paths
```

---

## 7. `agy-context transcript access`

- **Alias:** `policy`
- **Usage:** `agy-context transcript access [status|off|on|reset|self-only] [options]`

Manages parent transcript access policies for child subagents (`define_subagent`, `invoke_subagent`) and `/swarm` workers.

| Flag / Shorthand | Value | Default | Description |
| :--- | :---: | :---: | :--- |
| `--status` / `status` | `(none)` | Default if no flags | Show active policy mode, owner session ID, allow/deny lists, remaining TTL, and recent `launchRestrictions`. |
| `--off` / `--deny-children` / `off` | `(none)` | `false` | Set cohort default mode to `deny` for all child sessions. |
| `--on` / `--reset` / `on` / `reset` | `(none)` | `false` | Clear the caller's parent CLI policy (`policies[ownerId]`) and restore `open` cohort default; child Tier 4 launch directives stay enforced and visible under `launchRestrictions`. `--reset` cannot clear a corrupt `transcript-access.json` file; stop active writers and repair or delete the file manually. |
| `--self-only` / `self-only` | `(none)` | `false` | Restrict children to their own transcript. `list`/`ls` is blocked and `--file` must resolve within the caller's own session. |
| `--mode` | `open \| allowlist \| self-only \| deny` | `open` | Set explicit cohort default mode. |
| `--allow` | `<id,@roster*...>` | `(none)` | Comma-separated allowed conversation IDs or `@roster*` prefix globs (switches `open` to `allowlist`). |
| `--deny` | `<id,@roster*...>` | `(none)` | Comma-separated denied conversation IDs or `@roster*` prefix globs. |
| `--ttl` | `<sec>` | `3600` (1h) | Policy expiration time in seconds (must be a positive integer). |
| `--json` | `(none)` | `false` | Output JSON. |

See [Lifecycle Governance](governance.md#parent-transcript-access-control) for first-line launch directives (`[agy-transcript-access: deny|self-only|allow]`) and the 5-tier precedence rules.

---

## 8. `agy-context pack`, `status`, `setup`, `uninstall` & `restore-backups`

Packs multi-file workspace code (or `git diff` via `--git` / `--diff <ref>`) into line-numbered `1568x728` Spleen `7x11`-spaced PNG pages (`222` cols on Gemini with token- and line-boundary-aware wrapping; `page-NNN.png`) plus a deterministic verbatim factsheet (`[REGEXES]`, `[CONSTANTS]`, `[LOOP_BOUNDS]`, `[SYMBOLS]`, `[UNICODE_VERBATIM]`, `[TOKENS]`) using Node's built-in `zlib`, and manages the plugin installation lifecycle. Directory walks enforce `.gitignore` in Git workspaces (failing closed if Git listing fails), skip secret files (`.env*`, `*.tfvars*`, `*.pem`, `*.key`, SSH private keys, `*credentials*`, `*secrets*`, `*.tfstate*`, `secrets/`/`credentials/`/`private-keys/`), lockfiles, minified bundles, binaries, and symlink/junction escapes, and switch automatically to 3-column indentation-preserving layouts for `.py`, `.pyi`, `.yaml`, `.yml`, `Makefile`, `GNUmakefile`, `.mk`, `Dockerfile`, `Justfile`, `.hs`, and `.nim` (and 2 columns with line breaks preserved for `git diff`). Agents use emitted PNGs plus `factsheet.txt` for comprehension and take narrow `<= 60`-line text `read_file` slices before editing, quoting exact syntax, or verifying un-factsheeted inline literals and comments.

```bash
agy-context pack [paths...] [--include <glob>] [--exclude <glob>] [--git|--diff <ref>] [--model <name>] [--max-pages <N>] [--out-dir <dir>] [--no-line-numbers] [--set-mode <auto|manual|off>] [--force] [--json]
agy-context status [--json]
agy-context setup [--check] [--allow-degraded]
agy-context uninstall [--restore-backups]
agy-context restore-backups
```

| Flag / Argument | Value | Default | Description |
| :--- | :---: | :---: | :--- |
| `[paths...]` | `<file\|dir...>` | `.` | Optional files or directories to pack (defaults to `.`; also scopes `--git` and `--diff <ref>` when provided alongside them). |
| `--include` / `--exclude` | `<glob>` | `(none)` | Repeatable path globs (`*`, `**`, `?`; backslashes normalized) filtering candidate files. |
| `--git` | `(none)` | `false` | Pack uncommitted `git diff HEAD` (or staged changes on unborn `HEAD`) plus non-ignored untracked text files, skipping secrets, lockfiles, minified files, and binaries before diffing. Mutually exclusive with `--diff`. |
| `--diff` | `<ref>` | `(none)` | Pack `git diff <ref>` (single ref or range such as `HEAD~3` or `main...HEAD`), skipping secrets, lockfiles, minified files, and binaries before diffing. Mutually exclusive with `--git`. |
| `--model` | `<id>` | Active session (fail-closed) / `gemini-4` standalone | Vision profile selector (`PreToolUse` auto-injects the active session model, falling back to trailing `transcript.jsonl`; active sessions fail closed if unresolved while standalone terminals default to `gemini-4`). Restricts default packing to verified Gemini 4 models (Argon, Neon, Carbon, Hydrogen, Pro, Flash, Helium, Orchestrator Neon/Carbon, excluding `lite` variants) and declines non-Gemini-4 models unless `--force` is passed. |
| `--max-pages` | `<N>` | `20` (max `32`) | Maximum PNG pages to render per pack. |
| `--out-dir` | `<dir>` | Own `scratch/px/` or `~/.gemini/cache/agy-context-px/` | Output base directory (rejects `..`, non-trusted symlinks/junctions, and protected state/config/credential/foreign-brain directories; `self-only` children stay confined to own `scratch/`). Managed directories auto-prune past `20` packs or `24` hours. |
| `--no-line-numbers` | `(none)` | `false` | Omit `<N>|` line-number prefixes in rendered source pages. |
| `--set-mode` | `auto \| manual \| off` | `(none)` | Terminal-only persistent default mode saved to `<stateDir>/px-config.json` for Antigravity Desktop, IDE, and CLI (overridden when `AGY_PX_MODE` is set; blocked inside autonomous sessions and `PreToolUse`). |
| `--force` | `(none)` | `false` | Bypass the `24 KiB` CLI byte floor, the `35%` estimated profitability gate, the unsupported-model gate, or terminal `AGY_PX_MODE=off` (cannot override `AGY_PX_MODE=off` inside `PreToolUse`). |
| `--json` | `(none)` | `false` | Emit structured JSON (`applied`, `outDir`, `pagePaths`, `factsheetPath`, `manifestPath`, `manifest`, `factsheet` clamped at `6,144` bytes pointing to `factsheet.txt`, `factsheetBytes`, `factsheetTruncated`, plus `notices` when truncated). |

**Exit-`0` graceful skip contract:** When `agy-context pack` declines a request cleanly without error (`disabled_by_env` under `AGY_PX_MODE=off`, `unsupported_model`, `unresolved_model`, `below_min_bytes` under `24 KiB`, `not_profitable` under `35%` estimated savings, or `truncated_pages`), it exits with status `0` and emits `[Visual Pack Skipped: <reason>] ...` (or `{ "applied": false, "reason": "...", "detail": "..." }` with `--json`) so callers fall back to plain-text `read_file`. Invalid flags, conflicting `--git`/`--diff` or `--set-mode`, protected paths, workspace-escaping symlinks, or zero eligible files exit non-zero.

Sample `agy-context status` output:

```text
Checking Agy-Context-Saver installation status...
- Native Plugin Link: ACTIVE (~/.gemini/config/plugins/agy-context-saver)
- Execution Governor Hook (agy-context-saver): ACTIVE (global hooks.json)
- CLI Shim (agy-context): INSTALLED (~/.gemini/antigravity/bin)
- RTK Command Optimizer (>= 1.1.0): INSTALLED (rtk 1.1.0)
- Visual Context Pack: AUTO (default; atlas OK (SHA-256 verified))
- MCP Cleanup: CLEAN (0 duplicate MCP configs/schemas)
- Plugin Enabled (config.json): ENABLED
- Transcript Access Policy: OPEN (default)   # or OPEN (parent CLI policy) | Recent launch-restricted children: ... when Tier 4 child locks are active
Overall Status: HEALTHY & ACTIVE
```

When the policy store is readable but scanning launch-restricted child session files fails, `Transcript Access Policy` preserves the readable policy status (for example `DENY (owner: <convId>)` or `OPEN (parent CLI policy)`) and appends `| Launch restrictions: UNAVAILABLE (<reason>)`. When `<stateDir>/transcript-access.json` itself is corrupt or unreadable, it reports `UNAVAILABLE (policy state: <reason>)`.
