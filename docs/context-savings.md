# Context Savings & Benchmarks

!!! info "Research paper & primary datasets"
    The two core empirical contributions on this page (ACS-Transcript prefix-compounding reduction and Visual Context Pack `7x11` density ablation) are consolidated with literature review, formal cost models, and threats to validity in **[Breaking Prefix Compounding and Visual Squinting in Coding Agents](paper.md)** ([LaTeX PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf)).

Agy-Context-Saver reduces token burn, turn counts, and stdout spillovers over native Google Antigravity across two layers: **Core ACS** keeps active coding sessions lean (zero idle MCP schemas, on-demand agent reference pages, selective RTK shell compression, pure-Node Visual Context Packing for bulk multi-file reads, bounded file reads, and polling elimination), and **ACS-Transcript** provides a high-speed local transcript engine covering log tracing, token and compaction telemetry, post-compaction recall, visual sanitized timeline indexes, and Markdown exports that stay out of model context.

This page collects every verified measurement and deterministic ceiling in one place, keeping provider token counts, command-level byte reductions, and enforced guardrails strictly separated.

## Summary at a glance

| Surface | Module | Measured result or enforced ceiling | Evidence type |
| :--- | :--- | :--- | :--- |
| 3 matched multi-file coding & audit workloads (`162 KB` to `265 KB`, `N=3`) | Core ACS (Visual Pack) | **`-51.9%`** non-cache input (`2.08x` fewer, `9/9`), **`-53.2%`** avg peak context (`-64.1%` median on 8-file read, `9/9`), **`-29.0%`** combined input + cache (`9/9`), **`-27.9%`** est. billable tokens (`1 : 0.1 : 5`, `9/9`), `99/99` rubric parity; `+92.8%` output tokens and `1.98x` duration on short runs (`v3.0.x` `6x9` baseline) | Alternating-order matched `N=3` campaign (`9` ACS vs. `9` plugin-isolated Native on `gemini-4-neon-high`, `0` prompt hints) |
| 5-model x 5-arm `6x9` vs. `7x11` density ablation (`123.9 KB`, 7 JS + Rust files, `37` runs) | Core ACS (Visual Pack `v3.1.0`) | **`12/12` (`100%`)** exact `25/25` on Gemini 4 at `7x11` (up from `0/12` at `6x9`); **`-24.3%`** (`pure`) / **`-30.5%`** (`<= 60`L slices) pooled billable cost (`1 : 0.1 : 5`) vs. Native across 5 models (`+44.0%` at `6x9`); **`1.14x` / `1.28x` faster** than Native; **`-42.7%`** avg peak context (`pure`) | 37/37 stream-audited headless runs (`gemini-4-neon-high`, `carbon`, `helium`, `hydrogen`, `claude-opus-5-5-high`, `N=3` on Neon and Carbon; [full study](visual-pack-benchmark.md)) |
| 4 matched transcript workloads | ACS-Transcript + Core ACS | **`-81.9%`** combined input + cache (`5.54x` fewer), **`-48.8%`** non-cache input, **`-84.2%`** cache reads, **`-71.5%`** turns, **`0` vs. `54`** spills, **`1.59x`** end-to-end faster | Alternating-order matched campaign (`4` ACS vs. `4` plugin-isolated Native, `4/4` blinded rubric pass) |
| Full 5-workload suite (incl. 1 routine coding pair) | Core ACS + ACS-Transcript | **`-80.4%`** combined input + cache (`5.09x` fewer), **`-46.8%`** non-cache input, **`-82.8%`** cache reads, **`-23.7%`** output, **`1.48x`** faster | Alternating-order matched campaign (`5` ACS vs. `5` Native, `5/5` blinded rubric pass) |
| 1 routine repo edit & async test (`N=1`) | Core ACS only | **`-54.0%`** bytes (`32.4 KB` vs. `70.3 KB`), **`-6.6%`** non-cache input (after Turn-1 prompt cost); **`+14.0%`** combined input + cache, **`+59.6%`** output, `8` vs. `4` turns, `77.9 s` vs. `56.0 s` | Single matched pair (see break-even note below) |
| 214-step forensic audit (speed) | ACS-Transcript | **`7.06x`** faster audit tool phase (`47 s` vs. `332 s` before final report write, `N=1` final; `N=3` prior median `78 s`, `4.26x`), **`-85%`** turns (`6` tool / `7` total vs. `47`), **`-65%`** bytes (`131.3 KB` vs. `372.9 KB`), `25 -> 0` spills | Matched live 214-step audit + preserved prototype-to-release JSONL telemetry |
| Noisy shell runner smoke tests | Core ACS (RTK Pre-Gate) | **`-60.4%` to `-96.0%`** output bytes on small local `git` and `cargo test` fixtures (`364 B` to `1.2 KB` raw); `rg` untouched | Reproducible local `rtk 1.1.0` runs via live `PreToolUse` hook |
| Idle prompt & on-demand reference pages | Core ACS + ACS-Transcript | `0` MCP schemas (`+1,228` to `+1,257` measured Turn-1 input tokens for `3,394 B` `rules/AGENTS.md` + skill metadata, `-40.0%` vs. `v2.1.x`); **`-53.9%`** median lookup bytes vs. `v2.1.x` monolithic files | Live Turn-1 flip-probe + live 8/8 A/B legibility probe |
| Workspace file reads & background waits | Core ACS | Direct read cap `<= 800` lines / `<= 45 KiB`; `read_many_files` auto-pack (`>= 64 KiB`) and explicit `agy-context pack` (`>= 24 KiB`); `0`-turn waits + exponential backoff | Deterministic `PreToolUse` ceilings |
| Markdown conversation export | ACS-Transcript | `0` exported transcript bytes enter model context (returns saved path receipt only) | Deterministic CLI contract |

