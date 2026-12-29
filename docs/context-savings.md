# Context Savings & Benchmarks

Agy-Context-Saver reduces token burn, turn counts, and stdout spillovers over native Google Antigravity across two layers: **Core ACS** keeps active coding sessions lean (zero idle MCP schemas, on-demand agent wiki loading, selective RTK shell compression, bounded file reads, and polling elimination), and **ACS-Transcript** provides a faster transcript engine covering log tracing, token and compaction telemetry, post-compaction recall, and zero-context exports.

This page collects every verified measurement and deterministic ceiling in one place, keeping provider token counts, command-level byte reductions, and enforced guardrails strictly separated.

## Summary at a glance

| Surface | Module | Measured result or enforced ceiling vs. native Antigravity | Evidence type |
| :--- | :--- | :--- | :--- |
| Matched 5-workload suite (coding + transcripts) | Core ACS + ACS-Transcript | **`-46.8%`** non-cache input tokens, **`-82.8%`** cache-read tokens, **`-80.4%`** combined input + cache (`5.09x` fewer), **`-23.7%`** output tokens, **`-66.1%`** tool turns, **`0` vs. `54`** spillovers, **`1.48x`** faster | Matched 10-run ABBA campaign (`5` ACS vs. `5` plugin-isolated Native, `5/5` blind-oracle pass) |
| Matched 4 transcript workloads | ACS-Transcript + Core ACS | **`-48.8%`** non-cache input, **`-84.2%`** cache-read, **`-81.9%`** combined input + cache (`5.54x` fewer), **`-27.1%`** output, **`-71.5%`** tool turns, **`1.59x`** faster | Subset of matched ABBA campaign (`4` ACS vs. `4` Native) |
| Routine repo edit & async test | Core ACS only | **`-54.0%`** delivered bytes (`32.4 KB` vs. `70.3 KB`), **`-6.6%`** non-cache input tokens (`43,702` vs. `46,795`) net of Turn-1 prompt cost | Single matched ABBA pair (see trade-off note below) |
| Noisy shell runner compression | Core ACS (RTK Pre-Gate) | **`-60.4%` to `-96.0%`** output bytes across verified `rtk 1.1.0` `git` and `cargo test` runs; `rg` untouched | Reproducible local `rtk 1.1.0` runs via live `PreToolUse` hook |
| On-demand agent wiki lookup | Core ACS + ACS-Transcript | **`-53.9%`** median wiki bytes loaded per lookup (`31.1 KiB` split into 10 pages `<= 5 KiB`) | Live 8/8 A/B legibility probe (`0` unrelated reads) |
| Idle prompt overhead | Core ACS | `0` MCP tool schemas; `3,394 B` `rules/AGENTS.md` (`-40.0%` vs. v2.1.x); measured `+1,228` Turn-1 input tokens | Live flip-probe + exact file size on disk |
| Workspace file reads & waits | Core ACS | Direct read cap `<= 800` lines / `<= 45 KiB` (`read_many_files` blocked); `0`-turn Pure Yield waits + exponential backoff | Deterministic `PreToolUse` ceilings |
| Markdown conversation export | ACS-Transcript | `0` exported transcript bytes enter model context (returns saved path receipt only) | Deterministic CLI contract |
| 214-step forensic audit (Iteration 9) | ACS-Transcript | **`7.06x`** faster (`47 s` vs. `332 s`), **`-85%`** turns (`7` vs. `47`), **`-65%`** delivered output (`131.3 KB` vs. `372.9 KB`), `25 -> 0` spillovers; `74.4k` peak context (`-63%` vs. Iter 1) | Matched live 214-step audit + preserved Iter 1 to 9 JSONL telemetry |

---

## 1. Matched 5-workload provider token and cache benchmark (ACS vs. Native)

