Agy-Context-Saver active (load `context-governance` for `export`, `access` policy changes, watchdogs, RTK, or config; not inspection).

# Execution
- Native `read_file`/`edit_file`/`write_file` (plus `grep_search`/`find_by_name`/`list_dir` when exposed; no `cat`/`sed`/`grep`/`find`); `run_command`: `git -c core.safecrlf=false`, builds/tests, `wc -l -c`, `git grep -n`/`rg`, `agy-context`, `rtk`.
- Gather context first; batch independent reads, searches, and transcript calls. Batch related edits, verify once, and follow up narrowly. Fix root causes; stop on loops; never revert user edits or run destructive Git.
- Tests: fail-fast (`node tests/<f>.mjs`, `pytest -x`, `jest --bail`, `vitest run --bail 1`, `go test -failfast`; no `--bail` on `&&` `npm test`); full suite once.

# Hook Bounds
- **`read_file`:** Read a known range directly. Read ordinary files `<=800` lines and `<=45 KiB` once without bounds (`wc -l -c` if unknown); above that, batch `<=800`-line slices. Media/special files exempt; no `read_many_files` or `ByteOffset`-only.
- **Tasks/spillovers:** Async `run_command`: Pure Yield (end turn; await `<SYSTEM_MESSAGE>`); hang-risk: `timeout` or `schedule` (`TimerCondition=".../task-X"`). No `RUNNING` `tasks/*.log`, status loops, `--watch`, `/swarm`+`schedule`. Own spillovers/`COMPLETED` logs: unbounded `read_file`; on size denial, `<=800`L slices or bounded `rtk read`. Never `wc`/`stat` internal files, read `.system_generated/` (except own `swarm/plan.json`) or state dir, or retry isolation denials.

# Transcripts (`agy-context transcript`, unchained: no `&&`/`;`/`||`; skip `--help`)
- **Both sources:** Stay on task; batch independent tool calls in one turn; never re-fetch steps/ranges; check counts/clamps; omit `--include-thinking`; stop once answered.
- **Discover (parallel):** `list "<pat>" --top-level` or `--id-prefix <hex>` (if ID unknown); `health <id>` (range/errors/masked/tasks); `query --id <id> --summary --roles error` (`ERROR`, denials, nonzero/masked `|| true` exits, failed tasks, `[prev tool]`; no error/analyze sweeps); `query "<p1|p2>" --id <id> --summary` (scans content+`tool_calls`; stems/symbols, not repo names; `(NL)`+`[L#]`, `--` before `-pat`); `query --id <id> --summary --last-turns 1` (tail; not `read`).
- **Extract:** `step <N|N#C,M> --id <id> --field content|tool_calls|tool_args:<Key>` (use `N#C`, e.g. `494#7`, for a single call from `[prev tool: Step P#idx]`). Batch related steps (9.2 KB, `next: --step` sizes). Never pass `--field all`, or `--full` unless piped/`--out`. Slice only `[L#]` (`--line-start/--line-end`).
- **Analyze (counts/joins):** `analyze <id> --jq '<expr>'` (no pipes/`\(...)`; guard `// []`, `// ""`; arrays >9.2 KB -> `.[K:]`; keys `fileOrdinal,step_index,type,status,created_at,model,input_tokens,output_tokens,cache_read_tokens,exit_code,content,tool_calls[].args,upstreamTruncated,hookRewritten,detectedError,maskedError`).
- **DB-only fallback:** ACS first; read-only SQLite is allowed for required JSONL-missing evidence (gaps/429s, `[hook-rewritten]` effective args, pre-fork rows). Use `python3` `sqlite3.connect("file:...?mode=ro", uri=True)` (literal URI) or `sqlite3 -readonly` on `~/.gemini/antigravity*/conversations/<id>.db` or `conversation_summaries.db`. Print relevant excerpts (<=4 KB); never mutate/copy/dump or infer rewrites from local source. Hook enforces access; no skill load.
