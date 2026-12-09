# `agy-context` CLI Reference

Run `agy-context` via `run_command` (`~/.gemini/antigravity/bin/agy-context`). Invoke `agy-context transcript ...` without `&&`, `||`, `;`, write redirects, or subshells. To avoid `run_command`'s `~10 KiB` middle-truncation: (1) pipe through stdin-only read-only filters (`| rg`, `| grep`, `| head`, `| tail`, `| jq`, `| wc`, `| cut`, `| sort`, `| uniq`, `| tr`, plus `2>/dev/null`) to keep batch queries `< 10 KiB` inline with zero spillover; (2) if a `10-45 KiB` command spills to `.system_generated/steps/<step>/output.txt`, inspect `output.txt` directly with `read_file` (omitted bounds when `<= 800` lines and `<= 45 KiB`, or `<= 800`-line slices above that); and (3) reserve `--out <path>` (prints `lineCount` and `bytesWritten`) mainly for `> 45 KiB` extractions.

ACS limits default inline output across `read`, `query`, `outline`, `tools`, `step`, and `export --sanitized` to 9.2 KB so stdout stays below Antigravity's ~10 KiB spillover cutoff. `--full`, `--max-chars <N>`, and `--out <path>` raise the ceiling up to 512 KB, while Antigravity can still spill unfiltered `run_command` stdout around 10 KiB. Default Markdown omits JSON indentation overhead; reserve `--json` for `list`/`health`, `| jq` projections, or structured field checks.

Filters such as `| rg` and `| wc` only see emitted stdout, and `| rg` can hide the ACS clamp footer. Verify returned step counts and `nextCursor` bounds before treating a filtered result as complete, and use `| tail -n +A | head -n N` to slice emitted lines.

## 1. `agy-context transcript health` (aliases: `stats`, `info`)
Checks turn counts, step counts, raw transcript size, RTK status, and busy-polling events for a single session, comma-separated/repeatable `--id` list, or an entire parent cohort via `--parent <uuid|current>`.
```bash
agy-context transcript health [<id[,id...]>] [--id <conv[,conv...]>] [--parent <uuid|current>] [--json] [--file <path>]
```

## 2. `agy-context transcript read`
Streams recent conversation turns in Markdown (default ~`9.2 KB` inline ceiling with `nextCursor` hints), delegates to `query --summary --include-tools` when `--outline` is passed, or opts into the `512 KB` deep tier via `--full`/`--out`.
```bash
agy-context transcript read [<id>] [--id <conv>] [--mode compact|full] [--last-turns N] [--offset N] [--limit N] [--outline] [--include-thinking] [--full] [--max-chars N] [--out <path>] [--json] [--file <path>]
```

For large transcripts, bound the outline with `read --outline --start N --end M` (`--start`/`--end` on `read` requires `--outline` or `--summary`; use `--offset`/`--limit` for turn paging) or select records with `query --roles error`. Avoid bare `--full` without a pipe or `--out` and avoid full-session `--include-thinking`. Search existing exports with `rg` to read only the relevant sections.