To measure real provider token and prompt-cache impact against native Antigravity (not only delivered stdout bytes), we ran five matched workloads sequentially in ABBA order (`5` ACS vs. `5` plugin-isolated Native with `agy-context` excluded from `PATH`, `0/5` Native `agy-context` executions verified from full logs, same Antigravity reasoning model, `rtk 1.1.0`, Node `22.19.0`). All `10` runs passed blind-oracle core verification (`5/5` ACS, `5/5` Native), with ACS recovering extra verified details missed by Native on `4` of `5` workloads.

Live Turn-1 flip probes measured the exact always-loaded prompt overhead of `rules/AGENTS.md` (`3,394 B`) plus skill metadata at **`+1,228` initial input tokens** (`12,337` and `12,339` ACS vs. `11,110` Native).

### Aggregate provider token, cache, and latency results

| Metric | All 5 workloads (ACS) | All 5 workloads (Native) | Delta (All 5) | 4 transcript workloads (ACS) | 4 transcript workloads (Native) | Delta (Transcript 4) |
| :--- | ---: | ---: | :--- | ---: | ---: | :--- |
| **Non-cache input tokens** | `508,700` | `955,819` | **`-46.8%`** (`5/5` wins) | `464,998` | `909,024` | **`-48.8%`** |
| **Cache-read tokens** | `2,299,601` | `13,342,479` | **`-82.8%`** (`4/5` wins) | `2,074,916` | `13,153,893` | **`-84.2%`** |
| **Combined input + cache** | `2,808,301` | `14,298,298` | **`-80.4%` (`5.09x` fewer)** | `2,539,914` | `14,062,917` | **`-81.9%` (`5.54x` fewer)** |
| **Output tokens (total)** | `123,222` | `161,420` | **`-23.7%`** | `112,906` | `154,956` | **`-27.1%`** |
| **Thinking tokens (subset of output)** | `87,573` | `87,057` | `+0.6%` (flat) | `79,489` | `82,185` | `-3.3%` |
| **Non-thinking output (tool payloads & text)** | `35,649` | `74,363` | **`-52.1%`** | `33,417` | `72,771` | **`-54.1%`** |
| **Total tokens (incl. cache)** | `2,931,523` | `14,459,718` | **`-79.7%` (`4.93x` fewer)** | `2,652,820` | `14,217,873` | **`-81.3%` (`5.36x` fewer)** |
| **Tool turns (tools/turn)** | `43` (`3.93`) | `127` (`1.46`) | **`-66.1%`** | `35` (`4.31`) | `123` (`1.41`) | **`-71.5%`** |
| **Delivered bytes (full log)** | `722.3 KB` | `1,450.9 KB` | **`-50.2%`** (`5/5` wins) | `689.9 KB` | `1,380.5 KB` | **`-50.0%`** |
| **Stdout spillovers** | `0` | `54` | **`-100%`** | `0` | `54` | **`-100%`** |
| **Agent duration** | `644.6 s` | `955.9 s` | **`-32.6%` (`1.48x` faster)** | `566.6 s` | `899.9 s` | **`-37.0%` (`1.59x` faster)** |

### Per-workload breakdown

| Workload | Arm | Non-cache input | Cache read | Combined in + cache | Output tokens | Tool turns | Delivered bytes | Spills | Duration |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **1. Routine repo edit & async test (Core ACS only)** | **ACS** | `43,702` | `224,685` | `268,387` | `10,316` | `8` | `32.4 KB` | `0` | `77.9 s` |
| | Native | `46,795` | `188,586` | `235,381` | `6,464` | `4` | `70.3 KB` | `0` | `56.0 s` |
| **2. Prior-session handoff & lookup** | **ACS** | `34,914` | `109,386` | `144,300` | `10,634` | `5` | `32.2 KB` | `0` | `50.2 s` |
| | Native | `118,218` | `1,219,166` | `1,337,384` | `20,125` | `25` | `220.4 KB` | `10` | `146.5 s` |
| **3. 593-step forensic transcript audit** | **ACS** | `148,211` | `891,126` | `1,039,337` | `39,717` | `11` | `299.2 KB` | `0` | `197.8 s` |
| | Native | `264,319` | `5,376,558` | `5,640,877` | `52,836` | `44` | `518.2 KB` | `19` | `315.5 s` |
| **4. Compacted transcript + spillover recovery** | **ACS** | `65,218` | `150,097` | `215,315` | `23,194` | `5` | `83.6 KB` | `0` | `113.6 s` |
| | Native | `89,616` | `685,289` | `774,905` | `20,456` | `15` | `121.3 KB` | `3` | `115.9 s` |
| **5. Unprompted discovery, lineage & cohort handoff** | **ACS** | `216,655` | `924,307` | `1,140,962` | `39,361` | `14` | `274.9 KB` | `0` | `205.1 s` |
| | Native | `436,871` | `5,872,880` | `6,309,751` | `61,539` | `39` | `520.6 KB` | `22` | `322.0 s` |

