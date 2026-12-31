<p align="center">
  <img src="https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/assets/logo.svg" width="140" alt="Agy-Context-Saver shield crest">
</p>

<h1 align="center">Agy-Context-Saver</h1>

<p align="center"><strong>Stop leaking your context window. Recall any turn after compaction.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/agy-context-saver"><img src="https://img.shields.io/npm/v/agy-context-saver.svg" alt="npm version"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://paragon-ux.github.io/Agy-Context-Saver/"><img src="https://img.shields.io/badge/docs-Zensical-4f46e5.svg" alt="Docs"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml"><img src="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql"><img src="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql/badge.svg" alt="CodeQL"></a>
</p>

Long Google Antigravity sessions hit compaction early when four context leaks compound across turns: verbose build and test output, full-file dumps, status-polling doomloops, and raw log reads. **Agy-Context-Saver** plugs all four with zero MCP servers and zero wire proxies. In matched `N=3` multi-file coding and audit benchmarks (`162 KB` to `265 KB` across 5 to 8 files; 18 runs), Core ACS Visual Context Pack cut fresh non-cache input tokens by **51.9%** and average peak context occupancy by **53.2%** (up to **64.1%** median reduction on 8-file reads) with **9/9** pair wins at **99/99** rubric accuracy. Across 4 matched transcript workloads, ACS-Transcript cut combined input and cache tokens by **81.9%** (48.8% less non-cache input, 84.2% fewer cache reads) and ran **1.59x faster** end-to-end; on a 214-step forensic audit, its tool phase finished **7.06x faster** before final report write (47 s vs. 332 s).

One install ships two modules. **Core ACS** combines live-session guardrails, [RTK](https://github.com/rtk-ai/rtk), and pure-Node Visual Context Packing (`agy-context pack`). **ACS-Transcript** is a local transcript engine for log tracing, cross-surface search, token and compaction telemetry, post-compaction recall, visual timeline indexes (`export --visual`), and Markdown exports that stay out of model context.

## Quickstart

Requires Node.js 22+ and Google Antigravity Desktop 2.0+ or `agy` CLI on Linux, macOS, and Windows (zero external npm dependencies; maintainer tests on `agy` 1.6.1). Setup reuses RTK 1.1.0+ or downloads a SHA-256-verified binary. Run `agy-context setup` (not `agy plugin install` alone) to register the global hook, CLI shims, and RTK, then reload Antigravity after setup or uninstall.

```bash
npx --package=agy-context-saver agy-context setup
npx --package=agy-context-saver agy-context status
```

Full file audit: [What setup changes on your machine](https://paragon-ux.github.io/Agy-Context-Saver/installation/#what-setup-changes-on-your-machine).

### To undo it

```bash
# Pause live hook (standalone transcript commands stay active; resume with: agy plugin enable agy-context-saver)
agy plugin disable agy-context-saver

# Remove hooks, shims, and registration (add --restore-backups to restore prior hooks or legacy v1.x MCP entries)
npx --package=agy-context-saver agy-context uninstall
```

Other plugins' hooks, third-party MCP servers, and pre-existing user RTK binaries and config stay untouched by uninstall. Reload Antigravity after uninstalling.

## What you type & what your agent sees

**What you type:** Nothing new. Chat and run builds or tests normally while Core ACS guards tool calls. Ask for prior work ("what command did I run before compaction?", "export this conversation as Markdown") and the model runs `agy-context transcript` automatically. You can also run the 6 standalone commands directly in a terminal (for example, `agy-context transcript list`), while 2 more handle in-session `jq` analysis and live child access governance.

**What your agent sees:** Always-loaded `rules/AGENTS.md` (3.4 KB), 11 on-demand reference pages (5 Core ACS, 6 ACS-Transcript), and short hints on oversized reads or polling loops. For bulk code reads (`>= 24 KiB`), it packs source files into line-numbered PNG pages plus a verbatim factsheet (`agy-context pack`). For transcripts, it receives structured summaries with step/line pointers, masked exit-0 error detection, and token/compaction telemetry instead of raw JSONL.

## What you get over native Antigravity

### Core ACS: execution control and doom-loop prevention

Core ACS runs as an application-layer `PreToolUse` guardrail (not an OS security sandbox) before each governed tool call without replacing Antigravity's shell, file, or task tools.

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/default-vs-context-saver.svg)

- Core ACS routes noisy test runners, linters, package installs, `cargo`, `go`, `docker`, `kubectl`, and `git status/push/pull/fetch` through RTK (>= 1.1.0), cutting small local `git` and `cargo test` smoke fixtures by 60% to 96%. Precision inspection tools (`rg`, `grep`, `find`, `ls`, `wc`, `diff`, `git diff/show/log`), pipes, and machine-readable flags (`--json`, `--porcelain`) pass through untouched. Set `AGY_RTK_MODE=off` to bypass RTK while keeping other guards active.
- Ordinary workspace files up to 800 lines and 45 KiB open in a single read. Larger files require explicit slices of up to 800 lines. For bulk multi-file comprehension (`>= 24 KiB`), `agy-context pack <paths>` (and automatic `read_many_files` packing on Tier-1 vision models; disable with `AGY_PX_MODE=off`) renders full line-numbered source code into `1568x720` Spleen 5x8 PNG pages plus a deterministic verbatim factsheet (`[REGEXES]`, `[CONSTANTS]`, `[LOOP_BOUNDS]`, `[UNICODE_VERBATIM]`, `[TOKENS]`) using Node's built-in `zlib` and a 5.4 KB gzipped atlas. Unlike AST skeletons, every function body and helper stays on the page, while edits still use targeted text `read_file` before `edit_file`. No MCP server or API proxy is used.
- Repeated polls of a running background task hit an exponential backoff floor (0s, 30s, 75s, 188s, 469s, capped at 600s), keeping agents waiting for completion notices instead of spinning in polling loops. Direct subagents allow one initial expected-completion timer (>= 30s) bound to a strict subagent UUID, after which repeat stall watchdogs step at 180s, 450s, and 600s. Reading raw `RUNNING` task logs stays blocked, and five cumulative premature denials trigger confirmation.
- Protected edits stop accidental modifications to hook files, state files, `hooks.json`, and Antigravity conversation databases. Edits under `benchmarks/` or `scoring/` prompt for confirmation unless `AGY_DISABLE_BENCHMARK_GUARD=1` is set. When JSONL logs lack a host-internal detail (HTTP 429s, rewritten args, or pre-fork rows), unrestricted top-level sessions can run read-only SQLite diagnostics (`mode=ro`); Core ACS denies mutations, bulk copies, and non-read-only opens.
- Parent sessions can inspect child cohorts (`agy-context transcript health --parent`, reporting child status, errors, and token summaries) and restrict which transcripts child subagents and `/swarm` workers may read using `agy-context transcript access` (`open`, `allowlist`, `self-only`, or `deny`) or a first-line directive in the child's prompt.

### High-speed transcript engine (214-step forensic audit)

On a ~1.4 MB (18,765-line) Antigravity log pair with the same reasoning model, ACS-Transcript ran the forensic tool phase **7.06x faster** (47 s vs. 332 s before final report write; N=1 final run, prior N=3 median 78 s / 4.26x). It finished in **85% fewer turns** (6 tool turns / 7 total vs. 47), delivered **65% less output** (131.3 KB vs. 372.9 KB), and triggered **0 vs. 25 stdout spillovers** above Antigravity's ~10 KB inline cutoff.

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/transcript-cli-benchmark.svg)

