# RTK Pre-Gate, Fail-Fast Tests & Lifecycle CLI

Use this page for RTK command compression (`AGY_RTK_MODE`), Layer 3 synchronous test execution (`AGY_MAX_WAIT_MS`), and `agy-context` setup, status, uninstall, and backup recovery.

## Architectural Boundary

* **RTK (`>= 1.1.0`):** Compresses noisy test, build, lint, container, and git status/transfer stdout via the Narrow High-ROI Pre-Gate (`AGY_RTK_MODE=pregate|off`, default `pregate`), reads spillovers/completed task logs (`rtk read`), and remains directly callable (`rtk <cmd>`, `rtk err`, `rtk summary`).
* **Agy-Context-Saver (`v3.0.x`):** Provides Visual Context Pack (`agy-context pack`), the `agy-context transcript` CLI (`9,200 B` inline / `512 KB` deep tiers), and Layer 1 to 3 `PreToolUse` guardrails.

## Narrow High-ROI RTK Pre-Gate (`AGY_RTK_MODE=pregate|off`)

| Delegated to RTK (`rtk hook antigravity`) | Kept Untouched and Lossless |
| --- | --- |
| `pytest`, `python -m pytest`/`mypy`, `uv run pytest`/`ruff`/`mypy`/`ty`, `cargo`, `go`, `vitest`, `jest`, `tsc`, `eslint`, `ruff` | Precision tools: `find`, `grep`, `rg`, `ls`, `wc`, `diff`, `ps`, `git diff`/`show`/`log`, workspace `cat`/`head`/`tail` |
| `npm`/`pnpm` `lint` and `run lint`; `pnpm install`/`outdated`/`tsc`/`list`; `bun test`/`build`/`install`/`add` | Generic `npm`/`pnpm`/`bun` `run` scripts, pipes, stdout/file redirects (note `2>&1` and `2>/dev/null` pass through) |
| `docker build`/`ps`/`logs`/`compose ps\|logs\|build`; `kubectl get`/`logs`/`describe`/`apply`; `git status`/`push`/`pull`/`fetch` | Machine-readable flags (`--json`, `--porcelain`, `git status -sb`, `-o json`) and any explicit `--reporter`/`--reporters` flag on `vitest`/`jest` |

Explicit `rtk <cmd>` always works regardless of `AGY_RTK_MODE`. Global-`PATH`-shadowed local `tsc`/`vitest`/`jest` binaries and `vitest >= 5` on RTK `< 1.2.0` pass through automatically without corrupting output.

## Layer 3: Synchronous Window and Fail-Fast Testing

* **10-second synchronous window:** Non-daemon `run_command` calls default to `WaitMsBeforeAsync: 10000` when omitted. Set `AGY_MAX_WAIT_MS` to override that default.
* **Targeted fail-fast iteration:** Run targeted test files with native fail-fast flags (`node tests/<suite>.mjs`, `pytest -x` / `--maxfail=1`, `jest --bail`, `vitest run --bail 1`, `go test -failfast`) so checks finish inside the 10-second window.
* **Avoid `&&`-chained `--bail`:** Never pass `--bail` to `&&`-chained `npm test` scripts (it forwards `--bail` only to the final command). Run the full `npm test` suite once at final verification and yield in Pure Yield mode if it backgrounds.

## Lifecycle CLI (`status`, `setup`, `uninstall`, `restore-backups`)

```bash
agy-context status [--json]
agy-context setup [--check] [--allow-degraded]
agy-context uninstall [--restore-backups]
agy-context restore-backups
```

| Command | Purpose |
| --- | --- |
| `agy-context status [--json]` | Audits plugin link, single global `PreToolUse` hook, CLI shims, RTK (`>= 1.1.0`), Visual Context Pack (mode source + SHA-256 atlas check), MCP cleanup, and `Transcript Access Policy`. |
| `agy-context setup [--check] [--allow-degraded]` | Synchronizes plugin link/copy, global `hooks.json`, shims, and RTK (`--check` is strictly read-only; `--allow-degraded` installs without RTK). |
| `agy-context uninstall [--restore-backups]` | Removes plugin link, global hook entry, shims, standalone `px` cache, and owned `scratch/px/pack-*` folders (run only when explicitly requested by the user). |
| `agy-context restore-backups` | Restores `hooks.json` / `mcp_config.json` backups (run only when explicitly requested by the user). |

Reload Antigravity Desktop / IDE or start a new CLI session after `setup` or `uninstall` so hook registrations update cleanly.

## See Also

* [File, Spillover & Config Guards](file-and-config-guards.md)
* [Tasks, Watchdogs & Timers](tasks-and-timers.md)
* [Transcript Access Policies (`access`)](access-policy.md)
* [Wiki Home](../SKILL.md)