---

## 1. Matched Core ACS Visual Context Pack benchmark (`N=3`, multi-file coding & audits)

![Core ACS Visual Context Pack vs. Native File Reading N=3 Benchmark](assets/visual-pack-benchmark.svg)

To evaluate Core ACS outside of transcript forensics, we ran 3 matched multi-file workloads (`162 KB` to `265 KB` across 5 to 8 real repository source files) sequentially for `N=3` full iterations (`9` ACS vs. `9` plugin-isolated Native runs, `18` total runs) in alternating order on `gemini-4-neon-high` (iteration 2 flipped the run order across all 3 workloads; strict isolation via `agy plugin disable/enable agy-context-saver` with `agy-context` stripped from `PATH`, `agy --no-server -p --output-format json --dangerously-skip-permissions`). None of the prompts mentioned `agy-context pack`; the ACS arm discovered and invoked `agy-context pack` spontaneously from `rules/AGENTS.md` on **9 of 9 runs** (`0/9` on Native).

On the same model, a Turn-1 flip probe (`Reply with one word: OK`) measured the exact always-loaded overhead of `rules/AGENTS.md` (`3,394 B`) plus skill metadata at **`+1,257` initial input tokens** (`17,193` ACS vs. `15,936` Native, `0` MCP schemas).

### Aggregate provider token, context, cost, and latency results (`N=3`, 18 runs)

| Metric | Core ACS Visual Pack (9 runs) | Native Antigravity (9 runs) | Pooled delta (wins) | `N=3` suite median‡ (ACS vs. Native) |
| :--- | ---: | ---: | :--- | :--- |
| **Non-cache fresh input tokens** | `361,995` | `752,698` | **`-51.9%`** (`2.08x` fewer, `9/9`) | `116,941` vs. `237,293` (**`-50.7%`**) |
| **Cache-read tokens** | `784,769` | `863,214` | **`-9.1%`** (`7/9`) | `260,895` vs. `302,901` (**`-13.9%`**) |
| **Combined input + cache** | `1,146,764` | `1,615,912` | **`-29.0%`** (`1.41x` fewer, `9/9`) | `377,836` vs. `533,223` (**`-29.1%`**) |
| **Average peak context occupancy** | `35,692` | `76,262` | **`-53.2%`** (`2.14x` smaller, `9/9`) | `35,193` vs. `75,409` (**`-53.3%`**) |
| **Output tokens (total)** | `52,469` | `27,211` | `+92.8%` (`0/9`) | `17,418` vs. `8,966` (`+94.3%`) |
| **Thinking tokens (subset of output)** | `37,045` | `18,396` | `+101.4%` (`0/9`) | `12,273` vs. `6,080` (`+101.9%`) |
| **Non-thinking output (tool payloads & text)** | `15,424` | `8,815` | `+75.0%` (`0/9`) | `5,145` vs. `2,886` (`+78.3%`) |
| **Est. net billable tokens (`1 : 0.1 : 5`)** | `702,817` eq | `975,074` eq | **`-27.9%`** (`9/9`) | `230,121` vs. `315,886` (**`-27.2%`**) |
| **Est. net billable tokens (`1 : 0.1 : 8`)** | `860,224` eq | `1,056,707` eq | **`-18.6%`** (`8/9`) | `284,784` vs. `344,203` (**`-17.3%`**) |
| **Automated rubric score** | `99 / 99` | `99 / 99` | Parity (`100%`) | `33/33` across every run |
| **Tool turns / End-to-end duration** | `36` / `467.1 s` | `21` / `236.0 s` | `+15` turns / `1.98x` slower | `12` / `158.3 s` vs. `7` / `80.2 s` (`1.97x`) |

