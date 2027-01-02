# ACS-Transcript vs. Native Antigravity

!!! info "Primary benchmark appendix for the consolidated ACS paper"
    This page is the primary empirical record for ACS-Transcript in **[Breaking Prefix Compounding and Visual Squinting in Coding Agents](paper.md)** ([LaTeX PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf)). For the companion Visual Context Pack density ablation, see [Visual Context Pack: Cross-Model Density Ablation Benchmark](visual-pack-benchmark.md).

ACS-Transcript (`agy-context transcript`) is the local search, audit, and export CLI inside Agy-Context-Saver. It reads Google Antigravity's JSON Lines session logs directly behind an isolated code boundary (`lib/transcript-core.mjs`), kept separate from Core ACS's hook and RTK modules so it can eventually stand alone.

In a matched 214-step live audit on `v2.3.0` (Iteration 9), ACS-Transcript ran the audit tool phase 7.06x faster than inspecting native logs directly (47 s vs. 332 s before final report write, N=1 final; building on the Iteration 8 three-run median of 78 s), used 85% fewer turns (7 vs. 47), delivered 65% less context (131.3 KB vs. 372.9 KB), and triggered zero terminal spillovers (vs. 25). Cutting the payload by nearly two-thirds leaves more active context free for ongoing work while keeping exact earlier commands, masked shell failures, and file slices recoverable after `/compact`.

Google Antigravity stores conversation history as raw JSON Lines files (`.system_generated/logs/transcript.jsonl` and `transcript_full.jsonl`) in separate folders for Antigravity Desktop, the `agy` CLI, and Antigravity IDE, without a dedicated transcript tool. Inspecting those logs by hand means hunting for session IDs on disk, grepping `invoke_subagent` calls to trace child runs, and matching truncated outputs between compact and full logs manually.

ACS-Transcript handles cross-session discovery, bounded Markdown and JSON summaries, single-pass full-step retrieval, session and team health checks, and readable Markdown exports with zero MCP schema overhead. When Core ACS's `PreToolUse` hook is also active inside Antigravity, it fills in `--id` automatically and enforces optional parent-to-child `access` policies.

![Native Antigravity logs compared to the agy-context Transcript CLI](assets/transcript-cli-vs-native.svg)

---

## Side-by-Side Comparison

| Capability | Native Antigravity Logs | `agy-context transcript` CLI |
| :--- | :--- | :--- |
| **Session discovery and lineage** | Requires knowing the target session ID and checking Antigravity's session folders (`~/.gemini/antigravity/brain`, `antigravity-cli/brain`, `antigravity-ide/brain`); tracing child agents requires grepping `invoke_subagent` in `transcript.jsonl`. | `list --lineage` scans all three session folders sorted newest-first, labels `top-level` vs. `swarm` runs, resolves `parentConvId` and `@rosterName`, and filters full child teams with `--parent <uuid>`. |
| **Output size and spillover control** | Raw `transcript.jsonl` files routinely grow to several megabytes; direct reads risk hitting `read_file` caps or overflowing `run_command` past its ~10 KB stdout spillover threshold. | `read`, `outline`, `query`, `tools`, `step`, and `export --sanitized` cap inline stdout (including inline `--max-chars` and TTY `--full`) at `9,200` UTF-8 bytes in Markdown and JSON, strip repeated metadata, emit line-aware (`--line-start`) and batch (`--step` with skipped-step size, `--end`, `--offset`) continuation cursors, and raise the ceiling to `512 KB` via read-only piped `--full` (`< 10 KiB` inline) or `--out <path>` (plus single-shot `read_file` on `10-45 KiB` `output.txt` spills). |
| **Retrieving cut-off steps** | Agents inspect `transcript.jsonl`, spot `truncated_fields`, and manually open the matching entry in `transcript_full.jsonl` (where `step_index` can differ from line numbers after `/compact` or session forks). | `query` (`auto` mode) fetches matched cut-off steps from `transcript_full.jsonl` in one streaming pass and prints `(NL)` line totals with match-centered `[L#] (+K more: L#...)` locations in `--summary`; `step <N,M\|N..M>` extracts batches or ranges directly with `--field` selection, compact 1-line-per-call batched `tool_calls`, line-aware `9.2 KB` continuation, and JSON `upstreamTruncated: true` metadata on recorded spillover previews. |
| **Post-compaction recall and error forensics** | Compaction summaries discard exact file slices, command lines, and exit-0 shell failures masked behind `2>&1 \|\| true`; recovering them requires scanning raw JSONL logs manually. | Reads `transcript_full.jsonl` by `step_index` or ordinal even after `/compact`, surfaces `[MASKED-ERROR]` and `[prev tool: Step P#idx toolName (hint)]` in `query --roles error`, and reports masked errors and background-task pass/fail counts directly in `health`. |
| **Structured counts and joins** | Requires ad-hoc shell scripts over raw JSONL files, risking large stdout dumps or unguarded null fields. | `analyze --jq` runs bounded local `jq` filters over authorized normalized records (with `detectedError`, `maskedError`, and `upstreamTruncated` flags), enforcing a `5`-second timeout and `9,200`-byte validated JSON budget (auto-clamping oversized array results with `clamped: true` and `next: ".[K:]"`, while failing closed on oversized scalars or single huge items). |
| **Session and cohort health** | No built-in check for turn volume, token occupancy, model identity, elapsed/idle timing, auto vs. manual compaction history, log size, corrupt JSONL lines, RTK setup, or background-task polling loops. | `health` reports turns, tool calls, active and cumulative tokens, last executed model, elapsed and idle timing, byte size, corrupt lines (tolerating partial live EOF appends), `step_index` range and gaps, structured `auto`/`manual` compactions, errors, masked exit-0 failures, background-task pass/fail counts, RTK version, and polling warnings for one session, a comma-separated `--id` list, or an entire `--parent` worker team in one call (hoisting top-level `brainDir` on uniform canonical cohorts). |
| **Sanitized sharing and optional access control** | Any session or child worker can read raw session logs directly from disk; no built-in redaction for sharing traces. | `export --sanitized` omits `thinking` blocks, raw JSONL lines, and secrets; when paired with Core ACS's `PreToolUse` hook, direct `.system_generated/` reads stay blocked and parents can enforce 5-tier child policies (`access` CLI + first-line launch directives) backed by single-use capability grants. |
| **Readable conversation archiving** | Raw multi-megabyte JSONL files cannot be shared or read directly without writing a parser or installing a third-party exporter. | `export --user-export` writes readable 3-tier Markdown snapshots (`0600`) into `~/.gemini/transcripts` (`0700`) after user approval, balancing fences, stripping host transport wrappers, and never loading exported text into model context. |
| **Zero-overhead invocation and Core ACS bridge** | Manual file paths and shell commands; no automatic conversation binding. | Runs from any terminal with zero MCP schema overhead on idle turns; when Core ACS is active inside Antigravity, `PreToolUse` auto-injects `--id <callerConvId>` when omitted or `current` and permits safe stdin-only filter pipes. |