## 3. `agy-context transcript query` (aliases: `grep`, `search`, `find`, `tools`, `outline`, `summary`)
Searches conversation transcripts by regex or substring with automatic dereferencing of truncated fields, role filtering (`user`, `assistant`, `subagent`, `tool`, `generic`, `system`, `error`, `all`), and `--full-args` / `--field` projection. Default inline outputs stay within ~`9.2 KB` (with `--summary` defaulting to `100` steps, `date=YYYY-MM-DD UTC` header compaction, duplicate tool collapse `(xN)`, boilerplate stripping with `[spill: steps/<N>]`, match-centered `[L#] ... (+K more)` lines and centered `[tools: ...]` previews when a `<pattern>` is supplied, and compact `{ step_index, type, role, created_at, status, summary }` items on `--summary`/`outline --json`); `--full` uses a `512 KB` ceiling and defaults to `500` steps. `--out` uses the same byte ceiling and `--max-chars` sets a specific ceiling (keeping `--summary`/`outline` lines compact and `LARGE_BODY_ARG_KEYS` summarized unless `--full-args` is also passed). The `tools` alias defaults to `--roles assistant --field tool_args --include-tools`, and `outline` / `summary` map to `query --summary --include-tools`. These aliases and `read --outline` default to 500 steps, or 2,000 with `--full` or `--out`.
- **Choose by task:** Start with inline `query --summary` (without `--full`) for session overviews and text discovery, use `analyze` for bounded structured filters, projections, counts, and joins, use `step --field` (`--head`/`--tail`/`--line-start`) for known indices/fields, and use `read --last-turns` for recent dialogue. Use `list` only to discover sessions and `health` only for metrics. Avoid bare `--full` without a pipe or `--out` (stdout spills above ~10 KiB); check counts, cursors, and upstream truncation.
- `--roles error` matches `status: "ERROR"` records and recognized nonzero exit headers (emitting `detectedError: true` in non-summary `query --json` and `step --json`). Commands masked by `2>&1 || true` exit `0` and require targeted text queries.
```bash
agy-context transcript query [<pattern>] [<id>] [--id <conv>] [--query <regex>] [--roles csv] [--mode auto|compact|full] [--start N] [--end N] [--last-turns N] [--limit N] [--summary] [--include-tools] [--full-args] [--field content|thinking|tool_calls|tool_args|tool_args:Key|all] [--include-thinking] [--full] [--max-chars N] [--out <path>] [--json] [--file <path>]
```

## 4. `agy-context transcript step`
Loads full step records from `transcript_full.jsonl` for one step or a batch/range (`2,8,14`, `2-10`, `2..10`, or `--start 2 --end 10`), defaulting to the `9.2 KB` inline ceiling with line-aware `next: --line-start <N>` continuation on oversized fields and greedy whole-step batch packing (`next: --step <rest>`). `--field all` omits thinking blocks unless `--include-thinking` is passed (`--field thinking` always works directly). Use `step 42 --field tool_args:Content --line-start 174 --line-end 230` to extract a targeted string slice, or pass `--max-chars <N>`, `--full` (piped or to `--out`), or `--out <path>` up to `512 KB` for larger payloads. With `--json`, `--field all` emits `step` (`steps[].step` in batch mode), while field projections emit `data` (`steps[].data` in batch mode). When a `GENERIC` or `TOOL_RESULT` step contains a recorded Antigravity spillover preview, `step` prepends an `[Upstream note: ...]` banner above `all`/`content` Markdown and sets `upstreamTruncated: true` in `--json` because omitted source bytes cannot be reconstructed by re-fetching or re-slicing that step.
```bash
agy-context transcript step (<spec> | --step <spec> | --start N --end M) [--id <conv>] [--field content|thinking|tool_calls|tool_args|tool_args:Key|all] [--head N] [--tail N] [--line-start N] [--line-end N] [--include-thinking] [--full] [--max-chars N] [--out <path>] [--json] [--file <path>]
```

## 4b. `agy-context transcript analyze`
Use for structured filtering, projection, counting, and joins when one local computation is cheaper than fetching many steps. Requires an authorized in-session request and trusted jq 1.7/1.8; no external pipes, redirects, output files, or `\(...)` string interpolation (use `+` and `tostring`; quoted search strings such as `\\(` or `#` are allowed). Because `jq` recompiles regexes on every `test()`/`match()`/`scan()` call, pre-filter records with `select((.content // "") | test(...))` before `split("\n")[] | select(test(...))`, or use `query` for regex text discovery. Input is an array of normalized physical records (`fileOrdinal`, `step_index` possibly null or duplicate, `type` (`USER_INPUT`, `PLANNER_RESPONSE`, `GENERIC`, `SYSTEM_MESSAGE`), `status`, optional `source`, `created_at`, `content`, `tool_calls`, `truncated_fields`, `upstreamTruncated`, `detectedError`; guard optional fields with `// []`, `// ""`, or `?`). Top-level thinking is omitted; results are not sanitized. Success JSON returns `source`, `records`, `incompleteTrailingRecordOmitted`, and `results` (array of filter outputs). Source and normalized input are capped at 16 MiB each; complete output enforces a hard 9,200-byte error (no truncation; reports exact oversized byte count up to 65,536 bytes; omit raw `content`/`tool_calls` arrays and use `step` for full payloads); filter timeout is 5 s. Count records vs. unique steps explicitly. Project fewer fields or counts on output limits, simplify invalid or slow filters, and use bounded authorized queries or projected step fields if jq is unavailable. Stop on authorization, integrity, or unknown source failures without retrying or reading raw logs.
```bash
agy-context transcript analyze current --jq 'length'
agy-context transcript analyze <id> --jq '[.[] | select(.status=="ERROR" or .detectedError==true) | {fileOrdinal,step_index}]'
```
For cmd.exe or shell quoting ambiguity, replace `--jq '<expr>'` with `--jq64 <unpadded-base64url-encoded-UTF8-expression>`; both forms require the same hook authorization.

