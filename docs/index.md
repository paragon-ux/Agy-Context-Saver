# Agy-Context-Saver

Agy-Context-Saver keeps Google Antigravity sessions focused and fast on Linux, macOS, and Windows (Node.js 22 or newer, zero external npm dependencies). It packages two independent modules plus a compact local reference wiki for the agent:

- **Core ACS (`agy-context` + hook + RTK):** Live-session protection that compresses noisy terminal output through RTK (1.1.0+), bounds large workspace file reads, guards protected state and config files, and paces background-task and direct-subagent timers (allowing a Check #1 expected-completion timer before repeat backoff).
- **ACS-Transcript (`agy-context transcript`):** A local CLI for searching, auditing, and exporting Antigravity conversation logs in place, with token, model, timing, and automatic vs. manual compaction telemetry. In a matched 214-step audit, it ran 7.06x faster (47 s vs. 332 s) with 85% fewer turns (7 vs. 47) and 65% less delivered output (131.3 KB vs. 372.9 KB) than reading raw logs.
- **Compact agent reference wiki:** Splits bundled `context-governance` references into 10 local topic pages (each under 5 KiB, verified by offline and live legibility checks) so Antigravity loads only the page it needs per lookup.

![Agy-Context-Saver and RTK execution topology](assets/architecture-overview.svg)

## Start here

Choose the guide that matches what you need:

**Module guides**

- **[Core ACS guide](core-acs/index.md):** Plain-English entry page for live-session protection, RTK compression, file bounds, timers, agent wiki structure, and child access controls.
- **[ACS-Transcript guide](transcript/index.md):** Plain-English entry page for all 8 commands, chat vs. terminal usage, token and compaction telemetry, and Markdown exports.
- **[Installation and setup](installation.md):** Prerequisites, `npx` and local setup, every file setup changes on your machine, status checks, and rollback steps.

**Deep references**

- **[Lifecycle governance](governance.md):** Full backoff rules, workspace read bounds, child transcript access modes, and Guarded Native SQLite boundaries.
- **[Architecture and internals](architecture.md):** Hook dispatch topology, RTK Pre-Gate routing, capability grants, and streaming bounds.
- **[RTK support matrix](RTK-SUPPORT-MATRIX.md) & [Installer hardening](INSTALLER-HARDENING.md):** Platform coverage, RTK configuration, preflight validation, and SHA-256 binary checks.
- **[ACS-Transcript vs. native Antigravity](transcript-cli.md):** Nine-iteration benchmark, output budgets, and design invariants.
- **[CLI and hook reference](tools.md):** Complete flag, filter, and schema reference for `agy-context transcript` and setup commands.

**Project**

- **[Publishing and verification](publishing.md):** Preflight checks, the 13-suite test matrix, and package verification.
- **[Product roadmap](roadmap.md):** Shipped milestones and upcoming work.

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
