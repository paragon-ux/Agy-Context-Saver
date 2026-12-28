# `agy-context transcript query`

Use this page to search transcripts by regex or substring, filter by role or errors, inspect compact session outlines, or list tool calls.

## Command and Aliases

```bash
agy-context transcript query [<pattern>] [<id>] [--id <conv>] [--query <regex>] [--roles csv] [--mode auto|compact|full] [--start N] [--end N] [--last-turns N] [--limit N] [--summary] [--include-tools] [--full-args] [--field content|thinking|tool_calls|tool_args|tool_args:Key|all] [--include-thinking] [--full] [--max-chars N] [--out <path>] [--json] [--file <path>]
```

| Alias | Default Mapping | Default Step Cap (Inline / Deep) |
| --- | --- | --- |
| `grep`, `search`, `find` | `query` with `--include-tools` enabled (does not enable `--summary`) | `25` inline (`100` with `--summary`) / `500` with piped `--full` or `--full --out` |
| `tools` | `query --roles assistant --field tool_args --include-tools` | `500` inline / `2,000` piped `--full` or `--out` |
| `outline`, `summary` | `query --summary --include-tools` | `500` inline / `2,000` piped `--full` or `--out` |

## Choose the Right Subcommand

| Goal | Command |
| --- | --- |
| Find an unidentified session | `list "<pattern>" --top-level [--opening]` |
| Audit metrics, step range, compactions, or errors | `health <id>` |
| Overview, timeline, or regex text discovery | `query --summary` (without bare `--full`) |
| Tail discovery without knowing step bounds | `query --id <uuid> --summary --last-turns 1` |
| Structured counts, projections, and joins | `analyze <id> --jq '<expr>'` |
| Exact known step index or field slice | `step <N\|N#C> --field ...` |
| Recent human-readable dialogue | `read --last-turns N` |

## Key Flags and Output Markers

| Flag / Marker | Behavior |
| --- | --- |
| `--roles <csv>` | Filter by `user`, `assistant`, `subagent`, `tool`, `generic`, `system`, `checkpoint`, `error`, or `all`. |
| `--roles error` | Matches `status: "ERROR"`, nonzero `exit_code`, nonzero exit headers (including spilled previews and `SYSTEM_MESSAGE` background task failures), `Encountered error in step/tool execution:` (`detectedError: true` in non-summary JSON), and masked exit-0 shell stderr paired with `|| true`, `|| :`, `; true`, or `2>&1` pipes. |
| `[MASKED-ERROR]` | Marks masked exit-0 shell failures (`maskedError: true` in JSON while keeping `status` truthful) and anchors `[L#]` on the stderr line in `--summary`. |
| `[hook-rewritten]` | Marks steps whose tool arguments were rewritten by `PreToolUse` (`hookRewritten: true` in JSON). |
| `[auto-compact]` / `[manual /compact]` | Badges `CHECKPOINT` steps in Markdown (`compactionKind: "auto" \| "manual"` in `--json`). |
| `[prev tool: Step P#idx toolName (hint)]` | Points from `GENERIC` errors back to the exact triggering assistant tool call for `step P#idx`. |
| `(NL)` and `[L#] (+K more: L#...)` | Shown on pattern hits in `--summary` with centered `[tools: ...]` previews; feed `[L#]` into `step --line-start/--line-end`. |
| `--mode auto\|compact\|full` | `auto` (default) scans compact logs and dereferences `truncated_fields` from `transcript_full.jsonl` automatically. |
| `--summary` | Compacts dates to `date=YYYY-MM-DD UTC`, collapses duplicate tools `(xN)`, strips boilerplate to `[task-<N> exit <C>]` and `[spill: steps/<N>]`, and emits compact `{ step_index, type, role, created_at, status, summary }` items with `--json`. |

## Limits and Gotchas

* Inline output (including inline `--max-chars` and direct TTY `--full`) caps at `9,200` bytes; plain `query` (`grep`, `search`, `find`) defaults to `25` steps and `--summary` defaults to `100` steps.
* `--out <path>` alone raises the byte ceiling to `512 KB` while keeping the `25`-step (or `100`-step `--summary`) default unless `--full`, `--limit`, or `--start`/`--end` is passed; piped `--full` or `--full --out` raises defaults to `512 KB` and `500` steps.
* `--summary` and `outline` keep lines compact and summarize large file-body tool args unless `--full-args` is also passed.
* Pass `--` before patterns starting with `-` (for example `query -- "--steps" <id>`).
* Combine related topic terms into one regex, check returned counts, cursors, duplicate `step_index` collapse notices, and out-of-range diagnostics before assuming completeness.

## See Also

* [Transcript CLI Rules & Anti-Truncation](transcript-cli-rules.md)
* [Reading & Step Extraction (`read`, `step`)](transcript-read-step.md)
* [Discovery & Health (`list`, `health`)](transcript-discover.md)
* [Wiki Home](../SKILL.md)