**Honest note on Workload 1 (routine coding):** Core ACS cut delivered bytes by `-54.0%` (`32.4 KB` vs. `70.3 KB`) and non-cache input tokens by `-6.6%` (`43,702` vs. `46,795`) even after paying the `+1,228` Turn-1 prompt cost. Because that single ACS run took `8` tool turns vs. `4` on Native (including one ordinary `git` exit-128 command in a non-git fixture while also verifying an extra async test detail Native omitted), cache-read tokens (`224,685` vs. `188,586`) and duration (`77.9 s` vs. `56.0 s`) were higher on that single trial. Across multi-turn workflows where context pressure compounds, cutting turns from `127` to `43` drove the `-82.8%` cache-read reduction.

### Why the benchmark numbers move together

Every major delta above traces directly to three measurable mechanics rather than hidden model shortcuts:

1. **Multiplicative context savings (`-80.4%` combined input + cache):** Each turn re-sends the accumulated conversation prefix as cache-read tokens. Native Antigravity delivered `1,450.9 KB` (`54` stdout spillovers over `~10 KB`) across `127` tool turns (`79` single-call turns, `1.46` tools/turn). ACS cut delivered output by `-50.2%` (`722.3 KB`, `0` spillovers -> `-46.8%` non-cache input) while batching `3.93` tools/turn (`8` single-call turns out of `43`, `-66.1%` tool turns). Halving per-step context growth and cutting turns by `3x` compounds multiplicatively (`~0.53 x ~0.34 = ~0.18`), explaining the `-82.8%` cache-read drop (`2.30M` vs. `13.34M`) and `-80.4%` combined input + cache reduction.
2. **Flat thinking, `-52.1%` less tool/script chatter (`-23.7%` total output):** Provider `output_tokens` includes thinking tokens. Thinking volume stayed virtually identical (`87,573` ACS vs. `87,057` Native, `+0.6%`), and final response lengths were comparable (`23,668` vs. `27,047` chars, `5/5` blind-oracle pass on both). Subtracting thinking leaves **non-thinking output** (tool-call payloads, ad-hoc parsing scripts, and intermediate narration), which dropped **`-52.1%`** (`35,649` vs. `74,363`, `-38,714` tokens) because Native spent `84` extra turns writing multi-line Python and shell scripts to parse raw JSONL and SQLite protobufs while ACS called compact `agy-context transcript` commands.
3. **Round-trip elimination (`7.06x` faster on the 214-step audit; `1.48x` across the 5-workload suite):** On the 214-step audit (`~1.4 MB`, `18,765` lines), Native lacked a transcript search index, line-centered matcher, or masked-error detector, so it ran `47` sequential turns (`43` commands, `25` spillovers) taking `332 s`. The ACS-Transcript engine executed all `31` structured calls (`1` `health`, `5` `query`, `22` batched `step N#C`, `3` auto-clamped `analyze`) locally in `7 s` across `7` turns (`40 s` model think + host gaps = `47 s`), eliminating `40` model round-trips. On the 5-workload suite, ACS's heavier batched turns averaged `12.0 s` median inter-turn latency vs. Native's `6.0 s`, yet cutting `127` tool turns to `43` still reduced total agent duration by `-32.6%` (`1.48x`; `-37.0%` / `1.59x` across the 4 transcript workloads).