## 5. `agy-context transcript list` (alias: `ls`)
Lists recent conversations across Antigravity's brain roots (`~/.gemini/antigravity/brain`, `~/.gemini/antigravity-cli/brain`, `~/.gemini/antigravity-ide/brain`) sorted by modification time, with optional `--parent <uuid>` filtering and `--lineage` metadata.
```bash
agy-context transcript list [--limit N] [--parent <uuid>] [--lineage] [--json]
```

Large `list` or `health` cohorts can still exceed the inline limit. Project the fields you need, filter sessions, or slice the array with `jq`. For example, pipe `list --parent <uuid> --json` to `jq -c '{total, items: [.conversations[:20][] | {id: .conversationId, steps: .stepCount}]}'`. For `health`, project from `.sessions` and retain `.totals` if needed. Printing every full object on its own line keeps the same data and can still spill.

## 6. `agy-context transcript export` (alias: `dump`)
Exports either a sanitized summary index (`--sanitized`, keeping stdout within ~`9.2 KB` inline unless `--full` or literal `--out`/`--output <path>` unlocks `512 KB`; `--out` refuses `~/.gemini/transcripts`) or a user-only human-readable Markdown archive (`--user-export [dir]`, writing non-overwriting `0600` indexed `<convId>[-N].md` files via `linkSync` with `--level 1|2|3` defaulting to `2`, independent `--include-thinking`, and opt-in `--redact` and `--redact-paths`; mutually exclusive with `--sanitized`, `--out`, `--full`, `--max-chars`). Level `1` (`Conversation`) keeps user requests (with `<ADDITIONAL_METADATA>` and `<USER_SETTINGS_CHANGE>` stripped and `<USER_REQUEST>` unwrapped outside fenced code blocks), assistant prose, and subagent responses while omitting system messages, checkpoints, tool calls, tool outputs, and empty steps (subagent transcripts drop their initial task brief at Level 1). Level `2` (`Context`, default) adds `SYSTEM_MESSAGE` (stripping the host preamble and outer XML tags), `CHECKPOINT`, any error-marked step, and compact `Tool Activity` (`name` plus scrubbed `toolSummary` or safe allowlisted metadata hints). Level `3` (`Full`) preserves all step types (including unknown future step types), structured fenced JSON tool call blocks (`**Tool:**` + dynamic JSON fence), raw XML wrappers, and tool outputs wrapped in dynamic outer code fences. All three levels preserve layout, strip host timestamp headers before fencing, place `**Error:**` outside fences, scrub base64 payloads, balance CommonMark code fences and HTML comments, emit bolded header metadata with full `Source Log` and resolved `Workspace` paths (plus a compact-source warning when `transcript_full.jsonl` is absent), support contained multi-chunk `logs/chunks/` fallback when primary files are missing, warn on stderr when potential secrets appear without `--redact`, list already-written files on partial-batch failure, and report `level`, `levelName`, and `omittedSteps` in receipts and footers (`--limit N` counts retained steps). In chat, `--user-export` is locked to `<profileHome>/.gemini/transcripts` (auto-created `0700` strictly after grant approval and source validation, rejecting world-writable directories) with `<brainDir>` containment on `--file`; `PreToolUse` pre-validates flags, ranges, targets, and destinations before prompting via `force_ask` (binding effective options including `--redact`/`--redact-paths` via `requestDigest`), hard-denies child/subagent/swarm/unverified sessions plus direct agent mutations to `~/.gemini/transcripts`, and blocks restricted child sessions (`deny`/`self-only`) from reading `~/.gemini/transcripts`. Standalone terminal runs auto-initialize `~/.gemini/transcripts` and accept any safe already-existing custom directory via exact leading `~/`, local paths, or WSL UNC. Only invoke `--user-export` when the user explicitly requests it.
```bash
agy-context transcript export [<id>] [--id <conv[,conv...]>] [--parent <id>] --sanitized [--start N] [--end N] [--limit N] [--full] [--max-chars N] [--out|--output <path>] [--file <path>] [--json]
agy-context transcript export [<id>] [--id <conv[,conv...]>] [--parent <id>] --user-export [dir] [--level 1|2|3] [--include-thinking] [--redact] [--redact-paths] [--start N] [--end N] [--limit N] [--file <path>] [--json]
```

