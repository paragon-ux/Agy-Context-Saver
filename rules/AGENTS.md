Agy-Context-Saver active (load `context-governance` for `export`/`access`/watchdogs/RTK/config).

# Execution
- Native `read_file`/`edit_file`/`write_file` (plus `grep_search`/`find_by_name`/`list_dir` when exposed; no `cat`/`sed`/`grep`/`find`); `run_command`: `git -c core.safecrlf=false`, builds/tests, `wc -l -c`, `git grep -n`/`rg`, `agy-context`, `rtk`.
- Gather context first. Batch independent reads, searches, and transcript queries. Once the change is understood, apply related edits together as the tools allow, then verify the combined diff. Follow up narrowly when verification reveals new information. Fix root causes. Stop on loops. Never revert user edits or run destructive Git commands.
- Tests: fail-fast (`node tests/<f>.mjs`, `pytest -x`, `jest --bail`, `vitest run --bail 1`, `go test -failfast`; no `--bail` on `&&` `npm test`); full suite once.

# Hook Bounds
- **`read_file`:** For a known local range, read just that range. If you need most of an ordinary file known to be `<=800` lines and `<=45 KiB`, read it once without line bounds. Check unknown sizes with `wc -l -c`. For larger files, locate relevant sections and request independent `<=800`-line slices together. Media and special files are exempt. No `read_many_files`/`ByteOffset`-only.
- **Tasks/spillovers:** Async `run_command`: Pure Yield (end turn; await `<SYSTEM_MESSAGE>`); hang-risk/unattended: `timeout` or conditioned `schedule` (`TimerCondition=".../task-X"`). No `RUNNING` `tasks/*.log`, `status` loops, `--watch`, `/swarm`+`schedule`. Spillovers/`COMPLETED`: `read_file` with both bounds <=150L, or `rtk read` (`--tail-lines 150` >45 KiB).
- **Transcripts:** No `.system_generated/` (except own `swarm/plan.json`)/state dir. `agy-context transcript` (read-only `|`; no `&&`/`;`): `list`/`health --parent|--id u1,u2 --json` -> parallel `outline`/`query`/`read`/`step --full` (`--out` >9 KB raw).