*‡Each row in the `N=3` suite median column reports its own independent median across the three full suite iterations, so additive rows (such as non-cache input + cache read, or thinking + non-thinking output) do not necessarily sum to the independent median of their combined row. Estimated net billable equivalents (`eq`) weight non-cache input at `1`, cache-read tokens at `0.1`, and output tokens at `5` (or `8`).*

### Per-workload `N=3` median breakdown

| Workload (`N=3` alternating order) | Arm | Rubric (`3` runs) | Median non-cache in | Median cache read | Median peak context | Median output (`thinking`) | Est. billable (`1:0.1:5`) | Median turns / dur |
| :--- | :--- | :---: | ---: | ---: | ---: | ---: | ---: | :---: |
| **1. 6-file security & governance audit (`167` to `169 KB`)** | **ACS** | `42/42` | `36,836` (`-45.6%`) | `70,728` | `34,285` (`-49.3%`) | `7,093` (`5,378`) | `78,745` (`-17.4%`) | `4` / `58.3 s` |
| | Native | `42/42` | `67,691` | `75,149` | `67,690` | `4,019` (`3,095`) | `95,301` | `2` / `30.4 s` |
| **2. 5-file comprehension + edit & verify (`162` to `163 KB`)** | **ACS** | `15/15` | `39,871` (`-42.5%`) | `123,131` | `35,632` (`-39.1%`) | `4,950` (`3,167`) | `77,228` (`-18.7%`) | `5` / `48.3 s` |
| | Native | `15/15` | `69,358` | `127,372` | `58,481` | `2,226` (`1,230`) | `94,936` | `3` / `25.6 s` |
| **3. 8-file cross-module limits trace (`245` to `265 KB`)** | **ACS** | `42/42` | `38,486` (`-61.5%`) | `55,894` | `35,939` (`-64.1%`) | `5,706` (`4,087`) | `74,048` (`-40.1%`) | `3` / `45.8 s` |
| | Native | `42/42` | `100,027` | `100,380` | `100,026` | `2,751` (`1,755`) | `123,592` | `2` / `23.4 s` |

### Why Visual Context Pack works (and where its trade-offs sit)