---

## 2. Live-session shell compression (Core ACS RTK Pre-Gate)

Core ACS pre-gates `run_command` segments (`AGY_RTK_MODE=pregate`) and routes only high-volume test, build, lint, container, and `git status`/`push`/`pull`/`fetch` runners through `rtk 1.1.0`. Precision inspection commands (`rg`, `grep`, `find`, `ls`, `git diff`, `git log`, workspace `cat`/`head`/`tail`), pipes, redirects, and machine-readable outputs (`--json`, `--porcelain`, explicit `--reporter`) run natively with zero RTK overhead.

Each row below was verified end-to-end through `scripts/execution-guard-hook.mjs` and measured on Linux x64 with `rtk 1.1.0` (`NO_COLOR=1`, `CARGO_TERM_COLOR=never`) using clean temporary Git and Rust fixtures:

| Command (hook decision) | Raw output | With `rtk 1.1.0` | Byte reduction | Signal preserved |
| :--- | ---: | ---: | ---: | :--- |
| `git status` (10 modified, 5 untracked; rewritten) | `737 B` (`26` lines) | `292 B` (`16` lines) | **`-60.4%`** | Exit `0`; branch header and every file path kept |
| `git pull origin main` (6 files updated; rewritten) | `364 B` (`12` lines) | `17 B` (`1` line) | **`-95.3%`** | Exit `0`; prints `ok 6 files +6 -6` |
| `cargo test` (20 passing unit tests; rewritten) | `998 B` (`33` lines) | `40 B` (`1` line) | **`-96.0%`** | Exit `0`; prints `cargo test: 20 passed (2 suites, 0.00s)` |
| `cargo test` (19 pass, 1 fail; rewritten) | `1,177 B` (`42` lines) | `373 B` (`11` lines) | **`-68.3%`** | Exit `101`; keeps panic location, assertion diff, summary, and `rtk recall` ID |
| `rg foo src/` (control; untouched) | Lossless native | Untouched | `0%` (by design) | Zero RTK subprocess overhead; exact match output |

Short commands that emit minimal progress lines (such as pushing one commit to a local bare remote: `74 B` raw vs. `82 B` through RTK) do not shrink further, and savings scale up on larger test suites and multi-package builds. See [RTK support matrix](RTK-SUPPORT-MATRIX.md) for the full Pre-Gate allowlist and bypass rules.

---

## 3. Idle prompt overhead, on-demand agent wiki, and enforced ceilings

Every byte in the system prompt is re-sent on every model turn. Agy-Context-Saver keeps always-loaded context small and enforces hard ceilings on oversized reads and polling loops:

| Component | Prior baseline | Current | Effect |
| :--- | ---: | ---: | :--- |
| MCP tool schemas on idle turns | v1.x MCP server tools | `0` schemas | Zero tool-schema tax on routine turns |
| Always-loaded `rules/AGENTS.md` | `5,661 B` (v2.1.x) | `3,394 B` | `-40.0%` smaller rulebook (`+1,228` measured Turn-1 input tokens with skill metadata) |
| Bundled `SKILL.md` entry page | `15.1 KiB` (v2.1.x) | `3,106 B` (`475 B` frontmatter) | Keeps `<skills>` metadata compact |
| Local `context-governance` references | `31.1 KiB` (`2` monolithic files) | `10` pages (`2,892 B` to `4,515 B`, capped `<= 5 KiB`) | **`-53.9%`** median wiki bytes loaded per lookup (`8/8` live A/B probe, `0` unrelated reads, `0` Turn-1 loads) |
| Workspace file reads | Unbounded full-file dumps | `<= 800` lines / `<= 45 KiB` direct (`read_many_files` blocked) | Prevents multi-megabyte reads from inflating every subsequent turn (`-54.0%` delivered bytes on Workload 1; `166` vs. `1,210` lines on holdout file inspection) |
| Background task & subagent waits | Repeated status polling doomloops | `0`-turn Pure Yield + `30 s -> 600 s` / `180 s -> 600 s` backoff | Every eliminated polling turn avoids re-sending the entire accumulated context window (`0` polling violations across all benchmark runs) |
| Markdown conversation export | Pasting logs into chat | Writes `~/.gemini/transcripts/<id>.md`, returns path only | `0` exported transcript bytes enter model context |

