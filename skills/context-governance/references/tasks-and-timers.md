# Background Tasks, Watchdogs & Timers (Layer 1)

Use this page for Pure Yield rules, opt-in `schedule` stall watchdogs, direct-subagent expected-completion timers, `manage_task` exponential backoff, and remote CI polling.

## Default: Pure Yield (No Timer)

When a local `run_command` moves to the background, stop calling tools and end your turn immediately so Antigravity's native Reactive Wakeup (`<SYSTEM_MESSAGE>`) wakes you once on process exit at zero intermediate token cost. Never poll `manage_task(Action='status')` in loops, never schedule unconditioned task timers, and do not emit Pre-Yield Status Cards.

## Opt-In `schedule` Timers

| Target Type | Required `TimerCondition` | Sizing & Backoff Rules |
| --- | --- | --- |
| Local background task (unattended `/goal` or hang-risk job) | `"<convId>/task-X"` (auto-cancels at zero cost on exit) | Size by job: `45-60s` quick/dev-server/prompt-hang risk; `120-180s` test suites/builds (`npm test`, `pytest`, `cargo build`); `300-600s` E2E/Docker. Hard floor: `30s -> 75s -> 188s -> 469s -> 600s` (`15..required-1` auto-clamps; `< 15s` or unconditioned denied). |
| Direct `invoke_subagent` run | `"<subagentConvId>"` (strict non-self conversation UUID) | Optional Check #1 expected-completion timer `>= 30s` unclamped (`0` violations). Repeat checks (Check #2+) enforce `180s -> 450s -> 600s` (`30..required-1` auto-clamps; `< 30s`, non-UUID aliases, self-UUID, and unconditioned denied). |
| Remote CI / PR checks (`gh pr checks`, `gh run list`) | None required (no local process-exit `<SYSTEM_MESSAGE>`) | Run one-shot snapshots (never `--watch` or `gh run watch`); arm `schedule >= 30s` scaling `30s -> 75s -> 188s -> 469s -> 600s` (`15..required-1` auto-clamps). |
| `/swarm` runs (`swarm_wait`) | Never use `schedule` | Never pair `/swarm` with a one-shot `schedule` timer (`swarm_monitor` handles stalls). |

## `manage_task` Backoff and Log Rules

* **Per-task exponential backoff:** Tracked per task (`0s -> 30s -> 75s -> 188s -> 469s -> 600s`, pruned on completion).
* **Check #1 ordering:** `manage_task(Action='status')` Check #1 (`0s`) is allowed **before** arming a `schedule` watchdog; after arming a watchdog, `manage_task(Action='status')` must wait for the watchdog cooldown.
* **Always immediate (`0s`):** `manage_task(Action='kill')` and `manage_task(Action='send_input')` are always allowed immediately.
* **No `RUNNING` task logs:** Reading raw `.system_generated/tasks/*.log` while a task is `RUNNING` is always denied (completed task logs are readable; see [File, Spillover & Config Guards](file-and-config-guards.md)).
* **Escalation:** `5` cumulative denials trip `force_ask`.

## See Also

* [File, Spillover & Config Guards](file-and-config-guards.md)
* [RTK Pre-Gate, Tests & Lifecycle](rtk-and-lifecycle.md)
* [Discovery & Health (`list`, `health`)](transcript-discover.md)
* [Wiki Home](../SKILL.md)