- **Full-body comprehension without skeleton blindness:** Across all 3 iterations of Workload 2, the ACS agent read the single edited file (`lib/backoff.mjs`) directly as verbatim text in parallel with running `agy-context pack` on the 4 context files (`6` to `7` PNG pages), then loaded all PNGs in parallel via native `read_file` (`MediaResolution: "high"`), reused the exact existing helpers with zero duplicated logic, and passed `check-syntax.mjs`, functional assertions, and `test-px-core.mjs` on the first edit (`15/15` across `3/3` runs).
- **Savings scale with context size:** Moving from 5 to 6 files (`162` to `169 KB`) up to 8 files (`245` to `265 KB`), median fresh-input reduction rises from `-42.5%` / `-45.6%` to **`-61.5%`**, peak context reduction rises to **`-64.1%`** (`35,939` vs. `100,026`), and net estimated billable savings rise to **`-40.1%`** (`1 : 0.1 : 5`) and **`-31.9%`** (`1 : 0.1 : 8`).
- **Code-tuned factsheet closes dense-pixel failure modes:** In an earlier blind pure-pixel test with no factsheet (`85.6 KB` across 3 files on `gemini-4-neon-xhigh`), pixel-only reading scored `24/28` exact hits, missing one un-factsheeted numeric constant (`15` vs. `30`), two dense regex literals, and one `<` vs. `<=` loop bound. Binding `[REGEXES]`, `[CONSTANTS]`, `[LOOP_BOUNDS]`, and `[UNICODE_VERBATIM]` directly inside `lib/px-core.mjs`'s factsheet (`1.3 KB` inline) closed all 4 misses, yielding `99/99` exact rubric parity across all 18 matched runs.
- **Honest speed vs. token trade-off & two-tier floor calibration:** Packing adds one shell turn before `read_file`, and on the pre-`v3.1.0` `6x9` layout tested in this `N=3` campaign, reading dense pixels roughly doubled model thinking tokens (`37,045` vs. `18,396`, `+101.4%`), raised non-thinking output (`+75.0%`), and increased wall-clock time (`467.1 s` vs. `236.0 s`, `1.98x`) on short 2 to 5 turn tasks. (As shown in Section 1b below, `v3.1.0`'s widened `7x11` cell geometry and boundary-aware wrapping reversed that squinting penalty on the cross-model stress benchmark, dropping thinking tokens below native text.) To avoid negative billable ROI on small payloads where the extra packing turn outweighs fresh-input savings, Core ACS sets a conservative **`>= 64 KiB` spontaneous / `read_many_files` auto-pack floor** (requiring `>= 35%` estimated raw input reduction across full required pages and rendered slices) while keeping explicit CLI `agy-context pack` usable down to `>= 24 KiB` (or any size with `--force`). Use plain text `read_file` for small files or latency-sensitive 1-turn lookups; use Visual Context Pack on multi-file comprehension (`>= 64 KiB`) and long coding sessions where cutting peak context by `2.1x` to `2.8x` preserves headroom before compaction and cuts billable token burn by `17%` to `40%` at `1 : 0.1 : 5` (`6%` to `32%` at `1 : 0.1 : 8`).
- **Zero-MCP design rationale:** A live Antigravity CLI probe confirmed that MCP `type: "image"` tool responses are offloaded to disk (`.system_generated/steps/<N>/media_0.png`) anyway, requiring a second `read_file` turn. Keeping Visual Context Pack CLI-first eliminates resident MCP processes, keeps Turn-1 MCP schemas at `0`, and relies on locally allowlisted native `read_file` (`MediaResolution: "high"`, zero cloud safety review latency).

### 1b. Cross-model `6x9` vs. `7x11` density ablation (`v3.1.0`, 37 runs across 5 models)

To test why tight `6x9` rendering inflated thinking tokens and caused errors on long expressions and confusable glyphs, we ran a reproducible 5-model x 5-arm ablation (`scripts/bench-visual-pack.mjs`) on a `123.9 KB` (`3,918`-line) 7-file JavaScript and Rust fixture scored against a 25-point automated JSON oracle (`37/37` stream-audited runs, including `N=3` iterations on `gemini-4-neon-high` and `gemini-4-carbon-high`).

| Arm (`Iter 1`, pooled across all 5 models) | Exact `25/25` | Total score | Pooled billable (`1 : 0.1 : 5`) | Delta vs. Native | Pooled billable (`1 : 0.1 : 8`) | Avg peak context | Total duration |
| :--- | :---: | :---: | ---: | :---: | ---: | ---: | ---: |
| **`native`** (plain text, `7` files) | `5/5` | `125/125` | `938,668` | baseline | `1,280,665` | `68,317` | `625.4 s` |
| **`v30_6x9_blind`** (`6x9`, `8` pg, blind wrap) | `0/5` | `74/125` | `1,351,907` | `+44.0%` | `2,051,180` (`+60.2%`) | `33,852` (`-50.4%`) | `1,265.6 s` (`0.49x`) |
| **`p1_6x9_smart`** (`6x9`, `8` pg, boundary wrap) | `0/5` | `95/125` | `867,615` | `-7.6%` | `1,264,716` (`-1.2%`) | `37,851` (`-44.6%`) | `687.5 s` (`0.91x`) |
| **`v31_7x11_pure`** (`7x11`, `12` pg, zero reads) | `4/5` (`4/4` Gemini 4) | `124/125` | `710,739` | **`-24.3%`** | `1,016,973` (**`-20.6%`**) | `39,153` (`-42.7%`) | `548.6 s` (**`1.14x`**) |
| **`v31_7x11_cal`** (`7x11`, `12` pg + `<= 60`L slices) | **`5/5`** | **`125/125`** | **`652,412`** | **`-30.5%`** | **`911,237`** (**`-28.8%`**) | `44,299` (`-35.2%`) | **`488.9 s`** (**`1.28x`**) |

- **Widening cell geometry lowered cost and latency:** Although `7x11` renders `50%` more PNG pages (`12` vs. `8`), eliminating `1 px` glyph squinting cut Gemini 4 thinking tokens `-49.4%` vs. `v30_6x9_blind` (`-15.9%` vs. native on `v31_7x11_pure`, `-31.6%` on `v31_7x11_cal`) and achieved **`12/12` (`100%`)** exact `25/25` passes across all four Gemini 4 models (including `3/3` on Neon at `-30.2%` median billable cost and `3/3` on Carbon at `-22.7%` median billable cost).
- **Claude Opus 5.5 High recovered at `7x11`:** Opus scored `15/25` (`2.67x` native cost, `516.9 s`) on `v30_6x9_blind` and `12/25` (`1.38x` native cost) on `p1_6x9_smart`, then jumped to `24/25` (`-34.3%` cost, `73.9 s`, missing only one un-factsheeted string `"vault_bypass"`) on `v31_7x11_pure` and `25/25` (`-35.2%` cost, `58.6 s`) on `v31_7x11_cal`. Automatic packing remains gated to Gemini 4 in `v3.1.0`; evaluating a `7x11` profile for Claude is tracked for `v3.2.0`.

Full per-model tables, `N=3` flagship variance bounds, retry transparency notes, and reproduction commands live in [Visual Context Pack: Cross-Model Density Ablation Benchmark](visual-pack-benchmark.md).

---

## 2. Matched 5-workload transcript benchmark (ACS vs. Native)

To measure provider token and prompt-cache impact against native Antigravity (not only delivered stdout bytes), we ran five matched workloads sequentially in alternating ACS/Native order (`5` ACS vs. `5` plugin-isolated Native with `agy-context` excluded from `PATH`, `0/5` Native `agy-context` executions verified from full logs, same Antigravity reasoning model, `rtk 1.1.0`, Node `22.19.0`, `agy -p --output-format json`). All `10` runs passed blinded factual rubric checks (`5/5` ACS, `5/5` Native), with ACS recovering extra verified details missed by Native on `4` of `5` workloads (an async test case on Workload 1, a rewritten command on Workload 2, a masked `|| true` failure plus HTTP `429` errors on Workload 3, and a hidden fork gap plus file path on Workload 4).

Live Turn-1 flip probes (toggling only `agy-context-saver` on/off on an identical prompt) measured the exact always-loaded prompt overhead of `rules/AGENTS.md` (`3,394 B`) plus skill metadata at **`+1,228` initial input tokens** (`12,337` and `12,339` ACS vs. `11,110` Native).

### Aggregate provider token, cache, and latency results

| Metric | 4 transcript workloads (ACS) | 4 transcript workloads (Native) | Delta (Transcript 4) | All 5 workloads (ACS) | All 5 workloads (Native) | Delta (All 5, wins) |
| :--- | ---: | ---: | :--- | ---: | ---: | :--- |
| **Non-cache input tokens** | `464,998` | `909,024` | **`-48.8%`** | `508,700` | `955,819` | **`-46.8%`** (`5/5`) |
| **Cache-read tokens** | `2,074,916` | `13,153,893` | **`-84.2%`** | `2,299,601` | `13,342,479` | **`-82.8%`** (`4/5`) |
| **Combined input + cache** | `2,539,914` | `14,062,917` | **`-81.9%` (`5.54x` fewer)** | `2,808,301` | `14,298,298` | **`-80.4%` (`5.09x` fewer, `4/5`)** |
| **Output tokens (total)** | `112,906` | `154,956` | **`-27.1%`** | `123,222` | `161,420` | **`-23.7%`** (`3/5`) |
| **Thinking tokens (subset of output)** | `79,489` | `82,185` | `-3.3%` (flat) | `87,573` | `87,057` | `+0.6%` (flat) |
| **Non-thinking output (tool payloads & text)** | `33,417` | `72,771` | **`-54.1%`** | `35,649` | `74,363` | **`-52.1%`** (`4/5`) |
| **Total tokens (incl. cache)** | `2,652,820` | `14,217,873` | **`-81.3%` (`5.36x` fewer)** | `2,931,523` | `14,459,718` | **`-79.7%` (`4.93x` fewer, `4/5`)** |
| **Tool turns (tools/turn)** | `35` (`4.31`) | `123` (`1.41`) | **`-71.5%`** | `43` (`3.93`) | `127` (`1.46`) | **`-66.1%`** (`4/5`) |
| **Delivered bytes (full log)** | `689.9 KB` | `1,380.5 KB` | **`-50.0%`** | `722.3 KB` | `1,450.9 KB` | **`-50.2%`** (`5/5`) |
| **Stdout spillovers (`> ~10 KB`)** | `0` | `54` | **`-100%`** | `0` | `54` | **`-100%`** |
| **End-to-end duration** | `566.6 s` | `899.9 s` | **`-37.0%` (`1.59x` faster)** | `644.6 s` | `955.9 s` | **`-32.6%` (`1.48x` faster, `4/5`)** |

*Note: Totals are computed from exact unrounded figures before rounding to one decimal place. `Combined input + cache` measures cumulative prefill tokens processed across turns (relevant to context pressure and TPM rate limits), not peak context window size or dollar cost; because providers discount prompt-cache reads (`~10%` to `25%` of input) and apply a multiplier to output tokens, API bill savings track closer to the `-48.8%` non-cache input and `-27.1%` output reductions than the raw `-81.9%` token sum.*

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

**Honest break-even note on Workload 1 (routine coding):** The 4 transcript workloads account for `98.35%` of Native baseline combined tokens and all net combined token savings. On the single routine-coding pair (`N=1`), Core ACS cut delivered bytes `-54.0%` (`32.4 KB` vs. `70.3 KB`) and non-cache input tokens `-6.6%` (`43,702` vs. `46,795`) even after paying the `+1,228` Turn-1 prompt cost, but took `8` tool turns vs. `4` on Native (including one ordinary `git` exit-128 command in a non-git fixture while verifying an extra async test detail Native omitted), resulting in `+14.0%` higher combined input + cache (`+19.1%` cache reads), `+59.6%` higher output tokens, and `77.9 s` vs. `56.0 s` duration. On short, clean 4-turn edits over small files, Core ACS's `+1,228`-token Turn-1 prompt overhead does not pay back immediately; Core ACS pays off on longer multi-turn sessions, noisy test/build suites, large files (`> 800` lines), and async waits.

### Why the benchmark numbers move together

Every major delta above traces directly to three measurable mechanics:

1. **Triangular prefix compounding from turn batching (`-84.2%` cache reads on Transcript 4; `-82.8%` all-5):** Because every model turn re-sends the growing conversation prefix from cache, cumulative cache reads scale roughly with `turns x total accumulated prefix` (equivalently `per-turn growth x turns^2`). Batching structured lookups (`4.31` vs. `1.41` tools/turn on Transcript 4; `3.93` vs. `1.46` all-5, with `8` vs. `79` single-call turns) puts *more* useful data into each batched turn (`19.7 KB` vs. `11.2 KB/turn` on Transcript 4; `16.8 KB` vs. `11.4 KB/turn` all-5) so the agent finishes in far fewer turns (`0.28x` on Transcript 4; `0.34x` all-5). Meanwhile, capping inline CLI results at `<= 9.2 KB` (eliminating all `54` stdout spillovers) halves total accumulated input (`0.51x` on Transcript 4; `0.53x` all-5, which includes Turn-1 prompts, tool results, and prior assistant turns entering context). Multiplying fewer turns by a smaller accumulated prefix (`~0.28 x ~0.51 = ~0.15` on Transcript 4; `~0.34 x ~0.53 = ~0.18` all-5) directly explains the measured `-84.2%` and `-82.8%` cache-read drops.
2. **Flat thinking, `-54.1%` less tool and script chatter (`-27.1%` total output on Transcript 4; `-23.7%` all-5):** In `agy -p --output-format json`, `usage.output_tokens` includes `usage.thinking_tokens` (verified byte-exact against `transcript.jsonl` `output_tokens`). Thinking volume stayed virtually flat (`79,489` vs. `82,185`, `-3.3%` on Transcript 4; `87,573` vs. `87,057`, `+0.6%` all-5), and both arms passed all blinded factual checks with comparable final answers (`21.0k` vs. `24.8k` chars on Transcript 4; `23.7k` vs. `27.0k` all-5). Subtracting thinking leaves **non-thinking output** (tool-call payloads, ad-hoc parsing scripts, and intermediate narration), which dropped **`-54.1%`** on Transcript 4 (`33,417` vs. `72,771`, `-39,354` tokens; `-52.1%` all-5): most of that drop came from eliminating `88` extra Native tool turns spent writing multi-line Python and shell parsers for raw JSONL and SQLite protobufs (with roughly `~1k` tokens attributable to `3.8k` fewer final-answer chars on Transcript 4; `3.4k` all-5).
3. **End-to-end latency gains from fewer round-trips (`1.59x` on Transcript 4; `1.48x` all-5):** Because ACS batched `4.31` tools/turn, its median inter-turn pause was longer (`13.0 s` vs. `6.0 s` on Transcript 4; `12.0 s` vs. `6.0 s` all-5), yet cutting `123` tool turns down to `35` still cut total end-to-end duration by `-37.0%` (`566.6 s` vs. `899.9 s`, `1.59x`; `1.48x` all-5).

---

## 3. Live-session shell compression smoke tests (Core ACS RTK Pre-Gate)

Core ACS pre-gates `run_command` segments (`AGY_RTK_MODE=pregate`, intercepting eligible shell commands inside `PreToolUse`) and routes only high-volume test, build, lint, container, and `git status`/`push`/`pull`/`fetch` runners through `rtk 1.1.0`. Precision inspection commands (`rg`, `grep`, `find`, `ls`, `git diff`, `git log`, workspace `cat`/`head`/`tail`), pipes, redirects, and machine-readable outputs (`--json`, `--porcelain`, explicit `--reporter`) run natively with zero RTK overhead.

Each row below is a reproducible command-level smoke test verified through `scripts/execution-guard-hook.mjs` on Linux x64 with `rtk 1.1.0` (`NO_COLOR=1`, `CARGO_TERM_COLOR=never`) using small temporary Git and Rust fixtures (`364 B` to `1.2 KB` raw):

| Command (hook decision) | Raw output | With `rtk 1.1.0` | Byte reduction | Signal preserved |
| :--- | ---: | ---: | ---: | :--- |
| `git status` (10 modified, 5 untracked; rewritten) | `737 B` (`26` lines) | `292 B` (`16` lines) | **`-60.4%`** | Exit `0`; branch header and every file path kept |
| `git pull origin main` (6 files updated; rewritten) | `364 B` (`12` lines) | `17 B` (`1` line) | **`-95.3%`** | Exit `0`; prints `ok 6 files +6 -6` |
| `cargo test` (20 passing unit tests; rewritten) | `998 B` (`33` lines) | `40 B` (`1` line) | **`-96.0%`** | Exit `0`; prints `cargo test: 20 passed (2 suites, 0.00s)` |
| `cargo test` (19 pass, 1 fail; rewritten) | `1,177 B` (`42` lines) | `373 B` (`11` lines) | **`-68.3%`** | Exit `101`; keeps panic location, assertion diff, summary, and `rtk recall` ID |
| `rg foo src/` (control; untouched) | Lossless native | Untouched | `0%` (by design) | Zero RTK subprocess overhead; exact match output |

Short commands that emit minimal progress lines (such as pushing one commit to a local bare remote: `74 B` raw vs. `82 B` through RTK) do not shrink further. These smoke fixtures verify rewrite fidelity and compression ratios on small outputs (`2,554 B` saved across all 4 runs); savings grow on larger test suites and multi-package builds (tracked as an open real-repo benchmark in Section 6). See [RTK support matrix](RTK-SUPPORT-MATRIX.md) for the full allowlist and bypass rules.

---

## 4. Prompt footprint, on-demand reference pages, and enforced ceilings

Every byte in the system prompt is re-sent on every model turn. Agy-Context-Saver keeps always-loaded context small (compared against prior ACS `v2.1.x` releases) and enforces deterministic `PreToolUse` ceilings on oversized reads and polling loops:

| Component | Prior ACS baseline (`v2.1.x`) / unguarded behavior | Current (`v3.0.x+`) | Effect |
| :--- | :--- | :--- | :--- |
| MCP tool schemas on idle turns | v1.x MCP server tool schemas | `0` schemas | Zero tool-schema tax on routine turns |
| Always-loaded `rules/AGENTS.md` | `5,661 B` (`v2.1.x`) | `3,459 B` (`v3.1.0`; `3,394 B` in `v3.0.x`) | `-38.9%` smaller rulebook (`-40.0%` in `v3.0.x`, where live Turn-1 probes measured `+1,228` to `+1,257` input tokens vs. native Antigravity, including skill metadata) |
| Bundled `SKILL.md` entry page | `15.1 KiB` (`v2.1.x`) | `3,030 B` (`546 B` frontmatter) | Keeps `<skills>` metadata compact |
| Local `context-governance` references | `31.1 KiB` (`2` monolithic files in `v2.1.x`) | `11` pages (`2,892 B` to `4,761 B` across `10` pages `<= 5 KiB`; `visual-pack.md` `5,766 B <= 6 KiB`) | **`-53.9%`** median reference bytes loaded per lookup vs. `v2.1.x` (`8/8` live A/B legibility probe, `0` unrelated page reads, `0` Turn-1 loads) |
| Workspace file reads | Unbounded full-file dumps | `<= 800` lines / `<= 45 KiB` direct (`read_many_files` auto-pack `>= 64 KiB`; explicit `agy-context pack` `>= 24 KiB`) | Deterministic guardrail preventing multi-megabyte lockfile or bundle floods |
| Background task & subagent waits | Repeated status polling doomloops | `0`-turn waits (ending turn until completion wakeup) + `30 s -> 600 s` / `180 s -> 600 s` backoff | Deterministic guardrail eliminating full-context re-sends during waits (`0` polling violations observed across all benchmark runs) |
| Markdown conversation export | Pasting logs into chat | Writes `~/.gemini/transcripts/<id>.md`, returns path only | `0` exported transcript bytes enter model context |

---

## 5. 214-step forensic audit progression (ACS-Transcript)

In a matched 214-step live forensic audit (`~1.4 MB` raw log, `18,765` lines) using the same Antigravity reasoning model, setup, and prompt from initial prototype (Iteration 1) through final `v2.3.0` (Iteration 9):

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](assets/transcript-cli-benchmark.svg)