| User request | Flag | Notes |
| --- | --- | --- |
| "Export just our conversation" | `--level 1` | Dialogue only; omits `SYSTEM_MESSAGE` (drops subagent task briefs) |
| "Export this session" / handoff | `--level 2` *(default)* | Dialogue, system messages, checkpoints, errors, and compact tool activity |
| "Export everything, including tool results" | `--level 3` | Complete transcript with full tool arguments, fenced tool outputs, and raw XML |

## 7. `agy-context transcript access` (alias: `policy`)
Controls parent transcript access policies for child subagents and `/swarm` workers.
```bash
agy-context transcript access [status|off|on|reset|self-only] [--status | --off (--deny-children) | --on (--reset) | --self-only | --mode <open|allowlist|self-only|deny> | --allow <id,@roster*...> | --deny <id,@roster*...> | --ttl <sec>] [--json]
```
- **First-line launch directives**: Place `[agy-transcript-access: deny]`, `[agy-transcript-access: self-only]`, or `[agy-transcript-access: allow]` on the first non-empty line of a `define_subagent` `SystemPrompt`, `invoke_subagent` `Prompt`, or `/swarm` worker `brief` (later lines and code blocks are ignored).
- **5-tier precedence**: `1. Policy Owner` -> `2. Explicit CLI --deny` -> `3. Explicit CLI --allow` (supports `@roster*` prefix globs such as `@reviewer-*`) -> `4. First-Line Launch Directive` -> `5. Cohort Default Mode`.
- **Stale-lock protection & immutable Tier 4 disclosure**: Parent CLI policies (`policies[ownerId]`) expire after a 1-hour default TTL (`--on`/`--reset` clears only parent overrides while immutable Tier 4 `deny`/`self-only` launch directives remain enforced), Step 0 `USER_INPUT` top-level user sessions bypass child locks automatically, Step 0/1 `sender=<parentConvId>` binds child agents to their parent policy, and both `agy-context transcript access --status` and `agy-context status` disclose active `launchRestrictions` alongside the parent CLI policy. Restricted children must not retry blocked transcript commands (5 denials trip `force_ask`).

## 8. `agy-context status`, `setup`, `uninstall` & `restore-backups`
Audits, synchronizes, removes, or restores backups for the plugin link, single global `PreToolUse` hook, CLI shims, RTK (`>= 1.1.0`), and `Transcript Access Policy` (run `uninstall` or `restore-backups` only when explicitly requested by the user; reload Antigravity Desktop IDE or start a new session after `setup` or `uninstall` so hook registrations update cleanly).
```bash
agy-context status [--json]
agy-context setup [--check] [--allow-degraded]
agy-context uninstall [--restore-backups]
agy-context restore-backups
```