---

## Core Differences in Practice

### 1. Cross-session discovery and multi-agent lineage (`list`)

Antigravity stores transcripts across separate brain roots depending on whether a session ran in Antigravity Desktop (`~/.gemini/antigravity/brain`), the Antigravity CLI (`~/.gemini/antigravity-cli/brain`), or Antigravity IDE (`~/.gemini/antigravity-ide/brain`). Locating a prior conversation or tracing a 12-worker `/swarm` cohort by hand means checking each directory and grepping for spawned conversation IDs.

`agy-context transcript list` (alias `ls`) scans all available brain roots newest-first, supports cross-session search and filtering, and adds lineage metadata with `--lineage`:

- `<pattern>` or `--query <regex>`: searches across conversations using ACS's linear-time matcher, checking each session's opening prompt regardless of `step_index` (pass `--opening` to restrict matching strictly to opening requests or task briefs).
- `--kind <top-level|subagent|swarm|all>` and `--top-level`: filters by session kind without dumping and post-filtering hundreds of records.
- `--has-children` and `childCount`: identifies parent sessions that spawned child workers and reports how many children each session owns.
- `sessionKind`, `stepCount`, `firstStepIndex`, `parentConvId`, `@rosterName`, and redacted opening previews (`prompt:` in Markdown, or `openingPrompt` in JSON with `--preview`): exposes session structure and opening prompt previews in one call, while disclosing any unreadable, unknown-kind, malformed, or truncated compact-tail scan caveats.
- `--parent <uuid>`: restricts results strictly to the children of a given parent session (up to 50 entries by default instead of 10).

```bash
# Find the recent top-level session whose opening prompt matches a phrase
agy-context transcript list "suggested fixes" --top-level --opening

# Find recent top-level sessions that spawned child workers
agy-context transcript list --top-level --has-children --limit 10

# List every worker belonging to one coordinator session as JSON
agy-context transcript ls --parent <parent-uuid> --lineage --json
```

When a parent restricts children to `self-only` or `deny`, `list` is disabled so leaf workers cannot enumerate sibling sessions.

### 2. Output budgets, formatting, and escape hatches (`read`, `outline`, pipes, `--out`)

Raw `transcript.jsonl` records wrap every turn and tool response in verbose JSON objects filled with repeated timestamps, escaped newlines, and large tool payloads. Reading them directly pushes thousands of noisy tokens into the model context or spills stdout into `.system_generated/steps/<step>/output.txt`.

`agy-context transcript` keeps routine inspection inside predictable UTF-8 byte ceilings:

- **Inline tier (9,200 bytes):** `read`, `outline` / `summary`, `query`, `tools`, `step`, and `export --sanitized` stay below Antigravity's ~10 KB (9,892 B) spillover cutoff by default. Responses render as Markdown or valid `--json` (with `jsonTruncated` metadata), compacting repeated timestamps, collapsing duplicate tool calls `(xN)`, shortening long paths, tagging background tasks `[task-<N> exit <C>]` and spills `[spill: steps/<N>]`, centering pattern matches on exact `[L#]` line numbers, and emitting `--line-start`, `--step`, or `--offset` continuation cursors.
- **Deep tier (512 KB via `--out` or piped `--full`):** Inline `--max-chars <N>` and direct TTY `--full` stay capped at 9,200 bytes so routine commands do not overflow stdout. Pair `--full` with a read-only stdin filter (`| rg`, `| head`, `| tail`, `| jq`) or pass `--out <path>` (optionally with `--max-chars <N>`) to raise the ceiling up to 524,288 bytes (512 KB). Any 10 to 45 KiB `output.txt` spill can be read in one `read_file` call without line bounds; larger dumps go to `--out <path>`, which writes a safe `.md`, `.json`, or `.txt` file and prints exact `lineCount` and `bytesWritten` totals for parallel slices.
- **Read-only filter pipes:** `PreToolUse` blocks shell chaining (`&&`, `||`, `;`), write redirects, and subshells on `agy-context transcript`, while allowing stdin-only filter pipes (`| rg`, `| grep`, `| head`, `| tail`, `| jq`, `| wc`, `| cut`, `| sort`, `| uniq`, `| tr`, plus `2>/dev/null`) so deep queries can be narrowed before they reach stdout.

```bash
# Read the most recent turns within the 9.2 KB inline budget
agy-context transcript read <conv-id> --last-turns 4

# Filter a deep session outline without spilling stdout
agy-context transcript outline <conv-id> --full | rg "ERROR|DENIED"

# Write an unfiltered deep outline to disk and report exact lineCount
agy-context transcript outline <conv-id> --full --out ./scratch/outline.md
```

### 3. Searching and retrieving cut-off steps (`query`, `step`)

In native Antigravity logs, `transcript.jsonl` cuts off oversized payloads and marks them in `truncated_fields`, while `transcript_full.jsonl` holds the complete records. Pulling an untruncated tool output natively takes two manual passes and breaks down when line numbers drift from `step_index`.

`query` (aliases: `grep`, `search`, `find`, `tools`, `outline`, `summary`) and `step` handle both files automatically:

- **Single-pass full retrieval (`query --mode auto`):** `query` streams `transcript.jsonl` through a fixed-size ring buffer, notes any matched truncated steps, and makes one pass over `transcript_full.jsonl` to pull full records. When you pass a `<pattern>` with `--summary`, each match shows the step's rendered line count `(NL)` on multi-line content, the first matching line with its exact `[L#]` `step --field content` line number, and up to four extra line numbers in `(+K more: L#...)`. Plain timeline summaries pack tightly (80 content chars and 130 tool chars) so 60+ steps fit in one 9.2 KB page.
- **Role and range filtering:** Filter matches with `--roles` (`user`, `assistant`, `subagent`, `tool`, `system`, `generic`, `checkpoint`, `error`, `all`), `--start` / `--end` step bounds, `--last-turns <N>`, and `--include-tools` or `--include-thinking` (thinking blocks are excluded from both output and matching by default). `--roles error` catches `status: "ERROR"`, nonzero command exits (including spilled previews and failed background-task completions), tool execution errors, and exit-0 shell failures masked behind `|| true`, `|| :`, `; true`, or `2>&1` pipes. Masked entries carry `[MASKED-ERROR]` in Markdown (`maskedError: true` in JSON while keeping `status` accurate), and `GENERIC` error summaries include `[prev tool: Step P#idx toolName (hint)]` (omitting `#0` on single-call turns) so you see the triggering call immediately. Empty range queries report the transcript's available `step_index` span, and collapsed duplicate `step_index` records appear in the query header.
- **Batch step extraction (`step`):** Pass one index (`42`), a comma list (`10,12,15`), a range (`110..115` or `110-115`), or `--start <N> --end <M> <conv-id>` to read untruncated data from `transcript_full.jsonl` within the 9,200-byte inline ceiling (no `--full` flag needed). Select one field with `--field` (`content`, `thinking`, `tool_calls`, `tool_args`, `tool_args:<Key>`, or `all`, which omits thinking by default and adds `[Preceding tool turn: Step P ...]` on `GENERIC` steps) and slice long payloads with `--head`, `--tail`, or `--line-start`/`--line-end`. Batched inline `--field tool_calls` Markdown outputs print one compact JSON call per line so more turns fit in 9.2 KB, while single-step and `--full` outputs stay pretty-printed. Oversized multi-line fields stop on a line boundary with `next: --step <N> --field <F> --line-start <M>`, batches pack whole steps greedily with `next: --step <rest> (step M is ~X.X KB)`, recorded Antigravity spillover previews set `upstreamTruncated: true` in JSON metadata without injecting Markdown banners, missing-step errors report the available `step_index` span, and `--json` field projections emit only `data` (`steps[].data` in batch mode).

```bash
# Find matching lines with exact step --field content line numbers
agy-context transcript query "ERROR|404|timeout" --id <conv-id> --summary

# Scan every user prompt across a long session
agy-context transcript query --id <conv-id> --roles user --summary

# Pull exact shell commands executed in a session
agy-context transcript tools "run_command" <conv-id> --field tool_args:CommandLine --full-args

# Extract specific full steps or read the top 25 lines of one step
agy-context transcript step 10,42 --id <conv-id> --field content
agy-context transcript step 42 --id <conv-id> --field content --head 25
```

### 3b. Bounded local `jq` analysis (`analyze`)

When an audit needs cross-step counts, grouped tool breakdowns, or joins between tool calls and tool results, fetching individual steps wastes turns. `agy-context transcript analyze <id|current> --jq '<expr>'` (or `--jq64 <base64url>` for shell quoting safety) runs one bounded local `jq` filter over an authorized session's normalized physical record array. For security, `analyze` ignores user `PATH` shims and requires `jq` 1.7 or 1.8 in a trusted system path: `/usr/bin/jq`, `/usr/local/bin/jq`, `/opt/homebrew/bin/jq`, or `/opt/local/bin/jq` (with non-group/world-writable ancestors on POSIX), or `%ProgramFiles%\jq\jq.exe` / `%ProgramFiles%\jq.exe` on Windows.

Each normalized record exposes `fileOrdinal`, `step_index`, raw `type` (`USER_INPUT`, `PLANNER_RESPONSE`, `GENERIC`, `SYSTEM_MESSAGE`, `CHECKPOINT`), `status`, and optional `source`, `created_at`, `model`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `exit_code`, `content`, `tool_calls`, `truncated_fields`, `upstreamTruncated`, `hookRewritten`, `detectedError`, `maskedError`, and `compactionKind` (top-level thinking blocks and unlisted keys are omitted). `analyze` requires an in-session `PreToolUse` capability grant, rejects external pipes, redirects, `--out`, and `\(...)` string interpolation, caps source and normalized input at 16 MiB each, and times out after 5 seconds.

Output stays inside a 9,200-byte validated JSON budget. If a top-level array exceeds 9,200 bytes (up to 64 KiB raw `jq` stdout), `analyze` auto-clamps to the longest fitting prefix and returns valid JSON with `clamped: true`, `shownItems`, `totalItems`, and `next: ".[K:]"` so you can resume with `| .[K:]`. Scalars, non-array objects, and single oversized items up to 64 KiB fail closed with exact byte counts, while raw outputs over 64 KiB fail closed reporting that they exceed 65,536 bytes.

Use `analyze` for structured counts and joins, and use `query "<pattern>" --summary` for regex text discovery. Because `/usr/bin/jq` recompiles regular expressions on every `test()`, `match()`, or `scan()` invocation, running `split("\n")[] | select(test(...))` across thousands of lines stalls `jq`; pre-filter whole records (or filter to a specific `step_index`) before splitting `.content`, or use `query`, which compiles ACS's bounded Thompson NFA once. See [CLI and hook reference](tools.md#4b-agy-context-transcript-analyze) and `skills/context-governance/references/transcript-analyze-db.md` for full flags and error classes.