| Metric | Native (no ACS) | Iter 1 (early prototype) | Iter 8 (`N=3` median) | Iter 9 (final, `N=1`) | Change |
| :--- | ---: | ---: | ---: | ---: | :--- |
| Audit tool phase (excl. final report write)* | `332 s` | `205 s` | `78 s` (`4.26x`) | **`47 s`** | **`7.06x` faster** vs. native |
| Total turns (tool turns) | `47` | `19` (`18`) | `7` (`6`) | **`7` (`6`)** | **`-85%`** vs. native |
| Delivered output | `372.9 KB` | `435.7 KB` | `191.5 KB` | **`131.3 KB`** | **`-65%`** vs. native |
| Terminal spillovers (`> ~10 KB`) | `25` | `12` | `0` | **`0`** | **`-100%`** (`9,200 B` inline cap) |
| Non-cache input tokens | n/a† | `200,284` | `103,467` | **`74,393`** | **`-63%`** vs. Iter 1 |
| Cache-read tokens | n/a† | `1,754,116` | `311,285` | **`268,218`** | **`-85%`** vs. Iter 1 |
| Combined input + cache‡ | n/a† | `1,954,400` | `422,210` | **`342,611`** | **`-82%`** vs. Iter 1 |
| Output tokens | n/a† | `46,926` | `38,206` | **`26,710`** | **`-43%`** vs. Iter 1 |
| Peak context tokens | n/a† | `200,251` | `103,458` | **`74,384`** | **`-63%`** vs. Iter 1 |

