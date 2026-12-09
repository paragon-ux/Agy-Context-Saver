# Transcript CLI vs. Native Antigravity

Google Antigravity stores conversation history as raw JSON Lines files (`.system_generated/logs/transcript.jsonl` and `transcript_full.jsonl`) inside separate session folders for Antigravity Desktop, the `agy` CLI, and Antigravity IDE, without shipping a dedicated transcript tool. Inspecting those logs natively means locating a known session ID on disk, grepping `invoke_subagent` calls to trace child runs, and cross-referencing cut-off outputs between the compact and full log files by hand.

`agy-context transcript` (`v2.3.0`) adds a structured, local-first CLI and `PreToolUse` governance layer on top of those same log files. It handles cross-session discovery, bounded Markdown and JSON summaries, single-pass full-step retrieval, session and team health checks, redacted exports, and parent-controlled child access with zero MCP tool schema overhead.

![Native Antigravity logs compared to the agy-context Transcript CLI](assets/transcript-cli-vs-native.svg)

---

## Side-by-Side Comparison

| Capability | Native Antigravity Logs | `agy-context transcript` CLI |
| :--- | :--- | :--- |
| **Session discovery and lineage** | Requires knowing the target session ID and checking Antigravity's session folders (`~/.gemini/antigravity/brain`, `antigravity-cli/brain`, `antigravity-ide/brain`); tracing child agents requires grepping `invoke_subagent` in `transcript.jsonl`. | `list --lineage` scans all three session folders sorted newest-first, labels `top-level` vs. `swarm` runs, resolves `parentConvId` and `@rosterName`, and filters full child teams with `--parent <uuid>`. |
| **Output size and spillover control** | Raw `transcript.jsonl` files routinely grow to several megabytes; direct reads risk hitting `read_file` caps or overflowing `run_command` past its ~10 KB stdout spillover threshold. | `read`, `outline`, `query`, `tools`, `step`, and `export --sanitized` clamp inline output to `9,200` UTF-8 bytes in Markdown and JSON, strip repeated metadata, emit line-aware (`--line-start`) and batch (`--step` / `--end` / `--offset`) continuation cursors, and pair with read-only pipes (`< 10 KiB` inline), single-shot `read_file` on `10-45 KiB` `output.txt` spills, or `--out <path>` (up to `512 KB`) for larger extractions. |
| **Retrieving cut-off steps** | Agents inspect `transcript.jsonl`, spot `truncated_fields`, and manually open the matching entry in `transcript_full.jsonl` (where `step_index` can differ from line numbers after `/compact` or session forks). | `query` (`auto` mode) fetches matched cut-off steps from `transcript_full.jsonl` in one streaming pass; `step <N,M|N..M>` extracts batches or ranges directly with `--field` selection and `--head` / `--tail` / `--line-start` / `--line-end` slicing. |
| **Session and cohort health** | No built-in check for turn volume, log size, corrupt JSONL lines, RTK setup, or background-task polling loops. | `health` reports turns, tool calls, byte size, corrupt lines, RTK version, and polling warnings for one session, a comma-separated `--id` list, or an entire `--parent` worker team in one call. |
| **Access control and redaction** | Any session or child worker can read raw session logs directly from disk; no built-in redaction for sharing traces. | `PreToolUse` blocks direct `.system_generated/` reads, enforces a 5-tier parent-to-child policy (`access` CLI + first-line launch directives) backed by 10-second single-use capability grants, and `export --sanitized` omits `thinking` blocks, raw JSONL lines, and secrets. |
| **Prompt and hook integration** | Manual file paths and shell commands; no automatic conversation binding. | Zero MCP schema overhead on idle turns; inside Antigravity sessions, `PreToolUse` auto-injects `--id <callerConvId>` when omitted or `current` and permits safe stdin-only filter pipes. |

---

## Core Differences in Practice

### 1. Cross-session discovery and multi-agent lineage (`list`)