```bash
# Count records and find error steps (including detected non-zero exits and masked exit-0 shell failures) in one call
agy-context transcript analyze <conv-id> --jq '{total: length, errors: [.[] | select(.status=="ERROR" or .detectedError==true or .maskedError==true) | {fileOrdinal, step_index, maskedError}]}'

# Scan shell commands that mask non-zero exits with 2>&1 or || true
agy-context transcript analyze <conv-id> --jq '[.[] | select(.type=="PLANNER_RESPONSE") | {step_index, cmds: [.tool_calls[]? | select(.name=="run_command" and ((.args.CommandLine // "") | test("2>&1|\\|\\|\\s*true"))) | .args.CommandLine]} | select(.cmds | length > 0)]'

# Locate section dividers (=== or ---) inside one known step before slicing with step --line-start
agy-context transcript analyze <conv-id> --jq '[.[] | select(.step_index==143) | (.content // "") | split("\n") | to_entries | map(select(.value | test("^(===|---)"))) | .[] | {line: (.key+1), text: .value}]'
```

### 4. Single-session and team health checks (`health`)

Native Antigravity logs store raw events without summarizing session health. Checking whether a long conversation is nearing context fatigue or whether one worker out of a dozen fell into a background-task polling loop requires writing a custom parser.

`agy-context transcript health` (aliases: `stats`, `info`) streams one or more transcripts and reports:

- Step count, user turns, model turns, tool call count, total bytes, corrupt JSONL line count (tolerating an unterminated trailing partial line during live appends), `step_index` range (`firstStepIndex..lastStepIndex`, with `stepGapCount` and `duplicateStepCount` when present), active and cumulative token occupancy (`totalInputTokens`, `totalOutputTokens`, `totalCacheReadTokens`, `tokenStepCount`, `lastContextTokens`, `peakContextTokens`), last executed model (`lastModel`), elapsed and idle timing (`elapsedSec`, `idleSec`), compaction checkpoints (`checkpointCount`, `checkpointSteps`, and sparse single-session `compactions[]` events distinguishing `auto` vs. `manual` `/compact` with timestamps and before/after token transitions; `query`, `read`, `analyze`, and `--user-export` badge checkpoints consistently with `[auto-compact]` / `[manual /compact]` and `compactionKind`), detected error steps (`errorCount` and `errorSteps`), masked exit-0 shell failures (`maskedErrorCount` and `maskedErrorSteps`, hydrating compact-truncated candidates from `transcript_full.jsonl`), and completed background-task pass/fail counts (`backgroundTaskCount` and `failedBackgroundTaskCount`). Uniform canonical cohort reports hoist top-level `brainDir`, roll up token totals, project `lastContextTokens`, `idleSec`, and `lastModel` per child, and add `Ctx` and `Idle` table columns while keeping cohort JSON compact.
- Detected host RTK binary path and version.
- Backoff-aware polling violations across background tasks and direct subagents, rolled up into `HEALTHY`, `WARNING` (more than 40 user turns or 1 to 3 polling violations), or `CRITICAL` (more than 3 polling violations).

Passing `--parent <uuid>` or a comma-separated `--id <u1,u2>` list aggregates an entire multi-agent run into one Markdown table or structured `totals` + `sessions[]` JSON response, making outlier workers visible immediately.

```bash
# Check one session
agy-context transcript health <conv-id> --json

# Audit every child worker in a swarm cohort in one call
agy-context transcript health --parent <parent-uuid> --json
```

### 5. Parent access control, sanitized summaries, and readable exports (`access`, `export`)

On disk, native transcript logs are plain files readable by any subagent or `/swarm` worker. That makes it hard to keep isolated leaf workers from reading coordinator prompts or sibling outputs, and raw JSONL files often contain secrets, base64 media blobs, and internal `thinking` traces that should not be copied into review artifacts.

`Agy-Context-Saver` pairs `PreToolUse` with two CLI subcommands to close that gap at the application layer:

- **`access` (alias `policy`) and launch directives:** Parent sessions set cohort defaults (`open`, `allowlist`, `self-only`, `deny`), apply `--allow` / `--deny` rules with conversation UUIDs or `@roster*` prefix globs (such as `@reviewer-*`), or pin individual workers with a first-line `[agy-transcript-access: deny|self-only|allow]` directive in their launch brief. Rules resolve through a strict 5-tier precedence order (`1. Policy Owner`, `2. Explicit CLI --deny`, `3. Explicit CLI --allow`, `4. First-Line Launch Directive`, `5. Cohort Default Mode`). Parent policies expire automatically after a 1-hour default TTL, top-level `USER_INPUT` sessions bypass foreign child locks, and authorized restricted reads are verified via 10-second single-use capability grant files under `<stateDir>/grants/`.
- **`export --sanitized` (alias `dump`):** Produces a Markdown or bounded JSON summary index for one session, a list of IDs, or a `--parent` cohort. `--sanitized` omits raw `.system_generated/` JSONL lines, `thinking` blocks, and large file bodies while redacting embedded base64 media and token strings.
- **`export --user-export [dir]` (user-only readable export):** Streams unclamped, human-readable Markdown into non-overwriting indexed owner-only files (`<convId>.md`, `<convId>-2.md`, `<convId>-3.md`, mode `0600` on POSIX, published atomically via `linkSync`), printing only a compact receipt to stdout (`level`, `levelName`, `exportedSteps`, `omittedSteps`, line count, and byte count) so exported logs never enter model context. Choose detail with `--level 1|2|3` (default `2`): Level `1` (`Conversation`) keeps dialogue turns and strips `USER_INPUT` XML boilerplate outside fenced code blocks (omitting `SYSTEM_MESSAGE`, so subagent transcripts drop their initial task brief); Level `2` (`Context`, default) adds cleaned system messages, checkpoints (badged `[auto-compact]` or `[manual /compact]`), error steps, and compact tool activity (`name` plus scrubbed `toolSummary` or safe metadata hints); Level `3` (`Full`) preserves every step type (including badged checkpoints), raw `USER_INPUT` XML wrappers, structured fenced JSON tool call blocks, and fenced tool outputs. `--include-thinking` toggles model thinking blocks independently across all three levels, while `--redact` and `--redact-paths` apply best-effort secret and local-path redaction (with a stderr warning when potential secrets appear without `--redact`). Inside Antigravity chat, `PreToolUse` pre-validates flags, ranges, targets, and destinations before requiring `force_ask` user approval for verified top-level sessions, locks exports to `<profileHome>/.gemini/transcripts` (auto-created with mode `0700` strictly after grant approval and source validation, rejecting world-writable directories), binds effective export options to the single-use grant via `requestDigest`, enforces `<brainDir>` containment on `--file`, hard-denies child, subagent, swarm, and unverified sessions, hard-denies direct agent mutations against `<profileHome>/.gemini/transcripts`, and blocks restricted child sessions (`deny` and `self-only`) from reading exported files. Standalone terminal runs auto-initialize `~/.gemini/transcripts` when absent and accept any safe already-existing custom directory via exact leading `~/`, local paths, or same-distro WSL UNC (pass an explicit `<convId>` when multiple sessions are active). `--out` continues to require literal paths without `~/` expansion and refuses `<profileHome>/.gemini/transcripts`.