### Matched Core ACS Visual Pack benchmark (`N=3`, multi-file coding & audits)

We ran 3 matched multi-file workloads (`162 KB` to `265 KB`, 5 to 8 real files each) for `N=3` iterations in alternating order on `gemini-4-neon-high` (9 ACS vs. 9 plugin-isolated native runs, headless; iteration 2 flipped run order across all 3 workloads). None of the prompts mentioned `agy-context pack`; the ACS arm selected `agy-context pack` spontaneously on **9/9** runs (`0/9` on native), including reading the edited target file as text alongside packed PNGs for the 4 context files in the feature-edit task. Both arms scored **99/99** across automated functional and exact-value rubric checks:

| Metric (pooled across 9 ACS vs. 9 Native runs) | Native Antigravity | Core ACS Visual Pack | Delta (`N=3` suite median / wins) |
| :--- | ---: | ---: | :--- |
| Non-cache fresh input tokens | `752,698` | `361,995` | **`-51.9%`** (`2.08x` fewer; median `-50.7%`, `9/9`) |
| Average peak context occupancy | `76,262` | `35,692` | **`-53.2%`** (`2.14x` smaller; `-64.1%` median on 8-file read, `9/9`) |
| Combined input + cache tokens | `1,615,912` | `1,146,764` | **`-29.0%`** (median `-29.1%`, `9/9`) |
| Output tokens (total / thinking) | `27,211` / `18,396` | `52,469` / `37,045` | `+92.8%` / `+101.4%` (`0/9`) |
| Est. net billable tokens (`1 : 0.1 : 5`) | `975,074` eq | `702,817` eq | **`-27.9%`** (`-40.1%` median on 8-file read, `9/9`) |
| Est. net billable tokens (`1 : 0.1 : 8`) | `1,056,707` eq | `860,224` eq | **`-18.6%`** (`-31.9%` median on 8-file read, `8/9`) |
| Automated rubric score | `99 / 99` | `99 / 99` | Parity (`100%`) |
| End-to-end duration (short 2 to 5 turn tasks) | `236.0 s` | `467.1 s` | `1.98x` slower (median `158.3 s` vs. `80.2 s`) |

Honest trade-off: decoding dense `5x8` pixels adds one packing turn and roughly doubles thinking tokens and wall-clock time on short 2 to 5 turn tasks. Even on those short runs, cutting fresh input by `51.9%` yields an estimated `27.9%` net cost drop at `1 : 0.1 : 5` (`9/9` wins, scaling to `-40.1%` median on the 8-file trace) and `18.6%` at `1 : 0.1 : 8` (`8/9` wins), while keeping peak context `2.1x` to `2.8x` smaller delays compaction and compounds cache savings across longer coding sessions. Supported Tier-1 vision profiles cover Gemini 4, Gemini Helium, Gemini 3.6 to 3.8 Flash, Claude Opus 5.6 (spaced), and Claude Fable 5; weaker vision models stay on plain text unless `--force` is passed.

### Matched transcript benchmark (provider tokens & prompt cache)

We ran 4 matched transcript workloads in alternating order on the same model (4 ACS vs. 4 plugin-isolated native runs). Both arms passed 4/4 blinded factual checks, and ACS recovered verified details that native missed on 3 of 4 workloads:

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
- **Fixed prompt footprint:** Registers `0` MCP tool schemas (`+1,228` to `+1,257` measured Turn-1 input tokens for always-loaded `rules/AGENTS.md` + skill metadata). Short, clean 4-turn edits over small files do not pay back that upfront cost immediately; Core ACS targets multi-turn sessions, noisy test/build suites, large files, and async waits.

Full tables and methodology: [Why the benchmark numbers move together](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/#why-the-benchmark-numbers-move-together).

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
