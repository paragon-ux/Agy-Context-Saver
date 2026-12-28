# Reading & Step Extraction (`read`, `step`)

Use this page to read recent human-readable turns (`read`) or pull exact full records, individual tool calls (`N#C`), and line slices from `transcript_full.jsonl` (`step`).

## 1. `agy-context transcript read`

Streams recent conversation turns in Markdown (default `9,200` B inline ceiling with `nextCursor` hints) or delegates to `query --summary --include-tools` with `--outline`.

```bash
agy-context transcript read [<id>] [--id <conv>] [--mode compact|full] [--last-turns N] [--offset N] [--limit N] [--outline] [--include-thinking] [--full] [--max-chars N] [--out <path>] [--json] [--file <path>]
```

| Flag | Behavior |
| --- | --- |
| `--last-turns N`, `--offset N`, `--limit N` | Page recent turns cleanly without dumping the entire conversation. |
| `--outline` + `--start N --end M` | Bound large outlines cleanly; passing `--start`/`--end` to `read` requires `--outline` or `--summary`. |
| `--mode compact\|full` | Select compact or full JSONL source. |
| Compaction badges | `CHECKPOINT` headers are badged `[auto-compact]` or `[manual /compact]` in Markdown (`compactionKind` in JSON). |

* Avoid bare `--full` without a pipe or `--out`, and avoid full-session `--include-thinking`. Search existing exports with `rg` instead of re-reading them.

## 2. `agy-context transcript step`

Loads full step records from `transcript_full.jsonl` by default for single steps, specific tool calls, or batches/ranges.

```bash
agy-context transcript step (<spec> | --step <spec> | --start N --end M) [--call C] [--id <conv>] [--field content|thinking|tool_calls|tool_args|tool_args:Key|all] [--head N] [--tail N] [--line-start N] [--line-end N] [--include-thinking] [--full] [--max-chars N] [--out <path>] [--json] [--file <path>]
```

| Selector / Flag | Behavior |
| --- | --- |
| `<spec>` / `--step <spec>` | Accepts single step (`42`), single tool call (`494#7` or `--call 7`, defaulting `--field` to `tool_args`), comma batches (`2,8,14`, `494#7,503#2`), or ranges (`2-10`, `2..10`, `--start 2 --end 10`). |
| `--field ...` | Select `content`, `thinking`, `tool_calls`, `tool_args`, `tool_args:<Key>`, or `all`. `--field all` omits thinking unless `--include-thinking` is passed (`--field thinking` always works directly). |
| `--head N`, `--tail N`, `--line-start N --line-end N` | Extract a targeted line window (for example `step 42 --field tool_args:Content --line-start 174 --line-end 230`). |
| `--json` shape | `--field all` emits `step` (`steps[].step` in batch mode); field projections emit `data` (`steps[].data` in batch mode). |

## Limits and Gotchas

* Inline stdout (including inline `--max-chars` and direct TTY `--full`) caps at `9,200` bytes; piped `--full` or `--out <path>` (optionally with `--max-chars <N>`) raises the ceiling to `512 KB`.
* Oversized fields emit line-aware `next: --line-start <N>` continuation hints; batches use greedy whole-step packing (`next: --step <rest> (step M is ~X.X KB)`).
* Batched inline `--field tool_calls` Markdown prints compact 1-line-per-call JSON (single-step and `--full` remain pretty-printed).
* When a `GENERIC` or `TOOL_RESULT` step contains a recorded spillover preview or hook rewrite banner, `step --json` sets `upstreamTruncated: true` / `hookRewritten: true` in metadata (without injecting a Markdown banner).

## See Also

* [Searching & Outlines (`query`)](transcript-query.md)
* [Structured Analysis & DB Fallback (`analyze`, SQLite)](transcript-analyze-db.md)
* [Transcript CLI Rules & Anti-Truncation](transcript-cli-rules.md)
* [Wiki Home](../SKILL.md)