```bash
# Restrict workers to their own logs while allowing reviewer roles across the cohort
agy-context transcript access --mode self-only --allow @reviewer-*

# Check active parent rules and any launch-restricted child sessions
agy-context transcript access --status

# Export a redacted summary index for an entire swarm cohort
agy-context transcript export --parent <parent-uuid> --sanitized --out ./scratch/cohort-index.md

# Inside Antigravity chat: export a readable Markdown snapshot (auto-creates ~/.gemini/transcripts on first approved use)
agy-context transcript export current --user-export

# Export full tool details with thinking, or redact secrets and local paths for sharing
agy-context transcript export current --user-export --level 3 --include-thinking
agy-context transcript export current --user-export --redact --redact-paths
```

Each readable snapshot writes bolded header metadata (including the full `Source Log` path, resolved `Workspace` path, and compact-source warning when `transcript_full.jsonl` is absent), streams contained multi-chunk brain logs (`logs/chunks/`) when primary files are missing, warns on stderr if potential secrets appear when `--redact` is off, and lists any already-written files if a multi-session export fails mid-batch.

See [Lifecycle governance](governance.md#parent-transcript-access-control) for the 5-tier precedence diagram and full access control rules.

---

## Readable User Export: Capabilities and Trade-Offs

Teams often reach for standalone transcript scripts or external IDE archive plugins when they need shareable Markdown logs. `agy-context transcript export --user-export` ships directly inside `Agy-Context-Saver` with a focused design built around Antigravity's log layout and agent safety boundaries:

- `export --user-export` runs inside the same zero-dependency Node.js 22+ CLI (`agy-context`), requiring no separate binary, browser extension, or project-history import workflow.
- In-chat exports execute behind `force_ask` user approval and print only a short path and step receipt, keeping multi-megabyte exports out of the active model context window.
- Three detail tiers (`--level 1` Conversation, `--level 2` default Context, and `--level 3` Full) pair with an independent `--include-thinking` flag instead of forcing a binary choice between dialogue-only and raw logs.
- The renderer strips Antigravity host transport headers and trailing `</SYSTEM_MESSAGE>` wrappers, unwraps Level 1 `USER_INPUT` XML boilerplate outside fenced blocks, places `**Error:**` lines outside code fences, scrubs base64 media payloads, balances unclosed CommonMark code fences and HTML comments per step (and inside thinking blocks), pads inline code spans so embedded backticks do not break headings, and streams contained `logs/chunks/` automatically when consolidated logs are missing.
- The exporter initializes `~/.gemini/transcripts` at mode `0700` on first approved use, publishes indexed owner-only `0600` files (`<convId>.md`, `<convId>-2.md`, `<convId>-3.md`) atomically via `linkSync` so earlier snapshots are never overwritten, supports opt-in `--redact` and `--redact-paths` (printing a stderr warning when potential secrets appear without `--redact`), hard-denies direct agent mutations to the archive folder, and blocks restricted child sessions (`deny` and `self-only`) from reading exported archives.

### Export scope and limitations

- Exports read Antigravity's recorded JSONL logs (`transcript_full.jsonl`, `transcript.jsonl` with a compact-source header warning, or contained `logs/chunks/`), not an internal native database decode; omitted base64 media and upstream host truncations cannot be reconstructed from recorded logs.
- Level 1 (`Conversation`) omits `SYSTEM_MESSAGE` records, which drops the initial task brief in subagent transcripts; use the default Level 2 when exporting subagent runs.
- `--redact` and `--redact-paths` use best-effort pattern matching rather than guaranteed 100% secret removal; review exported Markdown files before sharing externally.
- Atomic non-overwriting `linkSync` fails cleanly on filesystems without hard-link support (such as WSL `/mnt/c` DrvFS, FAT32/exFAT, and SMB) instead of falling back to an overwriting rename. Windows NTFS enforces host ACLs rather than POSIX `0600` and `0700` mode bits.
- `PreToolUse` and CLI protections operate within a single-OS-account cooperating-writer boundary, not an OS kernel sandbox.

---

## Common Workflows

Run each `agy-context transcript` command as its own call (or piped to a read-only stdin filter) rather than chaining commands with `&&` or `;`.

### Pick up where a previous session stopped

If the session ID is already known, read the closing turns directly. Run `list` only when you need to discover an unknown session ID, and run `health` only when you need session metrics.

```bash
# Inspect the closing turn in summary form in parallel (no dependency on health), or read the last few turns directly
agy-context transcript query --id <conv-id> --summary --last-turns 1
agy-context transcript read <conv-id> --last-turns 4

# Optional: discover unknown session IDs or inspect metrics when needed
agy-context transcript list --lineage --limit 10
agy-context transcript health <conv-id> --json
```

### Audit a multi-agent `/swarm` cohort

Discover child sessions with `list --parent` only when worker IDs are unknown, then run bounded structured analysis or targeted step slices instead of dumping full outlines:

```bash
# 1. Optional: enumerate child workers and roster names when IDs are unknown
agy-context transcript list --parent <parent-uuid> --lineage

# 2. Find error records with one bounded jq projection (or use query --roles error --summary if jq is unavailable)
agy-context transcript analyze <worker-id> --jq '[.[] | select(.status=="ERROR" or .detectedError==true) | {fileOrdinal,step_index}]'

# 3. Inspect only the specific failing step lines
agy-context transcript step 12,18 --id <worker-id> --field content --head 40
```

---

## Operational Notes

- **`step_index` vs. total log entries after compaction or forks:** `health` and `read` report the total number of logged entries in `transcript.jsonl`, whereas `--start` and `--end` filter by `step_index`. After a `/compact` or a forked conversation, `step_index` values can have gaps or start above zero. Use `--offset` and `--limit` to paginate by log ordinal, and check `outline` or `read --last-turns` to confirm active `step_index` bounds before slicing by range.
- **Inline-safe pagination on large and batched `step` calls:** Because `step` defaults to the `9,200`-byte inline ceiling, single oversized steps stop on a line boundary with `next: --step <N> --field <F> --line-start <M>`, and multi-step batches pack whole steps up to `9.2 KB` and emit `next: --step <rest> (step M is ~X.X KB)` without triggering Antigravity's `~10 KiB` stdout spillover. Inline `--max-chars` and direct TTY `--full` stay capped at `9,200` bytes; when you need more than `9.2 KB`, pass `--out <path>` (optionally with `--max-chars <N>`) or pipe `--full` through a read-only filter (`| rg` / `| head` / `| tail`, up to `512 KB`).
- **Automatic `--id` binding inside vs. outside Antigravity:** Inside an Antigravity session, `PreToolUse` fills in `--id <callerConvId>` for session-specific reads in open and self-only modes when the target is omitted or `current`. In a standalone external terminal (outside `PreToolUse`), pass an explicit conversation UUID whenever two or more sessions were active within the last five minutes and both `ANTIGRAVITY_CONVERSATION_ID` and `GEMINI_CONVERSATION_ID` are unset (`agy-context` checks `ANTIGRAVITY_CONVERSATION_ID` first, falls back to `GEMINI_CONVERSATION_ID`, and fails closed if they conflict).

---

## Live Audit Benchmark vs. Native Antigravity

To verify the Transcript CLI design under real multi-step forensic work, we ran a matched live audit of a 214-step session (~1.4 MB raw log, 18,765 lines) using the same Antigravity reasoning model, configuration, and audit prompt in an isolated no-ACS native profile and across nine iterative CLI refinements (with three matched runs and one omitted-rule spill-safety check in Iteration 8, followed by a matched confirmation run on final `v2.3.0` in Iteration 9).

![Agy-Context-Saver Transcript CLI benchmark vs. Native Antigravity](assets/transcript-cli-benchmark.svg)

| Metric | Native (no ACS) | Iter 1 | Iter 2 | Iter 3 | Iter 4 | Iter 5 | Iter 6 | Iter 7 | Iter 8 (`N=3` median) | `v2.3.0` (Iter 9) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Matched wall time | `332 s` | `205 s` | `215 s` | `238 s` | `219 s` | `187 s` | `127 s` (`-62%`) | `143 s` (`-57%`) | `78 s` (`-77%`; `76-78 s`) | **`47 s`** (`-86%`, `7.06x`) |
| Model think / tool exec | n/a | `129 s` / `76 s` | `132 s` / `83 s` | `147 s` / `91 s` | `142 s` / `77 s` | `110 s` / `76 s` | `80 s` / `47 s` | `83 s` / `60 s` | `68 s` / `10 s` | **`40 s` / `7 s`** |
| Total turns (tool turns) | `47` | `19` (`18`) | `26` (`25`) | `23` (`22`) | `22` (`21`) | `24` (`23`) | `15` (`14`) (`-68%`) | `16` (`15`) (`-66%`) | `7` (`6`) (`-85%`; `6-7`) | **`7` (`6`)** (`-85%`) |
| Total shell commands | `43` | `82` | `112` | `91` | `109` | `91` | `65` | `79` | `36` (`28-41`) | **`31`** |
| Delivered output bytes | `372.9 KB` | `435.7 KB` | `487.6 KB` | `373.4 KB` | `521.3 KB` | `420.7 KB` | `320.5 KB` (`-14%`) | `405.4 KB` | `191.5 KB` (`-49%`; `148.0-215.3 KB`) | **`131.3 KB`** (`-65%`) |
| Stdout spillovers | `25` | `12` | `18` | `5` | `12` | `2` | `0` | `0` | `0` (`0/3`) | **`0`** |
| Bare `--full` calls | n/a | `25` | `74` | `0` | `0` | `28` | `0` | `0` | `0` (`0/3`) | **`0`** |
| `step` calls (sliced) | `0` | `47` | `65` | `44` (`18`) | `82` (`41`) | `55` (`18`) | `42` (`5`) | `53` (`30`) | `28` (`4`) (`22-32`) | **`22` (`10`)** |
| `analyze` calls (budget rejects) | `0` | `21` (`3`) | `30` (`7`) | `32` (`5`) | `14` (`3`) | `21` (`2`) | `14` (`1`) | `16` (`3`) | `0` (`0`) (`0/3`) | **`3` (`0`)** |
| Hook denials / `jq` syntax errors | `0` / n/a | `0` / n/a | `0` / `0` | `2` / `0` | `0` / `0` | `0` / `0` | `0` / `0` | `0` / `0` | `0` / `0` (`0/3`) | **`0` / `0`** |
| Non-cache input tokens | n/a* | `200,284` | `240,158` | `191,151` | `242,654` | `201,179` | `154,105` | `188,423` | `103,467` (`88.4k-110.9k`) | **`74,393`** (`-63%` vs. Iter 1) |
| Cache-read tokens | n/a* | `1,754,116` | `2,877,085` | `2,135,255` | `2,550,413` | `2,335,569` | `1,133,943` | `1,554,372` | `311,285` (`222.1k-322.9k`) | **`268,218`** (`-85%` vs. Iter 1) |
| Combined input + cache | n/a* | `1,954,400` | `3,117,243` | `2,326,406` | `2,793,067` | `2,536,748` | `1,288,048` | `1,742,795` | `422,210` (`310.5k-426.3k`) | **`342,611`** (`-82%` vs. Iter 1) |
| Output tokens | n/a* | `46,926` | `56,052` | `50,092` | `55,146` | `48,651` | `36,670` | `43,450` | `38,206` (`37.5k-38.4k`) | **`26,710`** (`-43%` vs. Iter 1) |
| Peak context tokens | n/a* | `200,251` | `223,684` | `187,013` | `242,615` | `201,136` | `152,033` | `188,396` | `103,458` (`88.4k-110.9k`) | **`74,384`** (`-63%` vs. Iter 1) |

In Iteration 6, all 13 factual audit markers from the target session appeared accurately in the final 22,438-character report (177 s total elapsed time including final report synthesis). In Iteration 7, all factual audit markers (14 structured errors, both masked exit-zero shell errors, all 4 accepted plugins, all 7 rejected candidates, and inspected source details) appeared in a 23,922-character report (210 s total elapsed time). In Iteration 8, all three matched runs verified every factual audit marker (21,781, 21,720, and 23,530 characters) across 76 s, 78 s, and 78 s matched wall time with zero stdout spillovers, zero bare `--full` calls, zero `--field all` calls, zero hook denials, and zero budget rejections. In final `v2.3.0` (Iteration 9), the matched run verified every factual audit marker (all 14 structured errors, both masked exit-zero shell errors, all 4 accepted plugins, all 7 rejected candidates, and inspected `ui_state.mjs` and `src/main.ts` slices) in a 21,412-character report across 47 s matched wall time with 0 stdout spillovers, 0 bare `--full` calls, 0 `--field all` calls, 0 hook denials, and 0 budget rejections.

Those gains compound inside real sessions. Cutting delivered output by 65% (131.3 KB vs. 372.9 KB) and shrinking 47 native turns to 7 keeps the caller's own context window open for follow-on work instead of burning budget on raw log dumps. Because `query` and `step` index `transcript_full.jsonl` directly, agents keep step-level recall of exact commands, masked failures, and file slices even after `/compact` condenses earlier turns, and runtime caps hold spillovers at zero even when `rules/AGENTS.md` is omitted.

### What drove the progression

- **Iterations 1 and 2:** Added `analyze` alongside broad `--full` queries, cutting turns roughly in half relative to native Antigravity (19 to 26 vs. 47), but leaving 12 to 18 stdout spillovers and higher delivered byte totals (435.7 KB to 487.6 KB).
- **Iteration 3:** Steered callers away from bare `--full` and added `[Upstream note: ...]` banners on recorded spillover previews, dropping spillovers to 5. However, line-level regex searches moved into unprefiltered `jq` `split("\n")[] | test(...)` calls; because `/usr/bin/jq` recompiles regular expressions on every `test()` invocation (18,765 compilations per call, ~4.8 s), four such turns added 15 s of tool wait (91 s tool exec).
- **Iteration 4:** Warned against unprefiltered `jq` regex splits and resolved both denial triggers, removing the 15 s tool stall (77 s), but left no fast inline line-grep alternative. Without match-centered summaries, exploratory `step` calls rose from 44 to 82 (41 sliced, 12 spillovers, 521.3 KB).
- **Iteration 5:** Added match-centered `[L#]` line previews to `query "<pattern>" --summary` (compiling ACS's bounded Thompson NFA once in ~30 ms) and aligned `step`'s default ceiling to 9,200 bytes with line-aware `next: --line-start` cursors and greedy whole-step batch packing. Default spillovers dropped to 0, sliced `step` calls fell from 41 to 18, and matched wall time dropped to 187 s.
- **Iteration 6:** Removed bare `--full` recommendations from help and clamp footers, excluded thinking blocks by default in `step --field all` and `query`, tightened plain timeline summaries (80 content and 130 tool chars), and removed CLI argument friction (`step --start/--end <uuid>` binding and strict `read --start/--end` validation). Bare `--full` calls and spillovers both reached 0, sliced `step` calls fell to 5, delivered bytes dropped below native Antigravity (320.5 KB vs. 372.9 KB), and matched wall time reached 127 s (80 s think / 47 s tool).
- **Iteration 7:** Added cross-session `list` search, `health` step-range and error-index summaries, `[prev tool]` context pointers, and `analyze` prefix-fit slice hints (`try .[:K]`). The run kept 0 spillovers, 0 bare `--full` calls, 0 hook denials, and 0 `jq` syntax errors (143 s matched wall time, 83 s think / 60 s tool), while deeper line-sliced `step` inspection (53 calls, 30 sliced) and 14 `update_focus` status calls in the host tool catalog accompanied 405.4 KB delivered across 79 shell commands.
- **Iteration 8:** Added built-in masked exit-0 error detection across `query --roles error`, `analyze`, and `health`, added background-task pass/fail counts to `health` and `[task-<N> exit <C>]` tags to `query --summary`, and added `(NL)` line totals, multi-`[L#]` hits, and exact `[prev tool: Step P#idx toolName (hint)]` caller pointers. It also auto-clamped oversized `analyze` arrays at 9,200 bytes, enforced the 9,200-byte cap on inline `--max-chars` and direct TTY `--full`, compacted batched inline `step --field tool_calls` Markdown arrays to one JSON call per line with skipped-step size estimates, moved `upstreamTruncated` to JSON-only metadata, and updated `rules/AGENTS.md` to eliminate redundant error sweeps and duplicate step re-fetches. Across three matched runs, median wall time fell to 78 s (68 s think and host gaps / 10 s tool exec), tool turns fell to 6 (5 to 6), shell commands fell to 36 (28 to 41), delivered output fell to 191.5 KB (148.0 KB to 215.3 KB), and spillovers, crashes, `--field all` calls, and bare `--full` calls all stayed at 0. In a control run with `rules/AGENTS.md` omitted, runtime CLI caps still held spillovers to 0 and `analyze` budget rejections to 0 across 12 `analyze` calls (169 s matched wall time, 21 turns, 75 shell commands, 361.2 KB, and 1 blocked chained `--help` call).
- **Iteration 9 (v2.3.0):** Added exact batched individual tool-call extraction (`step N#C` / `--call`), structured JSONL `exit_code` and `hookRewritten` fields in `analyze`, conversation ID prefix discovery (`list --id-prefix`), POSIX `--` end-of-options parsing, and unified cross-source guidance in `rules/AGENTS.md`. In the matched confirmation run, six batched `step N#C` calls pulled 22 exact caller tool calls without paginating multi-call turns, and three `analyze` calls cross-checked every error and rewrite flag using clean auto-clamped `.[8:]` continuation with zero budget rejections. Matched wall time fell to 47 s (40 s think and host gaps / 7 s tool exec; 7.06x faster than native), shell commands dropped to 31 (1 `health`, 5 `query`, 22 `step`, 3 `analyze`), delivered output dropped to 131.3 KB (-65% vs. native, -31% vs. Iteration 8 median), and spillovers, hook denials, bare `--full`, and `--field all` all stayed at 0.

### Benchmark scope and caveats

This series measures one matched 214-step forensic audit with the same model, configuration, and prompt. Matched wall time spans from the first tool call through the final tool response (excluding final report generation on both arms; Iteration 8 reports the independent per-row median of three matched runs, so its `Non-cache input` and `Cache-read` medians do not sum linearly to its `Combined input + cache` median; Iteration 9 is a single matched run on final `v2.3.0`). Delivered output bytes measure serialized command output and are not provider model token counts. *Provider token and cache-read rows for Iterations 1 through 9 come directly from `agy-context transcript health --json` on the preserved JSONL transcripts; the isolated Native profile logs for this 214-step audit were not retained, so Native token cells are marked `n/a`. For full paired ACS vs. Native provider token and cache-read comparisons across 5 matched workloads, see [Context savings and benchmarks](context-savings.md). Iteration 7 (14 status calls), Iteration 8 (5 to 6 status calls per run), and Iteration 9 (4 status calls) had `update_focus` enabled in the host tool catalog alongside shell commands. Actual time, turn, and payload differences vary by task type, session length, server latency, and model.

---

## Architecture Invariants and Module Boundary

The Transcript CLI enforces eight design invariants across every subcommand (verified alongside a ninth offline skill-wiki legibility invariant by `tests/test-transcript-architecture.mjs`):

1. **Universal `9,200`-byte inline ceiling:** `read`, `query`, `query --summary`, `step` (single and batch, Markdown and JSON), `analyze`, and `export --sanitized` stay at or below `9,200` UTF-8 bytes by default so stdout stays beneath Antigravity's `~10 KiB` spillover cutoff. Inline `--max-chars` and direct TTY `--full` also cap at `9,200` bytes; piped `--full` and `--out <path>` (with optional `--max-chars`) expand up to `512 KB`.
2. **Zero bare `--full` advertising:** CLI help and generated clamp or truncation footers direct callers to inline cursors (`--line-start`, `--step`, `--start`/`--end`, `--offset`), `--out <path>`, or piped `--full | rg/head/tail` rather than bare `--full`.
3. **Uniform thinking exclusion by default:** `read`, `query` (both rendered output and pattern matching), `step --field all`, `analyze`, and `export --sanitized` omit model thinking blocks unless `--include-thinking` or `--field thinking` is passed.
4. **Match-centered `query "<pattern>" --summary` with 1-to-1 `[L#]` parity:** Pattern summaries show the step's rendered line count `(NL)` on multi-line content, the first matching line with its exact `step --field content` line number, and up to four additional line numbers in `(+K more: L#...)`, hydrate `truncated_fields` automatically in `auto` mode, and pack plain timeline summaries tightly (`80` content chars and `130` tool chars, fitting 60+ steps per `9.2 KB` page).
5. **Line-aware `step` continuation and greedy batch packing:** Oversized multi-line fields stop on newline boundaries with `baseStart`-anchored `next: --step <N> --field <F> --line-start <M>` cursors (falling back to byte clamping without bogus `--line-start` hints on oversized single lines), batches pack whole steps greedily with `next: --step <rest> (step M is ~X.X KB)`, and recorded upstream spillover previews set `upstreamTruncated: true` in JSON metadata without injecting Markdown banners.
6. **Bounded `analyze` clamping and fail-closed diagnostics:** `analyze --help` lists raw record types (`USER_INPUT|PLANNER_RESPONSE|GENERIC|SYSTEM_MESSAGE`) and regex performance guidance; disallowed interpolation, unterminated strings, and `#` comments return explicit errors; oversized array results auto-clamp at `9,200` bytes with `clamped: true` and `next: ".[K:]"` (while scalars, non-array objects, and single oversized items up to `64 KiB` fail closed with exact byte counts, and `> 64 KiB` raw outputs fail closed reporting that they exceed `65,536` bytes); and timeouts suggest pre-filtering or `query`.
7. **Self-sufficient help and strict CLI parsing:** All help topics fit within `105` columns, `transcript --help` exposes key `query`/`step`/`analyze` flags, `step --start <N> --end <M> <uuid>` binds the trailing UUID to `--id`, and `read --start`/`--end` fails closed unless `--outline` or `--summary` is set.
8. **Clean module boundary for future extraction:** Transcript CLI code (`bin/agy-context.mjs` transcript subcommands plus `lib/transcript-core.mjs`, `lib/access-policy.mjs`, `lib/path-guards.mjs`, and `lib/backoff.mjs`) stays isolated from hook and installer modules (`scripts/hook/*` and `scripts/install-register.mjs`), importing only Node built-ins, sibling `lib/` helpers, and shared path/RTK helpers (`scripts/state-dir.mjs` and `scripts/provision-rtk.mjs`).

Before cutting a release, verify live end-to-end transcript audits maintain zero stdout spills, zero bare `--full` invocations, zero hook denials, and compact inline byte delivery.

---

## Related Documentation

- **[Research paper: Breaking Prefix Compounding and Visual Squinting in Coding Agents](paper.md):** Consolidated paper unifying ACS-Transcript and Visual Context Pack with literature review, formal analysis, and reproducible artifacts.
- **[CLI and hook reference](tools.md):** Complete flag tables, defaults, aliases, and JSON output schemas for every `agy-context` subcommand.
- **[Lifecycle governance](governance.md):** `PreToolUse` hook rules, task backoff curves, spillover policies, and parent transcript access controls.
- **[Architecture and internals](architecture.md):** Single-pass streaming internals, modular `scripts/hook/` dispatch, and single-use capability grant verification.
