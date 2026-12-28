# Transcript Discovery & Health (`list`, `health`)

Use this page to find unidentified conversations across Antigravity brain roots or audit turn counts, tokens, timing, compactions, errors, and parent cohorts.

## 1. `agy-context transcript list` (Alias: `ls`)

Lists and searches recent conversations newest-first across `~/.gemini/antigravity/brain`, `~/.gemini/antigravity-cli/brain`, and `~/.gemini/antigravity-ide/brain`.

```bash
agy-context transcript list [<pattern>] [--query <regex>] [--id-prefix <hex>] [--opening] [--kind top-level|subagent|swarm|all] [--top-level] [--has-children] [--limit N] [--parent <uuid>] [--lineage] [--preview] [--json]
```

| Flag | Behavior |
| --- | --- |
| `<pattern>` / `--query <regex>` | Cross-session text or regex search; add `--opening` to match only opening prompts/briefs regardless of `step_index`. |
| `--id-prefix <hex>` | Prefix lookup by leading conversation UUID hex characters. |
| `--kind ...` / `--top-level` | Filter by `top-level`, `subagent`, `swarm`, or `all` (`--top-level` is shorthand for `--kind top-level`). |
| `--parent <uuid>`, `--has-children`, `--lineage` | Inspect child sessions and lineage trees (bare positional UUIDs are rejected; pass explicit `--parent <uuid>` or `--query <uuid>`). |
| `--preview`, `--json` | Include prompt previews; `--json` reports scan counts (`totalDiscovered`, `candidateCount`, `scannedCount`, `stoppedEarly`) when extended filters are active. |

## 2. `agy-context transcript health` (Aliases: `stats`, `info`)

Audits a single session, comma-separated/repeatable `--id` list, or an entire parent cohort via `--parent <uuid|current>`.

```bash
agy-context transcript health [<id[,id...]>] [--id <conv[,conv...]>] [--parent <uuid|current>] [--json] [--file <path>]
```

| Metric Group | Reported Fields |
| --- | --- |
| Structure & steps | Turn counts, step counts, `firstStepIndex..lastStepIndex`, plus `stepGapCount` and `duplicateStepCount` when present; raw size, RTK status, busy-polling events. |
| Compactions | `checkpointCount`/`checkpointSteps`, plus sparse single-session `compactions[]` classifying `auto` vs. `manual` `/compact` with timestamps and before/after context token transitions. |
| Tokens, model & timing | `totalInputTokens`, `totalOutputTokens`, `totalCacheReadTokens`, `tokenStepCount`, `lastContextTokens`, `peakContextTokens`, `lastModel`, `elapsedSec`, `idleSec` (omitted when absent). |
| Errors & background tasks | Structured `errorCount`/`errorSteps`, masked exit-0 `maskedErrorCount`/`maskedErrorSteps`, and `backgroundTaskCount`/`failedBackgroundTaskCount`. |

## Large Cohort Behavior (`--parent <uuid|current>`)

* Uniform canonical cohorts hoist top-level `brainDir` (omitting per-session `filePath`), roll up cohort token totals in top-level `totals`, omit per-child step/compaction arrays and single-session-only token fields, keep per-child `lastContextTokens`, `idleSec`, and `lastModel`, and render `| Ctx | Idle |` columns in Markdown.
* Markdown `list` output clamps to `~9.2 KB` inline; large `--parent` `list` or `health` JSON cohorts can still exceed `10 KiB`.
* For active-worker polling in large cohorts, pass `--id <u1>,<u2> --json` or pipe `--parent --json` to `jq` (for example `jq -c '{total, items: [.conversations[:20][] | {id: .conversationId, steps: .stepCount}]}'` on `list`, or project `.sessions` + `.totals` on `health`).

## See Also

* [Searching & Outlines (`query`)](transcript-query.md)
* [Transcript CLI Rules & Anti-Truncation](transcript-cli-rules.md)
* [Tasks, Watchdogs & Timers](tasks-and-timers.md)
* [Wiki Home](../SKILL.md)
