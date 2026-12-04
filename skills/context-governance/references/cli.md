# `agy-context` CLI Reference

Run `agy-context` via `run_command` (`~/.gemini/antigravity/bin/agy-context`). Invoke `agy-context transcript ...` without `&&`, `||`, `;`, write redirects, or subshells. To avoid `run_command`'s `~10 KiB` middle-truncation: (1) pipe through stdin-only read-only filters (`| rg`, `| grep`, `| head`, `| tail`, `| jq`, `| wc`, `| cut`, `| sort`, `| uniq`, `| tr`, plus `2>/dev/null`) to keep batch queries `< 10 KiB` inline with zero spillover; (2) if a `10-45 KiB` command spills to `.system_generated/steps/<step>/output.txt`, inspect `output.txt` directly with `read_file` (omitted bounds when `<= 800` lines and `<= 45 KiB`, or `<= 800`-line slices above that); and (3) reserve `--out <path>` (prints `lineCount` and `bytesWritten`) mainly for `> 45 KiB` extractions.

ACS limits compact output to 9.2 KB by default and step output to 45 KB. `--full` raises the ceiling to 512 KB. Antigravity can still truncate `run_command` stdout around 10 KiB, including `--full` output.

Filters such as `| rg` and `| wc` only see emitted stdout. `| rg` can drop the ACS truncation footer. For complete coverage, retrieve bounded ranges with `--full` and verify the returned steps against expected counts. Use `| tail -n +A | head -n N` to retain N emitted lines starting at A.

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

For large transcripts, bound the outline with `read --outline --start N --end M --full` or select records with `query --roles error`. Avoid full-session `--outline --include-tools --full` exports and full-session `--include-thinking`. Search existing exports with `rg` to read only the relevant sections.

## 3. `agy-context transcript query` (aliases: `grep`, `search`, `find`, `tools`, `outline`, `summary`)
Searches conversation transcripts by regex or substring with automatic dereferencing of truncated fields, role filtering (`user`, `assistant`, `subagent`, `tool`, `generic`, `system`, `error`, `all`), and `--full-args` / `--field` projection. Default inline outputs stay within ~`9.2 KB` (with `--summary` defaulting to `100` steps, `date=YYYY-MM-DD UTC` header compaction, duplicate tool collapse `(xN)`, boilerplate stripping with `[spill: steps/<N>]`, and compact `{ step_index, type, role, created_at, status, summary }` items on `--summary`/`outline --json`); `--full` uses a `512 KB` ceiling and defaults to `500` steps. `--out` uses the same byte ceiling and `--max-chars` sets a specific ceiling (keeping `--summary`/`outline` lines compact and `LARGE_BODY_ARG_KEYS` summarized unless `--full-args` is also passed). The `tools` alias defaults to `--roles assistant --field tool_args --include-tools`, and `outline` / `summary` map to `query --summary --include-tools`. These aliases and `read --outline` default to 500 steps, or 2,000 with `--full` or `--out`.
- **Recommended batched forensic workflow**:
  1. **Cohort discovery & metrics**: `agy-context transcript list --parent <uuid> --lineage` and `agy-context transcript health --parent <uuid> --json` (or `--id <u1,u2,...> --json`)
  2. **Batched `--full` audit (one parallel turn across sessions)**: Use `agy-context transcript outline --id <conv> --roles error --start N --end M --full` for a bounded step range. If a command spills, read `output.txt` with `read_file` or pass `--full --out <path>` for larger extractions. Use the exported `lineCount` and `bytesWritten` to plan bounded reads.
  3. **Targeted step extraction (only when specific truncated outputs remain)**: `agy-context transcript step <N,M,K|N..M> --id <conv> --field content --full` (batch-extract specific step outputs without 1-by-1 `--step <N>` loops)
```bash
agy-context transcript query [<pattern>] [<id>] [--id <conv>] [--query <regex>] [--roles csv] [--mode auto|compact|full] [--start N] [--end N] [--last-turns N] [--limit N] [--summary] [--include-tools] [--full-args] [--field content|thinking|tool_calls|tool_args|tool_args:Key|all] [--include-thinking] [--full] [--max-chars N] [--out <path>] [--json] [--file <path>]
```

## 4. `agy-context transcript step`
Loads full step records from `transcript_full.jsonl` for one step or a batch/range (`2,8,14`, `2-10`, `2..10`, or `--start 2 --end 10`). Use `step 42 --field tool_args:Content --full --line-start 174 --line-end 230` to extract a targeted string slice. `--full` uses the 512 KB ceiling. With `--json`, `--field all` emits `step` (`steps[].step` in batch mode), while field projections emit `data` (`steps[].data` in batch mode).
```bash
agy-context transcript step (<spec> | --step <spec> | --start N --end M) [--id <conv>] [--field content|thinking|tool_calls|tool_args|tool_args:Key|all] [--head N] [--tail N] [--line-start N] [--line-end N] [--full] [--max-chars N] [--out <path>] [--json] [--file <path>]
```

## 5. `agy-context transcript list` (alias: `ls`)
Lists recent conversations across Antigravity's brain roots (`~/.gemini/antigravity/brain`, `~/.gemini/antigravity-cli/brain`, `~/.gemini/antigravity-ide/brain`) sorted by modification time, with optional `--parent <uuid>` filtering and `--lineage` metadata.
```bash
agy-context transcript list [--limit N] [--parent <uuid>] [--lineage] [--json]
```

Large `list` or `health` cohorts can still exceed the inline limit. Project the fields you need, filter sessions, or slice the array with `jq`. For example, pipe `list --parent <uuid> --json` to `jq -c '{total, items: [.conversations[:20][] | {id: .conversationId, steps: .stepCount}]}'`. For `health`, project from `.sessions` and retain `.totals` if needed. Printing every full object on its own line keeps the same data and can still spill.

## 6. `agy-context transcript export` (alias: `dump`)
Exports a sanitized conversation transcript summary (`--sanitized` is required to redact tool payload bodies and secrets for safe sharing or restricted child review), keeping stdout within ~`9.2 KB` inline unless `--full` or `--out`/`--output <path>` unlocks the `512 KB` deep tier (`--max-chars` overrides up to `524,288` bytes).
```bash
agy-context transcript export [<id>] [--id <conv[,conv...]>] [--parent <id>] --sanitized [--start N] [--end N] [--limit N] [--full] [--max-chars N] [--out|--output <path>] [--file <path>] [--json]
```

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