Antigravity stores transcripts across separate brain roots depending on whether a session ran in Antigravity Desktop (`~/.gemini/antigravity/brain`), the Antigravity CLI (`~/.gemini/antigravity-cli/brain`), or Antigravity IDE (`~/.gemini/antigravity-ide/brain`). Locating a prior conversation or tracing a 12-worker `/swarm` cohort by hand means checking each directory and grepping for spawned conversation IDs.

`agy-context transcript list` (alias `ls`) scans all available brain roots, sorts sessions by modification time, and adds lineage metadata with `--lineage`:

- `sessionKind`: distinguishes `top-level` user sessions from spawned `swarm` or subagent workers.
- `stepCount`: reports logged steps alongside file size and last-modified timestamp.
- `parentConvId` and `@rosterName`: links each child session back to its coordinator and roster label.
- `--parent <uuid>`: restricts results strictly to the children of a given parent session (up to 50 entries by default instead of 10).

```bash
# Find recent top-level sessions and their spawned workers
agy-context transcript list --lineage --limit 15

# List every worker belonging to one coordinator session as JSON
agy-context transcript ls --parent <parent-uuid> --lineage --json
```

When a parent restricts children to `self-only` or `deny`, `list` is disabled so leaf workers cannot enumerate sibling sessions.

### 2. Output budgets, formatting, and escape hatches (`read`, `outline`, pipes, `--out`)

Raw `transcript.jsonl` records wrap every turn and tool response in verbose JSON objects filled with repeated timestamps, escaped newlines, and large tool payloads. Reading them directly pushes thousands of noisy tokens into the model context or spills stdout into `.system_generated/steps/<step>/output.txt`.

`agy-context transcript` keeps routine inspection inside predictable UTF-8 byte ceilings:

- **Inline tier (`9,200` bytes):** `read`, `outline` / `summary`, `query`, `tools`, `step`, and `export --sanitized` stay below Antigravity's `~10 KB` (`9,892 B`) `run_command` spillover ceiling by default. Output renders as Markdown (or valid, parseable `--json` with `jsonTruncated` metadata) with `date=YYYY-MM-DD UTC` header compaction, collapsed duplicate tool tags `(xN)`, middle-elided paths, stripped `Created At:` metadata noise, `[spill: steps/<N>]` markers, match-centered `[L#]` summaries on `query "<pattern>" --summary`, line-aware `step` clamping (`next: --line-start <N>`), greedy whole-step batch packing (`next: --step <rest>`), and continuation `--offset` / `nextCursor` hints.
- **Deep tier (`512 KB` via `--full`, `--max-chars`, or `--out`):** `--full` and `--out <path>` use a `524,288`-byte ceiling (`512 KB`), and `--max-chars <N>` sets a specific byte budget up to that ceiling. Pair `--full` with a read-only stdin filter (`| rg`, `| head`, `| tail`, `| jq`) to stay inline, read any `10-45 KiB` `output.txt` spill in one `read_file` call without line bounds, or write larger dumps to `--out <path>` (which saves a safe workspace-relative `.md`, `.json`, or `.txt` file and prints exact `lineCount` and `bytesWritten` counts for parallel `<= 800`-line `read_file` slices).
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

- **Single-pass full retrieval (`query --mode auto`):** `query` streams `transcript.jsonl` through a fixed-size ring buffer, tracks matched cut-off step indices, and makes one streaming pass over `transcript_full.jsonl` to pull full records.
- **Role and range filtering:** Narrow matches with `--roles` (`user`, `assistant`, `subagent`, `tool`, `system`, `generic`, `error`, `all`), `--start` / `--end` `step_index` bounds, `--last-turns <N>`, and `--include-tools` / `--include-thinking`.
- **Batch step extraction (`step`):** Pass a single index (`42`), a comma-separated list (`10,12,15`), or a range (`110..115` or `110-115`) to read untruncated data from `transcript_full.jsonl`. Select only the field you need with `--field` (`content`, `thinking`, `tool_calls`, `tool_args`, `tool_args:<Key>`, or `all`) and slice long payloads with `--head`, `--tail`, or `--line-start` / `--line-end`. In `--json` mode, selected fields emit only `data` (`steps[].data` in batch mode) without duplicating full raw step objects.