**Why the 214-step audit tool phase ran `7.06x` faster:** Without a session indexer, line-centered matcher, or masked-error detector, Native ran `47` sequential turns (`43` shell commands, `25` spillovers) hunting through raw JSONL files. In Iteration 9, the ACS-Transcript engine executed all `31` structured calls (`1` `health`, `5` `query`, `22` batched `step N#C` tool-call extractions, `3` auto-clamped `analyze` calls) locally in `7 s` across `6` tool turns (`7` total turns; `40 s` model think + host gaps = `47 s` before final report write), eliminating `40` model round-trips.

*\*Audit tool phase spans from the first tool call through the final forensic tool response (recorded in JSONL as `47 s` from prompt Step `0` to final report Step `42` `created_at` on Iter 9; final report generation time is outside that window on both arms, matching `docs/transcript-cli.md`).*
*†The original isolated no-ACS Native profile logs for the 214-step audit were not retained, so Native token cells are marked `n/a`; see Section 2 above for full paired ACS vs. Native provider token and cache comparisons across 5 workloads, and [ACS-Transcript vs. native Antigravity](transcript-cli.md) for all nine iterations.*
*‡In Iteration 8 (`N=3`), each row reports its own independent median across the three runs, so `103,467 + 311,285` (`414,752`) does not equal the independent median of `Combined input + cache` (`422,210`).*

