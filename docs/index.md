# Agy-Context-Saver

`Agy-Context-Saver` (`v2.3.0`) is a `PreToolUse` execution hook and local transcript CLI (`agy-context`) for **Google Antigravity** (`agy`) on Linux, macOS, and Windows (`Node.js >= 22`, zero external npm dependencies). It pairs **RTK (`>= 1.1.0`)** shell compression, bounded file reads, and background-task backoff with `agy-context transcript`, a local CLI that audits Antigravity logs `4.26x` faster (`78 s` vs. `332 s`) with `85%` fewer turns (`7` vs. `47`), `49%` less delivered context (`191.5 KB` vs. `372.9 KB`), and `0` stdout spillovers while keeping step-level recall intact even after `/compact`.

![Agy-Context-Saver and RTK execution topology](assets/architecture-overview.svg)

## Start here

- **[Installation and setup](installation.md):** Prerequisites, `npx` and local repository setup, status verification, and backup restoration.
- **[CLI and hook reference](tools.md):** Subcommands, aliases, and flags for `agy-context transcript` (`health`, `read`, `query`, `step`, `analyze`, `list`, `export`, `access`) and `agy-context` (`status`, `setup`, `uninstall`, `restore-backups`).
- **[Transcript CLI vs. native Antigravity](transcript-cli.md):** Side-by-side diagram and guide comparing `agy-context transcript` against inspecting raw Antigravity JSONL logs directly.
- **[Lifecycle governance](governance.md):** Exponential backoff on background task checks, Reactive Wakeup coordination, 3-tier workspace inspection, and parent-controlled child transcript access.
- **[Architecture and internals](architecture.md):** Single-surface `PreToolUse` topology, lazy-loaded `scripts/hook/` modules, `rtk hook antigravity`, shared `lib/` helpers, single-use capability grants, and single-pass streaming bounds.
- **[Installer hardening](INSTALLER-HARDENING.md) & [RTK support matrix](RTK-SUPPORT-MATRIX.md):** Read-only preflight validation, SHA-256 binary verification, and RTK `config.toml` settings.
- **[Publishing and verification](publishing.md):** Release preflight checks, the 13-suite test matrix, and tarball verification.
- **[Product roadmap](roadmap.md):** Shipped milestones and upcoming work.

## Core capabilities

1. **CLI transcript forensics, post-compaction recall, and parent access control:** `agy-context transcript` reads Antigravity's local JSONL logs within a `9,200`-byte inline ceiling (`78 s` vs. `332 s` matched wall time, `7` vs. `47` turns, `191.5 KB` vs. `372.9 KB` delivered, and `0` vs. `25` spillovers in a 214-step live audit, `N=3` median) with zero MCP tool schema overhead. Agents search both content and `tool_calls` with match-centered `[L#]` summaries, run bounded local `jq` counts and joins (`analyze`), check masked exit-0 failures and background tasks (`health`), recover exact pre-compaction commands and file slices from `transcript_full.jsonl` (`step`), and export readable local Markdown snapshots (`--user-export`), while parents govern child subagent and `/swarm` worker access via `agy-context transcript access` or first-line `[agy-transcript-access: deny|self-only|allow]` directives.
2. **Narrow High-ROI RTK Pre-Gate and 10s synchronous window:** The `PreToolUse` hook pre-gates `run_command` segments (`AGY_RTK_MODE=pregate|off`, default `pregate`) so only high-ROI noisy test/build/lint/container/`git status|push|pull|fetch` runners and scoped internal spillover/completed task-log reads delegate to `rtk hook antigravity` (`>= 1.1.0`), leaving precision inspection commands (`find`, `grep`, `rg`, `ls`, `wc`, `diff`, `ps`, `git diff`/`show`/`log`, workspace `cat`/`head`/`tail`), pipes, stdout/file redirects, and machine-readable outputs untouched and lossless with zero RTK subprocess overhead, while upgrading unset `WaitMsBeforeAsync` to `10,000ms` on non-daemon commands.
3. **Native workspace discovery and unified `read_file` bounds:** Native `grep_search`, `find_by_name`, and `list_dir` run directly on workspace paths (still blocked on `.system_generated/`, `getStateDir()`, and protected brain roots). Workspace files ($\le 800$ lines and $\le 45\text{ KiB}$), safe workspace multimodal media, and Antigravity special files (`SKILL.md`, `AGENTS.md`, own brain artifacts, own non-symlink `.system_generated/swarm/plan.json`, `swarm_view/`, `.gemini/config/`) pass without slice bounds; larger files ($> 800$ lines or $> 45\text{ KiB}$) deny omitted bounds and accept explicit `read_file` slices up to $800$ lines (EOF-clamped up to $1\text{ MiB}$, single-bound supported). Own non-symlink step spillovers and `COMPLETED` task logs allow single-shot `read_file` without line bounds up to $800$ lines and $45\text{ KiB}$, bounded `read_file` slices up to $800$ lines on larger files, or a single unchained `rtk read <path>`.
4. **Reactive Wakeup and per-task stall-watchdog backoff:** Premature `manage_task(Action='status')` checks, unconditioned polling loops, and `/swarm` one-shot timers are blocked along a per-task exponential backoff curve (`0s -> 30s -> 75s -> 188s -> 469s -> 600s`, tripping a `force_ask` circuit breaker at 5 cumulative denials), while conditioned task watchdogs (`>= 15s`) and optional direct-subagent stall watchdogs (`TimerCondition="<subagentConvId>"`, `180s -> 450s -> 600s`) auto-clamp to the required floor instead of dropping stall monitoring.

## Measured transcript impact

Halving delivered context while preventing 25 stdout spillovers keeps the active session clear for ongoing work and lets Antigravity recover exact pre-compaction steps and masked failures instead of relying on lossy summaries (see [Transcript CLI vs. native Antigravity](transcript-cli.md)):

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](assets/transcript-cli-benchmark.svg)

## How Agy-Context-Saver guards a default session

Agy-Context-Saver layers a pre-tool hook on top of Google Antigravity's native shell, file, and task tools rather than replacing them (see [Architecture and internals](architecture.md)):

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](assets/default-vs-context-saver.svg)

## Quickstart

=== "NPX"
    ```bash
    npx --package=agy-context-saver agy-context setup
    ```

=== "Local checkout"
    ```bash
    npm run setup
    ```

=== "Check status"
    ```bash
    agy-context status
    # Or without editing PATH:
    npx --package=agy-context-saver agy-context status
    ```

## Companion integration: Agy-Squad

Multi-agent cohort planning, role-separated review gates, and SHA-256 evidence bundling live in the separate [Agy-Squad](https://paragon-ux.github.io/Agy-Squad/) package. When running multi-agent cohorts on `/swarm`, parents can lock down leaf workers while granting cross-session transcript inspection to designated reviewer roles:

```bash
agy-context transcript access --mode allowlist --allow @reviewer-*
```
