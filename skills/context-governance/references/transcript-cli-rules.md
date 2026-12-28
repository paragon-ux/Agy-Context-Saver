# Transcript CLI Rules & Anti-Truncation Paths

Use this page for command-shape rules, allowed read-only pipes, inline vs. deep output ceilings, and avoiding `run_command` stdout truncation across all `agy-context transcript` subcommands.

## Command Shape and Stdin Filters

Run `agy-context` via `run_command` (`~/.gemini/antigravity/bin/agy-context`) as a single unchained command.

| Allowed | Forbidden |
| --- | --- |
| Single `agy-context transcript ...` command | Chaining (`&&`, `\|\|`, `;`), subshells, command substitutions, heredocs, env prefixes, wrappers, or write redirects |
| Read-only stdin pipes: `\| rg`, `\| grep`, `\| head`, `\| tail`, `\| jq`, `\| wc`, `\| cut`, `\| sort`, `\| uniq`, `\| tr`, plus `2>/dev/null` | Filters/interpreters such as `awk`, `sed`, or `node` |

## Three Anti-Truncation Paths

Antigravity's `run_command` middle-truncates stdout around `10 KiB` (spilling larger outputs to `.system_generated/steps/<step>/output.txt`). Pick the path that matches your output size:

| Output Size | Recommended Path |
| --- | --- |
| `< 10 KiB` (default) | Use default inline commands (`9,200 B` cap), or pipe batch queries through `\| rg`/`\| jq`/`\| head`/`\| tail` so filtered stdout stays `< 10 KiB` inline with zero spillover. |
| `10 to 45 KiB` spillover | Read `.system_generated/steps/<step>/output.txt` directly with `read_file` (omitted bounds when `<= 800` lines and `<= 45 KiB`, or `<= 800`-line slices above that). |
| `> 45 KiB` extraction | Pass `--out <path>` (such as `<artifact_dir>/scratch/<name>.md` or `scratch/<name>.md`), which writes up to `512 KB` and prints `lineCount` and `bytesWritten`. |

## Inline vs. Deep Output Tiers

| Tier | Ceiling | Subcommands / Triggers |
| --- | --- | --- |
| Inline default | `9,200` bytes | `read`, `query`, `outline`, `tools`, `step`, `analyze`, `export --sanitized` (includes inline `--max-chars` and direct TTY `--full`). |
| Deep tier | `512 KB` | Piped `--full` (`\| rg/head/tail/jq`) or `--out <path>` (optionally with `--max-chars <N>`). |

## Limits and Gotchas

* Default Markdown omits JSON indentation overhead; reserve `--json` for `list`/`health`, `\| jq` projections, or structured field checks.
* Filters like `\| rg` and `\| wc` only see emitted stdout, and `\| rg` can hide the ACS clamp footer. Always verify returned step counts and `nextCursor` bounds before treating a filtered result as complete.
* Use `\| tail -n +A \| head -n N` to slice emitted stdout lines cleanly.
* Command-shape rules are advisory guardrails against accidental context bloat; separate access policies govern transcript permissions.

## See Also

* [Discovery & Health (`list`, `health`)](transcript-discover.md)
* [Searching & Outlines (`query`)](transcript-query.md)
* [Reading & Step Extraction (`read`, `step`)](transcript-read-step.md)
* [File, Spillover & Config Guards](file-and-config-guards.md)
* [Wiki Home](../SKILL.md)
