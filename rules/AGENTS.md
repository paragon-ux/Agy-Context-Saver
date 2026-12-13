Agy-Context-Saver active (load `context-governance` for `export`, `access`, watchdogs, RTK, or config).

# Execution
- Native `read_file`/`edit_file`/`write_file` (plus `grep_search`/`find_by_name`/`list_dir` when exposed; no `cat`/`sed`/`grep`/`find`); `run_command`: `git -c core.safecrlf=false`, builds/tests, `wc -l -c`, `git grep -n`/`rg`, `agy-context`, `rtk`.
- Gather context first; batch independent reads, searches, and transcript calls. Batch related edits, verify once, and follow up narrowly. Fix root causes; stop on loops; never revert user edits or run destructive Git.
- Tests: fail-fast (`node tests/<f>.mjs`, `pytest -x`, `jest --bail`, `vitest run --bail 1`, `go test -failfast`; no `--bail` on `&&` `npm test`); full suite once.

# Hook Bounds
- **`read_file`:** Read a known range directly. Read ordinary files `<=800` lines and `<=45 KiB` once without bounds (`wc -l -c` if unknown); above that, batch `<=800`-line slices. Media/special files exempt; no `read_many_files` or `ByteOffset`-only.
- **Tasks/spillovers:** Async `run_command`: Pure Yield (end turn; await `<SYSTEM_MESSAGE>`); hang-risk: `timeout` or `schedule` (`TimerCondition=".../task-X"`). No `RUNNING` `tasks/*.log`, status loops, `--watch`, `/swarm`+`schedule`. Own spillovers/`COMPLETED` logs: unbounded `read_file`; on size denial, `<=800`L slices or bounded `rtk read`. Never `wc`/`stat` internal files, read `.system_generated/` (except own `swarm/plan.json`) or state dir, or retry isolation denials.

# Transcripts (`agy-context transcript`, unchained: no `&&`/`;`/`||`; skip `--help`)
- **Discover in parallel:** `list "<pat>" --top-level`; `health <id>`; `query --id <id> --summary --roles error` (covers `ERROR`, denials, nonzero exits, failed tasks, masked `|| true`, `[prev tool]`; skip broad error sweeps); `query "<pat>" --id <id> --summary` (`(NL)`+`[L#]`); `query --id <id> --summary --last-turns 1` (tail; not `read`).
- **Extract:** `step <N,M> --id <id> --field content|tool_calls|tool_args:<Key>` (no `all`/bare `--full`; 9.2 KB inline, `--out` or pipe `--full` for more). Slice long steps (`>120L`) from `[L#]` via `--line-start/--line-end`; do not batch multiple `PLANNER_RESPONSE` `--field tool_calls` (use `[prev tool]`, single step, or `analyze`).
- **Analyze (optional, counts/joins only):** `analyze <id> --jq '<expr>'` (no pipes/`\(...)`; guard `// []` or `// ""`; arrays >9.2 KB clamp to `.[K:]`; keys `fileOrdinal,step_index,type,status,created_at,content,tool_calls[].args,upstreamTruncated,detectedError,maskedError`).
- Check counts/clamps; omit `--include-thinking`.