---

## 6. Methodology, caveats, and open benchmarks

- **Headless execution and sample size (Sections 1 and 2):** All 18 runs in the Core ACS Visual Context Pack campaign (Section 1, `N=3` iterations across 3 workloads on `gemini-4-neon-high`, flipping run order on iteration 2; iteration 1 ran prior to a small hardening commit that added ~20 KB to Workload 3's 8-file fixture, with both arms always reading the identical fixture snapshot within each pair) and all 10 runs in the 5-workload transcript campaign (Section 2, `N=1` per workload pair) executed sequentially in alternating order via headless CLI (`agy -p --output-format json --dangerously-skip-permissions`, auto-approving `force_ask` confirmation prompts so interactive approval latency is excluded) with strict plugin toggling (`agy plugin disable/enable agy-context-saver`) and `PATH` isolation.
- **Token provenance:** Provider `input_tokens`, `cache_read_tokens`, `output_tokens`, and `thinking_tokens` in Sections 1 and 2 come from Antigravity CLI JSON output (`usage.*`) cross-checked against `transcript.jsonl` via `agy-context transcript health --json` (peak context occupancy in Section 1 uses `peakContextTokens` from `transcript health --json`). Command-level RTK smoke tests (Section 3) report serialized stdout/stderr bytes, not provider tokens.
- **Open benchmarks:** Three follow-up benchmarks are tracked: (1) a multi-run (`N >= 3`) heavy-build and noisy-test-suite coding benchmark measuring cumulative Core ACS tokens across multi-turn feature implementations (plus re-measuring Section 1's spontaneous real-repo `N=3` suite at `v3.1.0` `7x11` end-to-end including the CLI packing turn); (2) a direct `32 KiB` to `64 KiB` boundary probe validating the exact billable break-even behind the conservative `64 KiB` spontaneous floor; and (3) live-API held-out Python/YAML/Go multi-column indentation rendering runs plus a dedicated `7x11` Claude profile evaluation for `v3.2.0` (the JS + Rust cross-model Gemini 4 and Claude Opus 5.5 density ablation is now complete in [Visual Context Pack: Cross-Model Density Ablation Benchmark](visual-pack-benchmark.md)).

## Related guides

- [Research paper: Breaking Prefix Compounding and Visual Squinting in Coding Agents](paper.md): Consolidated paper unifying ACS-Transcript and Visual Context Pack with literature review, formal analysis, and reproducible artifacts.
- [Visual Pack density ablation](visual-pack-benchmark.md): 37-run cross-model `6x9` vs. `7x11` ablation across Gemini 4 and Claude Opus 5.5 High.

- [Core ACS guide](core-acs/index.md): Live-session protection, RTK routing, file bounds, and timers.
- [ACS-Transcript guide](transcript/index.md): High-speed local transcript engine covering all 8 commands, telemetry, and exports.
- [ACS-Transcript vs. native Antigravity](transcript-cli.md): Full nine-iteration transcript benchmark.
- [RTK support matrix](RTK-SUPPORT-MATRIX.md): RTK version policy, Pre-Gate allowlist, and configuration.
- [Installation and setup](installation.md): Prerequisites, what setup modifies, and rollback.
