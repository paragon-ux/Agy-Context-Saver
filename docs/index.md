# Agy-Context-Saver

Agy-Context-Saver stops the four compounding context leaks in long Google Antigravity sessions (noisy build/test output, full-file dumps, status-polling doomloops, and raw log spelunking) on Linux, macOS, and Windows (Node.js 22+, zero external npm dependencies). Across `3` matched multi-file coding and audit workloads (`162 KB` to `265 KB` across 5 to 8 files, `N=3` / 18 runs), Core ACS Visual Context Pack cut fresh non-cache input tokens by **`-51.9%`** and average peak context occupancy by **`-53.2%`** (up to **`-64.1%`** median on 8-file reads, `9/9` pair wins) at `99/99` automated rubric parity. Across `4` matched transcript workloads against plugin-isolated native Antigravity, ACS-Transcript cut combined input + cache tokens by **`-81.9%`** (`5.54x` fewer; `48.8%` less non-cache input, `84.2%` fewer cache reads; early `N=1` per workload pair), tool turns by **`-71.5%`**, and stdout spillovers from `54` to `0` (`1.59x` end-to-end faster); on the 214-step forensic audit, its audit tool phase ran **`7.06x` faster** (`47 s` vs. `332 s` before final report write, `N=1` final; `N=3` prior median `78 s`, `4.26x`).

One install ships two modules backed by `rules/AGENTS.md` (`3.4 KB`) and `11` on-demand local reference pages (`<= 5 KiB` each):

- **Core ACS (`agy-context` + hook + RTK):** Live-session protection with `0` idle MCP schemas, selective `rtk 1.1.0` shell compression (`-60%` to `-96%` on local `git`/`cargo test` smoke fixtures), pure-Node Visual Context Packing (`read_many_files` auto-pack `>= 64 KiB`; explicit CLI `agy-context pack` `>= 24 KiB`), bounded workspace reads (`<= 800` lines / `<= 45 KiB`), `0`-turn background waits with backoff pacing, and parent-enforced child access controls.
- **ACS-Transcript (`agy-context transcript`):** A high-speed local transcript engine covering cross-surface discovery, log tracing, token, model, timing, and automatic vs. manual compaction telemetry, post-compaction recall, visual sanitized timeline indexes (`export --visual`), and Markdown exports that stay out of model context.

Disabling the plugin pauses Core ACS's hook while the `6` zero-dependency transcript commands (`read`, `list`, `health`, `query`, `step`, `export`) keep working standalone in any terminal. In-session `analyze` and child `access` enforcement require the active Core ACS hook.

![Agy-Context-Saver and RTK execution topology](assets/architecture-overview.svg)

## Full Documentation

Start with the guide that matches your focus, or open setup and project references directly:

- **[Research paper](paper.md):** *Breaking Prefix Compounding and Visual Squinting in Coding Agents* ([LaTeX PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf), [BibTeX & raw 37-run archive](https://github.com/paragon-ux/Agy-Context-Saver/tree/main/paper)), consolidating ACS-Transcript and Visual Context Pack with literature synthesis and reproducible verification.
- **[Context savings and benchmarks](context-savings.md):** Paired token/cache tables, causal math, RTK 1.1.0 smoke runs, ceilings, and methodology.
- **[Visual Pack density ablation](visual-pack-benchmark.md):** 37-run cross-model benchmark (`6x9` vs. `7x11`) across four Gemini 4 models and Claude Opus 5.5 High (`12/12` exact `25/25` on Gemini 4 at `7x11`, `-24.3%` to `-30.5%` pooled billable cost, `1.14x` to `1.28x` faster than native).
- **[Core ACS](core-acs/index.md):** Live-session protection, RTK compression, file bounds, task and subagent timers, child access controls, and links to [Lifecycle governance](governance.md), [Architecture and internals](architecture.md), [RTK support matrix](RTK-SUPPORT-MATRIX.md), and [Installer hardening](INSTALLER-HARDENING.md).
- **[ACS-Transcript](transcript/index.md):** High-speed local transcript engine covering log tracing, all 8 commands, chat vs. terminal modes, token and compaction telemetry, Markdown exports, and links to [ACS-Transcript vs. native Antigravity](transcript-cli.md) and [CLI and hook reference](tools.md).
- **[Installation and setup](installation.md):** Prerequisites, `npx` and local setup, every file setup changes on your machine, status checks, and rollback.
- **Project references:** [Publishing and verification](publishing.md) and [Product roadmap](roadmap.md).

## Quickstart

=== "NPX"
    ```bash
    npx --package=agy-context-saver@latest agy-context setup
    ```

=== "Local checkout"
    ```bash
    npm run setup
    ```

=== "Check status"
    ```bash
    agy-context status
    # Or without editing PATH:
    npx --package=agy-context-saver@latest agy-context status
    ```

Reload Antigravity Desktop / IDE or start a new CLI session after setup or uninstall so hooks update cleanly.

## Related projects

Agy-Squad, Agy-Orchestrator, and Agy-Context-Saver are standalone Antigravity plugins. Each works on its own, and all three are compatible when installed together.

- [Agy-Squad](https://paragon-ux.github.io/Agy-Squad/) governs `/swarm` boards and `invoke_subagent` cohorts alongside turnkey review commands (`/pr-review`, `/full-review`, `/day-one-review`) and SHA-256 + transcript-audited evidence bundles.
- [Agy-Orchestrator](https://paragon-ux.github.io/Agy-Orchestrator/) adds `/orchestrate` as a pure skill (`0` hooks, `0` MCP) for single-coordinator coupled edits, live browser checks, and linear cold-context review.
