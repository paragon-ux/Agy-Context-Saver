# Product Roadmap

Agy-Context-Saver divides its work across two distinct modules for Google Antigravity (`agy`):

1. **Core ACS** (`agy-context` + `PreToolUse` hook + RTK 1.1.0+): Protects active sessions in flight. It compresses noisy test, build, lint, container, and `git` output through RTK while leaving workspace discovery and precision inspection tools lossless. It also ships pure-Node Visual Context Packing (`agy-context pack` and conditional `read_many_files` auto-pack), bounds large `read_file` calls to 800-line slices, backs off background-task polling loops, protects `.system_generated/` and state directories, sets a 10-second default synchronous shell window, manages installation (`status`, `setup`, `uninstall`, `restore-backups`), and enforces optional child transcript access policies.
2. **ACS-Transcript** (`agy-context transcript`): Handles local transcript recall, forensics, and Markdown exports (`read`, `query`, `step`, `analyze`, `health`, `list`, `export`, `access`) with exact post-compaction step recall, masked-error and background-task diagnostics, and a 9,200-byte default inline ceiling at zero MCP schema overhead. It stays isolated in `lib/transcript-core.mjs` (enforced by `tests/test-transcript-architecture.mjs`) so it can eventually be extracted into a standalone package. Multi-agent cohort planning and SHA-256 evidence bundling live in the separate [Agy-Squad](https://paragon-ux.github.io/Agy-Squad/) repository.

### Explicit Non-Goals
- **Not an issue tracker or review ledger:** Finding-to-disposition tables and review workflows belong in task-specific skills (such as `Agy-Squad`'s `/pr-review` and `/full-review`), not the hook or transcript CLI.
- **Not an OS sandbox:** Workspace isolation is handled by Antigravity worktrees (`share` / `branch`) or container boundaries, not regex path jails on normal project files.

---

## Phased Roadmap

![Agy-Context-Saver phased roadmap](assets/roadmap-phases.svg)

---

### Phase 1: Core Engine, Visual Context Pack, & Transcript CLI *(Shipped in v2.0 to v3.0)*

1. **RTK `>= 1.1.0` delegation, Visual Context Pack, and bounded file slices:**
   - Delegated noisy test, build, lint, container, and `git` shell commands to `rtk hook antigravity` while keeping precision inspection tools lossless.
   - Added pure-Node Visual Context Packing (`agy-context pack` and conditional `read_many_files` auto-pack) rendering `<= 1568x728` Spleen `6x9`-spaced PNG pages alongside a deterministic verbatim factsheet at zero external runtime dependencies.
   - Enforced unified `800`-line / `45 KiB` workspace read bounds, spillover and completed task-log ceilings, and exponential task/subagent polling backoff (including Check #1 expected-completion subagent timers).
2. **Zero-dependency local transcript engine (`bin/agy-context.mjs`, `lib/transcript-core.mjs`):**
   - Retired default MCP registration so idle sessions pay zero tool-schema token overhead, keeping zero runtime npm dependencies across the entire runtime.
   - Shipped all 8 `agy-context transcript` subcommands (`read`, `query`, `step`, `analyze`, `health`, `list`, `export`, `access`) with a `9,200`-byte inline stdout ceiling, masked exit-0 error detection, token/model/timing telemetry, automatic vs. manual `/compact` classification, and user-approved Markdown exports.
   - Consolidated live guard enforcement into global `~/.gemini/config/hooks.json` with empty `{}` plugin `hooks.json` and 11 modular on-demand skill wiki pages under `skills/context-governance/references/`.
3. **Parent transcript access governance & database guards:**
   - Implemented the 5-tier parent-keyed access engine (`open`, `allowlist`, `self-only`, `deny`), 1-hour TTL policies, single-use `PreToolUse` capability grants, and read-only SQLite diagnostics (`mode=ro`) for unrestricted top-level sessions.

---

### Phase 2: Ecosystem & Operational Validation *(Active)*

1. **Cross-platform and model compatibility:**
   - Track hook latency, RTK routing behavior, and CLI ergonomics across Linux, macOS, and Windows as Antigravity Desktop, `agy` CLI, and model backends evolve.
2. **Multi-plugin and `/swarm` interoperability:**
   - Maintain clean co-existence with [Agy-Squad](https://paragon-ux.github.io/Agy-Squad/), [Agy-Orchestrator](https://paragon-ux.github.io/Agy-Orchestrator/), third-party hooks, and external MCP servers using validated `.agy-context-saver.bak` backups.
3. **Self-healing installation and documentation parity:**
   - Keep `agy-context setup`, `status`, and `uninstall` idempotent across `npx` and local checkouts while keeping docs, benchmarks, and `plugin.json` metadata aligned with live releases.

---

### Phase 3: Standalone Package Extraction & Opt-In Workflows *(Planned)*

1. **Standalone `ACS-Transcript` package extraction:**
   - Preserve the module boundary around `lib/transcript-core.mjs` (`tests/test-transcript-architecture.mjs`) so the local transcript engine can be published standalone for teams that want transcript forensics without live hooks.
2. **Opt-in delegation and post-compaction workflows:**
   - Evaluate opt-in Antigravity skills for long-running session handoff and post-compaction resumption without adding passive overhead to `rules/AGENTS.md` or core hooks.
3. **Expanded multi-workload benchmark coverage:**
   - Broaden paired provider token and wall-clock benchmarks beyond the initial 5-workload suite across larger coding and multi-agent repositories.