---

## 4. 214-step forensic audit progression (ACS-Transcript)

In a matched 214-step live audit (~1.4 MB raw log, 18,765 lines) using the same Antigravity reasoning model, setup, and prompt across nine CLI iterations (Iteration 9 improves on Iteration 8's three-run median of `78 s` and `191.5 KB`):

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](assets/transcript-cli-benchmark.svg)

| Metric | Native (no ACS) | Iter 1 | Iter 8 (`N=3` median) | Iteration 9 (final) | Change |
| :--- | ---: | ---: | ---: | ---: | :--- |
| Wall time | `332 s` | `205 s` | `78 s` | **`47 s`** | **`7.06x` faster** vs. native |
| Model turns | `47` | `19` | `7` | **`7`** | **`-85%`** vs. native |
| Delivered output | `372.9 KB` | `435.7 KB` | `191.5 KB` | **`131.3 KB`** | **`-65%`** vs. native |
| Terminal spillovers (`> ~10 KB`) | `25` | `12` | `0` | **`0`** | **`-100%`** (`9,200 B` inline cap) |
| Non-cache input tokens | n/a* | `200,284` | `103,467` | **`74,393`** | **`-63%`** vs. Iter 1 |
| Cache-read tokens | n/a* | `1,754,116` | `311,285` | **`268,218`** | **`-85%`** vs. Iter 1 |
| Combined input + cache | n/a* | `1,954,400` | `422,210` | **`342,611`** | **`-82%`** vs. Iter 1 |
| Output tokens | n/a* | `46,926` | `38,206` | **`26,710`** | **`-43%`** vs. Iter 1 |
| Peak context tokens | n/a* | `200,251` | `103,458` | **`74,384`** | **`-63%`** vs. Iter 1 |

*\*The original isolated no-ACS Native profile logs for the 214-step audit were not retained, so Native token counts are marked `n/a`; see Section 1 above for full paired ACS vs. Native provider token and cache comparisons across 5 workloads, and [ACS-Transcript vs. native Antigravity](transcript-cli.md) for all nine iterations.*

---

## 5. Methodology, caveats, and open benchmarks

- **Headless execution and sample size (Section 1):** All 10 runs in the 5-workload ABBA campaign executed sequentially in headless CLI mode (`--dangerously-skip-permissions`, auto-approving `force_ask` prompts so interactive approval wait time is excluded) at `N=1` per workload pair on the same Antigravity reasoning model.
- **Bytes vs. billed tokens:** Command-level RTK measurements (Section 2) report serialized stdout/stderr bytes, not provider tokens; provider token and cache counts in Sections 1 and 4 come directly from Antigravity's JSONL step telemetry (`input_tokens`, `cache_read_tokens`, `output_tokens`).
- **Open benchmark:** A multi-run (`N >= 3`) heavy-build and noisy-test-suite coding benchmark measuring cumulative Core ACS tokens across multi-turn feature implementations (combining RTK test compression, file bounds, and background waits) is tracked as a follow-up benchmark using `agy-context transcript health` telemetry.

## Related guides

- [Core ACS guide](core-acs/index.md): Live-session protection, RTK routing, file bounds, and timers.
- [ACS-Transcript guide](transcript/index.md): All 8 commands, telemetry, and exports.
- [ACS-Transcript vs. native Antigravity](transcript-cli.md): Full nine-iteration transcript benchmark.
- [RTK support matrix](RTK-SUPPORT-MATRIX.md): RTK version policy, Pre-Gate allowlist, and configuration.
- [Installation and setup](installation.md): Prerequisites, what setup modifies, and rollback.