```bash
# Scan every user prompt across a long session
agy-context transcript query --id <conv-id> --roles user --summary

# Pull exact shell commands executed in a session
agy-context transcript tools "run_command" <conv-id> --field tool_args:CommandLine --full-args

# Extract specific full steps or read the top 25 lines of one step
agy-context transcript step 10,42 --id <conv-id> --field content
agy-context transcript step 42 --id <conv-id> --field content --head 25
```

### 4. Single-session and team health checks (`health`)

Native Antigravity logs store raw events without summarizing session health. Checking whether a long conversation is nearing context fatigue or whether one worker out of a dozen fell into a background-task polling loop requires writing a custom parser.

`agy-context transcript health` (aliases: `stats`, `info`) streams one or more transcripts and reports:

- Step count, user turns, model turns, tool call count, total bytes, and corrupt JSONL line count.
- Detected host RTK binary path and version.
- Backoff-aware polling violations across background tasks and direct subagents, rolled up into `HEALTHY`, `WARNING` (more than 40 user turns or 1 to 3 polling violations), or `CRITICAL` (more than 3 polling violations).

Passing `--parent <uuid>` or a comma-separated `--id <u1,u2>` list aggregates an entire multi-agent run into one Markdown table or structured `totals` + `sessions[]` JSON response, making outlier workers visible immediately.

```bash
# Check one session
agy-context transcript health <conv-id> --json

# Audit every child worker in a swarm cohort in one call
agy-context transcript health --parent <parent-uuid> --json
```

### 5. Parent access control and sanitized sharing (`access`, `export --sanitized`)

On disk, native transcript logs are plain files readable by any subagent or `/swarm` worker. That makes it hard to keep isolated leaf workers from reading coordinator prompts or sibling outputs, and raw JSONL files often contain secrets, base64 media blobs, and internal `thinking` traces that should not be copied into review artifacts.

`Agy-Context-Saver` pairs `PreToolUse` with two CLI subcommands to close that gap at the application layer:

- **`access` (alias `policy`) and launch directives:** Parent sessions set cohort defaults (`open`, `allowlist`, `self-only`, `deny`), apply `--allow` / `--deny` rules with conversation UUIDs or `@roster*` prefix globs (such as `@reviewer-*`), or pin individual workers with a first-line `[agy-transcript-access: deny|self-only|allow]` directive in their launch brief. Rules resolve through a strict 5-tier precedence order (`1. Policy Owner`, `2. Explicit CLI --deny`, `3. Explicit CLI --allow`, `4. First-Line Launch Directive`, `5. Cohort Default Mode`). Parent policies expire automatically after a 1-hour default TTL, top-level `USER_INPUT` sessions bypass foreign child locks, and authorized restricted reads are verified via 10-second single-use capability grant files under `<stateDir>/grants/`.
- **`export --sanitized` (alias `dump`):** Produces a Markdown or bounded JSON summary index for one session, a list of IDs, or a `--parent` cohort. `--sanitized` omits raw `.system_generated/` JSONL lines, `thinking` blocks, and large file bodies while redacting embedded base64 media and token strings.
- **`export --user-export [dir]` (user-only readable export):** Streams unclamped, human-readable Markdown (`<convId>.md` per session, mode `0600` on POSIX) into an already-existing user-created directory (never creating directories automatically), printing only a compact receipt to stdout (`level`, `levelName`, `exportedSteps`, `omittedSteps`, line count, and byte count) so exported logs never enter model context. Choose detail with `--level 1|2|3` (default `2`): Level `1` (`Conversation`) keeps dialogue turns and strips `USER_INPUT` XML boilerplate outside fenced code blocks (omitting `SYSTEM_MESSAGE`, so subagent transcripts drop their initial task brief); Level `2` (`Context`, default) adds system messages, checkpoints, error steps, and compact tool activity (`name` plus scrubbed `toolSummary`, no full arguments); Level `3` (`Full`) preserves every step type, raw `USER_INPUT` XML wrappers, full tool arguments, and tool outputs wrapped in dynamic outer code fences. `--include-thinking` toggles model thinking blocks independently across all three levels. The exporter balances CommonMark code fences and HTML comments per step (and inside thinking blocks) and encodes inline code spans using CommonMark delimiter padding so truncated diffs or backticks never swallow later headings. Inside Antigravity chat, `PreToolUse` pre-validates flags and targets before requiring `force_ask` user approval for verified top-level sessions, locks exports (bare `--user-export` or explicit path) to `<profileHome>/.gemini/transcripts`, binds effective export options to the single-use grant via `requestDigest`, enforces `<brainDir>` containment on `--file`, hard-denies child, subagent, swarm, and unverified sessions, hard-denies direct agent mutations against `<profileHome>/.gemini/transcripts`, and blocks restricted child sessions (`deny` and `self-only`) from reading `<profileHome>/.gemini/transcripts`. Standalone terminal runs write directly when no restrictive parent transcript policy or active launch-restricted child session is active (accepting bare `--user-export` for existing `~/.gemini/transcripts` or any safe existing directory via exact leading `~/`, local paths, or WSL UNC). `--out` continues to require literal paths without `~/` expansion and refuses `<profileHome>/.gemini/transcripts`.

