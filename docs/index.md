# Agy-Context-Saver

Agy-Context-Saver stops the four compounding context leaks in long Google Antigravity sessions (noisy build/test output, full-file dumps, status-polling doomloops, and raw log spelunking) on Linux, macOS, and Windows (Node.js 22+, zero external npm dependencies). Across a matched 5-workload benchmark against plugin-isolated native Antigravity, it cut non-cache input tokens by **`-46.8%`**, cache-read tokens by **`-82.8%`**, combined input + cache by **`-80.4%`** (`5.09x` fewer tokens), tool turns by **`-66.1%`**, and stdout spillovers from `54` to `0`. One install ships two modules backed by a shared local agent reference wiki:

- **Core ACS (`agy-context` + hook + RTK):** Live-session protection with `0` idle MCP schemas (`3,394 B` rules, `+1,228` Turn-1 input tokens), `-53.9%` median agent-wiki lookup bytes, `-60.4%` to `-96.0%` output reductions on verified `rtk 1.1.0` `git` and `cargo test` commands, bounded workspace reads (`<= 800` lines / `<= 45 KiB`; `-54.0%` bytes on matched routine coding), and `0`-turn Pure Yield waits with backoff pacing.
- **ACS-Transcript (`agy-context transcript`):** A faster transcript engine for Antigravity logs covering cross-surface discovery, log tracing, token, model, timing, and automatic vs. manual compaction telemetry, post-compaction recall, and zero-context Markdown exports. Cut combined input + cache tokens by **`-81.9%`** (`5.54x` fewer) across 4 matched transcript workloads, and ran **`7.06x` faster** (`47 s` vs. `332 s`) with `85%` fewer turns (`7` vs. `47`), `65%` less delivered output (`131.3 KB` vs. `372.9 KB`), and `74.4k` peak context on the 214-step audit.

Disabling the plugin pauses Core ACS's hook while the 6 zero-dependency transcript commands (`read`, `list`, `health`, `query`, `step`, `export`) keep working standalone in any terminal. In-session `analyze` and child `access` enforcement require the active Core ACS hook.

![Agy-Context-Saver and RTK execution topology](assets/architecture-overview.svg)

## What your agent sees

- **Core ACS:** Always-loaded `rules/AGENTS.md` (`3.4 KB`) plus 4 on-demand local `context-governance` wiki pages (under `5 KiB` each) for timers, RTK config, file bounds, and access policies, paired with RTK-compressed tool output and brief corrective hints.
- **ACS-Transcript:** 6 on-demand transcript wiki pages plus bounded inline responses (`<= 9.2 KB`) with step indices, matching line numbers, token and compaction summaries, and resume cursors. Exports return only the saved file path so transcript text stays out of context.

## Full Documentation

Start with the module guide that matches your focus, or open setup and project references directly:

- **[Context savings and benchmarks](context-savings.md):** Consolidated Core ACS and ACS-Transcript measurements, verified `rtk 1.1.0` command reductions, deterministic ceilings, and methodology.
- **[Core ACS](core-acs/index.md):** Live-session protection, RTK compression, file bounds, task and subagent timers, child access controls, and links to [Lifecycle governance](governance.md), [Architecture and internals](architecture.md), [RTK support matrix](RTK-SUPPORT-MATRIX.md), and [Installer hardening](INSTALLER-HARDENING.md).
- **[ACS-Transcript](transcript/index.md):** Faster transcript engine covering log tracing, all 8 commands, chat vs. terminal modes, token and compaction telemetry, Markdown exports, and links to [ACS-Transcript vs. native Antigravity](transcript-cli.md) and [CLI and hook reference](tools.md).
- **[Installation and setup](installation.md):** Prerequisites, `npx` and local setup, every file setup changes on your machine, status checks, and rollback.
- **Project references:** [Publishing and verification](publishing.md) and [Product roadmap](roadmap.md).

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

Reload Antigravity Desktop IDE or start a new session after setup or uninstall so hooks update cleanly.

## Related projects

Agy-Squad, Agy-Orchestrator, and Agy-Context-Saver are standalone Antigravity plugins. Each works on its own, and all three are compatible when installed together.

- [Agy-Squad](https://paragon-ux.github.io/Agy-Squad/) adds `/swarm` and subagent teams with bounded squads, read-only reviewers, and SHA-256 audited reports.
- [Agy-Orchestrator](https://paragon-ux.github.io/Agy-Orchestrator/) adds `/orchestrate`, model-aware subagent delegation for multi-step coding, porting, and refactoring.
