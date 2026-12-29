<p align="center">
  <img src="https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/assets/logo.svg" width="140" alt="Agy-Context-Saver shield crest">
</p>

<h1 align="center">Agy-Context-Saver</h1>

<p align="center"><strong>Stop leaking your context window. Recall any turn after compaction.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/agy-context-saver"><img src="https://img.shields.io/npm/v/agy-context-saver.svg" alt="npm version"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://paragon-ux.github.io/Agy-Context-Saver/"><img src="https://img.shields.io/badge/docs-Zensical-purple.svg" alt="Docs"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml"><img src="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql"><img src="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql/badge.svg" alt="CodeQL"></a>
</p>

Long Google Antigravity sessions hit compaction early because four context leaks compound across turns: verbose build and test output, full-file dumps on large files, status-polling doomloops during background waits, and raw megabyte log reads when checking prior turns. Every extra turn re-sends the accumulated context window from cache.

**Agy-Context-Saver** plugs all four leaks on Linux, macOS, and Windows (zero external npm dependencies) with two modules installed together: **Core ACS** (live-session guardrails + [RTK](https://github.com/rtk-ai/rtk)) and **ACS-Transcript** (a high-speed local transcript engine covering log tracing, cross-surface search, token and compaction telemetry, post-compaction recall, and Markdown exports that stay out of model context).

## What you get over native Antigravity

### Core ACS: execution control and doom-loop prevention

Core ACS runs as an application-layer `PreToolUse` guardrail (not an OS security sandbox) before each governed tool call without replacing Antigravity's shell, file, or task tools.

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/default-vs-context-saver.svg)

- Shell output runs noisy test runners, linters, `cargo`, `go`, `docker`, `kubectl`, package installs, and `git status`, `push`, `pull`, and `fetch` through RTK (`>= 1.1.0`, cutting small local `git`/`cargo test` smoke fixtures by `-60%` to `-96%`). Precision inspection tools (`rg`, `grep`, `find`, `ls`, `wc`, `diff`, `git diff`/`show`/`log`), pipes, and machine-readable flags such as `--json` or `--porcelain` pass through untouched.
- Ordinary workspace files up to `800` lines and `45 KiB` open in a single read. Larger files require explicit slices of up to `800` lines (and `read_many_files` is blocked) so one full-file dump cannot flood the session.
- Repeated polls of a running background task hit an exponential backoff floor (`0s`, `30s`, `75s`, `188s`, `469s`, capped at `600s`; direct subagents allow one initial expected-completion timer `>= 30s` bound to a strict subagent UUID before repeat stall watchdogs step `180s`, `450s`, `600s`), keeping agents waiting for completion notices instead of spinning in polling loops. Reading raw `RUNNING` task logs stays blocked, and five cumulative premature denials trigger confirmation.
- Protected edits stop accidental modifications to hook files, state files, `hooks.json`, and Antigravity conversation databases. Verified unrestricted sessions can run strictly read-only SQLite diagnostics (`mode=ro`) when JSONL logs lack a host-internal detail (such as HTTP `429`s, rewritten args, or pre-fork rows); mutations, bulk copies, and non-read-only opens are denied.
- Parent sessions can inspect child cohorts (`health --parent`) and restrict which transcripts their child subagents and `/swarm` workers may read using `agy-context transcript access` (`open`, `allowlist`, `self-only`, or `deny`) or first-line launch directives.

### High-speed transcript engine (214-step forensic audit)

Auditing a `~1.4 MB` (`18,765`-line) Antigravity log pair on the same reasoning model: **`7.06x` faster forensic tool phase** (`47 s` vs. `332 s` before final report write, `N=1` final run; `N=3` prior median `78 s`, `4.26x`), **`-85%` fewer turns** (`6` tool turns / `7` total vs. `47`), **`-65%` less delivered output** (`131.3 KB` vs. `372.9 KB`), and **`0` vs. `25` stdout spillovers** (truncations over Antigravity's `~10 KB` inline cutoff).

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/transcript-cli-benchmark.svg)

### Matched transcript benchmark (provider tokens & prompt cache)

Across 4 matched transcript workloads run in alternating order (`4` ACS vs. `4` plugin-isolated native runs on the same model; `4/4` blinded factual checks passed on both arms, with ACS recovering verified details native missed on `3` of `4` workloads; full 5-workload suite including routine coding in [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/)):

| Metric | Native Antigravity | With Agy-Context-Saver | Delta |
| :--- | ---: | ---: | :--- |
| Non-cache input tokens | `909,024` | `464,998` | **`-48.8%`** |
| Cache-read tokens (re-sent prefix) | `13,153,893` | `2,074,916` | **`-84.2%`** |
| Combined input + cache (prefill volume) | `14,062,917` | `2,539,914` | **`-81.9%` (`5.54x` fewer)** |
| Output tokens (total / non-thinking) | `154,956` / `72,771` | `112,906` / `33,417` | **`-27.1%` / `-54.1%`** |
| Tool turns / stdout spillovers (`> ~10 KB`) | `123` / `54` | `35` / `0` | **`-71.5%` turns, `0` spills** |
| End-to-end duration | `899.9 s` | `566.6 s` | **`1.59x` faster** (`-37.0%`) |

Early results (`N=1` per workload pair, headless): discounted cache reads mean API cost savings track closer to non-cache input and output than total prefill volume. See [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/) for the full 5-workload suite (including the small 4-turn routine-coding pair).

### Why the benchmark numbers move

- **Turn batching compounds token savings:** Every model turn re-sends the growing prefix from cache, so cumulative cache reads scale with `turns x total accumulated prefix`. Batching structured lookups (`4.31` vs. `1.41` tools/turn) cuts tool turns to `0.28x` while capping inline responses at `<= 9.2 KB` (preventing all `54` spillovers) halves total accumulated input (`0.51x`). Multiplying those two gains (`~0.28 x ~0.51 ≈ 0.15`) drives the measured `-84.2%` cache-read drop.
- **Same reasoning depth, less parsing chatter:** Model thinking tokens stayed flat (`79.5k` vs. `82.2k`, `-3.3%`). The `-27.1%` total output drop came from **non-thinking output** falling `-54.1%`: native spent `88` extra tool turns writing ad-hoc Python and shell parsers for raw JSONL and SQLite logs, while ACS issued short batched `agy-context transcript` calls.
- **Fewer model round-trips drive speed:** Model round-trips, not shell speed, dominate wall clock. On the 214-step forensic audit, ACS-Transcript ran `31` structured calls locally in `7 s` across `6` tool turns (`7` total turns; `40 s` think + host gaps = `47 s` before final report write), eliminating `40` model round-trips.
- **Fixed prompt footprint:** Registers `0` MCP tool schemas (`+1,228` measured Turn-1 input tokens for always-loaded `rules/AGENTS.md` + skill metadata). Short, clean 4-turn edits over small files do not pay back that upfront cost immediately; Core ACS targets multi-turn sessions, noisy test/build suites, large files, and async waits.

Full tables and methodology: [Why the benchmark numbers move together](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/#why-the-benchmark-numbers-move-together).

## What you type & what your agent sees

**What you type:** Nothing new. Chat and run builds/tests normally while Core ACS guards tool calls. Ask for prior work ("what command did I run before compaction?", "export this conversation as Markdown") and the model runs `agy-context transcript` automatically, or run the `6` standalone commands directly in a terminal (`2` more handle in-session `jq` analysis and live child access governance).

**What your agent sees:** Always-loaded `rules/AGENTS.md` (`3.4 KB`), `10` on-demand reference pages (`4` Core ACS, `6` ACS-Transcript), short hints on oversized reads or polling loops, and structured transcript summaries with step/line pointers, masked exit-0 error detection, and token/compaction telemetry instead of raw JSONL.

## Quickstart

Requires Node.js 22+ and Google Antigravity Desktop 2.0+ or `agy` CLI (maintainer tests on `agy` 1.6.1). Setup reuses RTK 1.1.0+ or downloads a SHA-256-verified binary. Run `agy-context setup` (not `agy plugin install` alone) to register the global hook, CLI shims, and RTK, then reload Antigravity after setup or uninstall.

```bash
npx --package=agy-context-saver agy-context setup
npx --package=agy-context-saver agy-context status
```

Full file audit: [What setup changes on your machine](https://paragon-ux.github.io/Agy-Context-Saver/installation/#what-setup-changes-on-your-machine).

### To undo it

```bash
# Pause live hook (standalone transcript commands stay active)
agy plugin disable agy-context-saver

# Remove hooks, shims, and registration (add --restore-backups to restore prior hooks or legacy v1.x MCP entries)
npx --package=agy-context-saver agy-context uninstall
```

Other plugins' hooks, third-party MCP servers, and pre-existing user RTK stay untouched. Reload Antigravity after uninstalling.

## Full documentation

- [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/): Paired token/cache tables, causal math, RTK 1.1.0 smoke runs, ceilings, and methodology.
- [Core ACS](https://paragon-ux.github.io/Agy-Context-Saver/core-acs/): Live-session protection, RTK routing, file bounds, timers, and child access controls.
- [ACS-Transcript](https://paragon-ux.github.io/Agy-Context-Saver/transcript/): Local transcript engine covering all 8 commands, log tracing, telemetry, chat vs. terminal modes, and exports.
- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/): Prerequisites, every path setup modifies, PATH setup, and rollback.
- [Documentation index](https://paragon-ux.github.io/Agy-Context-Saver/): Architecture, RTK support matrix, full CLI reference, publishing, and roadmap.

## Related projects

Standalone Antigravity plugins that work alone or together (ACS adds the global hook, RTK, and local transcript layer underneath any session):

- [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator) ([docs](https://paragon-ux.github.io/Agy-Orchestrator/)): Pure skill (`0` hooks, `0` MCP) for single-coordinator coupled coding, live browser checks, and linear cold-context review via `/orchestrate`.
- [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) ([docs](https://paragon-ux.github.io/Agy-Squad/)): Governed `/swarm` boards, `invoke_subagent` cohorts, turnkey review skills (`/pr-review`, `/full-review`, `/day-one-review`), and SHA-256 + transcript-audited evidence bundles.

## License

MIT License. Copyright (c) 2026 paragon-ux.