```bash
# Restrict workers to their own logs while allowing reviewer roles across the cohort
agy-context transcript access --mode self-only --allow @reviewer-*

# Check active parent rules and any launch-restricted child sessions
agy-context transcript access --status

# Export a redacted summary index for an entire swarm cohort
agy-context transcript export --parent <parent-uuid> --sanitized --out ./scratch/cohort-index.md

# Export a readable Markdown snapshot (auto-creates ~/.gemini/transcripts on first approved export, never overwrites existing snapshots)
agy-context transcript export current --user-export

# Export full tool details with thinking, or redact secrets and local paths for sharing
agy-context transcript export current --user-export --level 3 --include-thinking
agy-context transcript export current --user-export --redact --redact-paths
```

Each readable snapshot writes an indexed file (`<convId>.md`, `<convId>-2.md`, `<convId>-3.md`) with bolded header metadata (including the full `Source Log` path, resolved `Workspace` path, and compact-source warning when `transcript_full.jsonl` is absent), streams contained multi-chunk brain logs (`logs/chunks/`) when primary files are missing, warns on stderr if potential secrets appear when `--redact` is off, and lists any already-written files if a multi-session export fails mid-batch.

See [Lifecycle governance](governance.md#parent-transcript-access-control) for the 5-tier precedence diagram and full access control rules.

---

## Common Workflows

Run each `agy-context transcript` command as its own call (or piped to a read-only stdin filter) rather than chaining commands with `&&` or `;`.

### Pick up where a previous session stopped

If the session ID is already known, read the closing turns directly. Run `list` only when you need to discover an unknown session ID, and run `health` only when you need session metrics.

```bash
# Read the closing turns directly when the session ID is known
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
- **Inline-safe pagination on large and batched `step` calls:** Because `step` defaults to the `9,200`-byte inline ceiling, single oversized steps stop on a line boundary with `next: --step <N> --field <F> --line-start <M>`, and multi-step batches pack whole steps up to `9.2 KB` and emit `next: --step <rest>` without triggering Antigravity's `~10 KiB` stdout spillover. When you need a full dump larger than `9.2 KB`, pass `--max-chars <N>`, `--full` with a read-only pipe (`| rg` / `| head`), or `--out <path>` (up to `512 KB`).
- **Automatic `--id` binding inside vs. outside Antigravity:** Inside an Antigravity session, `PreToolUse` fills in `--id <callerConvId>` for session-specific reads in open and self-only modes when the target is omitted or `current`. In a standalone external terminal (outside `PreToolUse`), pass an explicit conversation UUID whenever two or more sessions were active within the last five minutes and both `ANTIGRAVITY_CONVERSATION_ID` and `GEMINI_CONVERSATION_ID` are unset (`agy-context` checks `ANTIGRAVITY_CONVERSATION_ID` first, falls back to `GEMINI_CONVERSATION_ID`, and fails closed if they conflict).

---

## Architecture Invariants and Module Boundary

The Transcript CLI enforces eight design invariants across every subcommand (verified by `tests/test-transcript-architecture.mjs`):

1. **Universal `9,200`-byte inline ceiling:** `read`, `query`, `query --summary`, `step` (single and batch, Markdown and JSON), `analyze`, and `export --sanitized` stay at or below `9,200` UTF-8 bytes by default so stdout stays beneath Antigravity's `~10 KiB` spillover cutoff. Deep opt-in (`--full`, `--max-chars`, or `--out`) expands up to `512 KB`.
2. **Zero bare `--full` advertising:** CLI help and generated clamp or truncation footers direct callers to inline cursors (`--line-start`, `--step`, `--start`/`--end`, `--offset`), `--out <path>`, or piped `--full | rg/head/tail` rather than bare `--full`.
3. **Uniform thinking exclusion by default:** `read`, `query` (both rendered output and pattern matching), `step --field all`, `analyze`, and `export --sanitized` omit model thinking blocks unless `--include-thinking` or `--field thinking` is passed.
4. **Match-centered `query "<pattern>" --summary` with 1-to-1 `[L#]` parity:** Pattern summaries show the first matching line with its exact `step --field content` line number and `(+K more)` count, hydrate `truncated_fields` automatically in `auto` mode, and pack plain timeline summaries tightly (`80` content chars and `130` tool chars, fitting 60+ steps per `9.2 KB` page).
5. **Line-aware `step` continuation and greedy batch packing:** Oversized multi-line fields stop on newline boundaries with `baseStart`-anchored `next: --step <N> --field <F> --line-start <M>` cursors (falling back to byte clamping without bogus `--line-start` hints on oversized single lines), batches pack whole steps greedily with `next: --step <rest>`, and recorded upstream spillover previews prepend `[Upstream note: ...]` above Markdown content.
6. **Fail-closed `analyze` diagnostics:** `analyze --help` lists raw record types (`USER_INPUT|PLANNER_RESPONSE|GENERIC|SYSTEM_MESSAGE`) and regex performance guidance; disallowed interpolation, unterminated strings, and `#` comments return explicit errors; oversized output reports exact byte counts past `9,200` bytes; and timeouts suggest pre-filtering or `query`.
7. **Self-sufficient help and strict CLI parsing:** All help topics fit within `105` columns, `transcript --help` exposes key `query`/`step`/`analyze` flags, `step --start <N> --end <M> <uuid>` binds the trailing UUID to `--id`, and `read --start`/`--end` fails closed unless `--outline` or `--summary` is set.
8. **Clean module boundary for future extraction:** Transcript CLI code (`bin/agy-context.mjs` transcript subcommands plus `lib/transcript-core.mjs`, `lib/access-policy.mjs`, `lib/path-guards.mjs`, and `lib/backoff.mjs`) stays isolated from hook and installer modules (`scripts/hook/*` and `scripts/install-register.mjs`), importing only Node built-ins, sibling `lib/` helpers, and shared path/RTK helpers (`scripts/state-dir.mjs` and `scripts/provision-rtk.mjs`).

Before cutting a release, verify live end-to-end transcript audits maintain zero stdout spills, zero bare `--full` invocations, zero hook denials, and compact inline byte delivery.

---

## Related Documentation

- **[CLI and hook reference](tools.md):** Complete flag tables, defaults, aliases, and JSON output schemas for every `agy-context` subcommand.
- **[Lifecycle governance](governance.md):** `PreToolUse` hook rules, task backoff curves, spillover policies, and parent transcript access controls.
- **[Architecture and internals](architecture.md):** Single-pass streaming internals, modular `scripts/hook/` dispatch, and single-use capability grant verification.
