# Visual Context Pack: Cross-Model Density Ablation Benchmark

!!! info "Primary benchmark appendix for the consolidated ACS paper"
    This page is the primary empirical record for Visual Context Pack in **[Breaking Prefix Compounding and Visual Squinting in Coding Agents](paper.md)** ([LaTeX PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf) · [raw 37-run archive](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/data/visual-pack-ablation-37runs.jsonl)). For the companion transcript retrieval benchmark, see [ACS-Transcript vs. Native Antigravity](transcript-cli.md) and [Context savings and benchmarks](context-savings.md).

Across `37` controlled runs covering five frontier models (`gemini-4-neon-high`, `gemini-4-carbon-high`, `gemini-helium-high`, `gemini-4-hydrogen-high`, and `claude-opus-5-5-high`) on a `123.9 KB` (`3,918`-line) 7-file JavaScript and Rust stress fixture, widening bitmap cell spacing from `6x9` (`8` pages, `260` columns) to `7x11` (`12` pages, `222` columns) with token-boundary wrapping raised zero-read accuracy on Gemini 4 from **`0/8` (`0%`) to `8/8` (`100%`, `25/25` on every run)** while **lowering** total billable token cost and wall-clock time.

Rendering `50%` more PNG pages (`12` vs. `8`) reduced total billable tokens (`1 : 0.1 : 5`) by **`-47.4%`** relative to the tighter `6x9` layout (`710,739` vs. `1,351,907` pooled across all five models) and **`-24.3%`** relative to native plain-text reads (`938,668` eq), while running **`1.14x` faster than native plain text** (`548.6 s` vs. `625.4 s`). Pairing `7x11` pages with the calibrated `<= 60`-line verification slice rule (`v31_7x11_cal`) reached **`125/125` (`5/5` exact)** across every tested model, including `claude-opus-5-5-high`, while cutting pooled billable cost **`-30.5%`** below native text (`-28.8%` at `1 : 0.1 : 8`) and running **`1.28x` faster** (`488.9 s` vs. `625.4 s`).

![Does wider 7x11 pixel spacing cut total cost while reaching 25/25?](assets/visual-pack-density-ablation.svg)

---

## 1. Key findings

### Tighter `6x9` packing costs more when models squint

The pre-`v3.1.0` `6x9` layout (`5x8` Spleen glyphs with `1 px` horizontal and `1 px` vertical whitespace padding, blind character wrapping at column `260`) minimized estimated visual input tokens (`10,797` vs. `33,477` raw text tokens, `-67.7%`). On a multi-file reasoning task, that extra pixel compression backfired:

- Across `9` completed `v30_6x9_blind` runs (including `N=3` on Neon and Carbon) and `5` completed `p1_6x9_smart` runs, no model achieved `25/25` (`0/14` exact). Scores on `v30_6x9_blind` clustered at `14/25` to `15/25` across all five models.
- Because output and thinking tokens are billed at `5x` to `8x` fresh input, extended reasoning over ambiguous `1 px` glyph gaps overwhelmed the input discount on three of five models. Pooled across all five models on iteration 1, `v30_6x9_blind` cost **`+44.0%` more** than native plain text at `1 : 0.1 : 5` (`+60.2%` at `1 : 0.1 : 8`) and ran **`2.02x` slower** (`1,265.6 s` vs. `625.4 s`). On `gemini-4-hydrogen-high`, thinking tokens jumped `+317.3%` (`70,715` vs. `16,947`), pushing billable cost to `2.19x` native (`408,719` vs. `187,089` eq). On `claude-opus-5-5-high`, output tokens jumped `+563.2%` (`66,990` vs. `10,101`), pushing billable cost to `2.67x` native (`382,016` vs. `143,131` eq) and runtime to `516.9 s` (`6.38x` slower).
- Adding token-boundary wrapping while holding cell size at `6x9` (`p1_6x9_smart`) raised accuracy on Neon (`15 -> 21`), Carbon (`14 -> 23`), and Helium (`15 -> 24`), and brought pooled billable cost below native (`-7.6%`). Even so, `0/5` models reached `25/25`, Hydrogen stayed at `15/25`, and Opus dropped to `12/25` (`+37.7%` cost vs. native). Both boundary-aware wrapping and `7x11` glyph spacing (`2 px` horizontal and `3 px` vertical whitespace padding) were required to eliminate visual misreads.

### Widening to `7x11` cut both thinking tokens and end-to-end cost

Switching to `7x11` (`222` columns, `12` pages, `15,277` est. visual tokens) added `4` PNG pages over `6x9`, yet dropped reasoning tokens **below native plain text** on every tested Gemini 4 model (`-12.1%` to `-22.9%` in zero-read `v31_7x11_pure`, and `-26.7%` to `-36.1%` in `v31_7x11_cal`). Every model ran faster than native plain text in both `7x11` arms while shrinking average peak context occupancy by **`-42.7%`** (`39,153` vs. `68,317` tokens in `v31_7x11_pure`).

### Calibrated `<= 60`-line slices beat pure-PNG reads on accuracy, cost, and speed

In `v31_7x11_cal`, models read the same `12` PNG pages plus factsheet first, then opened `7` to `11` targeted `<= 60`-line slices (`212` to `288` lines total, or `5.4%` to `7.4%` of the `3,918`-line corpus; max observed slice `49` lines) to verify exact literals and dense formulas. Adding that `~6%` verbatim verification step cut pooled billable cost further from `-24.3%` (`v31_7x11_pure`) to **`-30.5%`** (`652,412` vs. `938,668` eq), cut pooled runtime from `548.6 s` to **`488.9 s`** (`1.28x` faster than native), and raised pooled accuracy to **`125/125` (`5/5` exact)**. Reading a few dozen exact lines costs far fewer input tokens than spending thousands of `5x`-weighted thinking tokens double-checking tiny characters from pixels alone.

### Claude Opus 5.5 High recovered sharply at `7x11` (and why `v3.1.0` keeps the Gemini 4 default gate)

At `6x9`, `claude-opus-5-5-high` missed nearly half the checks (`15/25` at `2.67x` native cost on `v30_6x9_blind`, `12/25` at `1.38x` native cost on `p1_6x9_smart`), confirming why tight `6x9` packing is unsafe on Claude. At `7x11`, Opus recovered:

- **`v31_7x11_pure`:** `24/25`, `-34.3%` billable cost (`94,064` vs. `143,131` eq), `-43.8%` peak context (`49,478` vs. `87,961`), `73.9 s` vs. `81.0 s`. Its only miss across all 25 checks was reading the un-factsheeted lowercase string `"vault_bypass"` on `src/rust/rate_guard.rs:240` as `"static_bypass"`.
- **`v31_7x11_cal`:** `25/25`, `-35.2%` billable cost (`92,749` vs. `143,131` eq; `-33.7%` at `1 : 0.1 : 8`), `58.6 s` vs. `81.0 s` (`1.38x` faster), using `9` slices (`241` lines).

Agy-Context-Saver `v3.1.0` still restricts automatic packing to the **Gemini 4 family** (`Argon`, `Neon`, `Carbon`, `Hydrogen`, `Helium`, `Pro`, `Flash`, and `Orchestrator`, excluding `lite`) for two reasons: zero-read `v31_7x11_pure` scored `25/25` on `8/8` Gemini 4 runs versus `24/25` on Opus, and Claude's explicit `--force` profile in `lib/px-core.mjs` currently targets `claude-spaced` (`5x10`) rather than `7x11`. Evaluating `7x11` as a dedicated Claude profile is tracked as a follow-up for `v3.2.0`.

---

## 2. Pooled summary across models (Iteration 1)

### All 5 models (`25` runs: 4 Gemini 4 + Claude Opus 5.5 High)

| Arm | Pack layout | Exact `25/25` | Total score | Pooled billable (`1 : 0.1 : 5`) | Delta vs. Native | Pooled billable (`1 : 0.1 : 8`) | Delta vs. Native | Avg peak context | Total duration | Speed vs. Native |
| :--- | :--- | :---: | :---: | ---: | :---: | ---: | :---: | ---: | ---: | :---: |
| **`native`** | Plain text (`7` files) | `5/5` | `125/125` | `938,668` | baseline | `1,280,665` | baseline | `68,317` | `625.4 s` | `1.00x` |
| **`v30_6x9_blind`** | `6x9`, `260` cols, `8` pg | `0/5` | `74/125` | `1,351,907` | `+44.0%` | `2,051,180` | `+60.2%` | `33,852` (`-50.4%`) | `1,265.6 s` | `0.49x` |
| **`p1_6x9_smart`** | `6x9`, `259` cols, `8` pg | `0/5` | `95/125` | `867,615` | `-7.6%` | `1,264,716` | `-1.2%` | `37,851` (`-44.6%`) | `687.5 s` | `0.91x` |
| **`v31_7x11_pure`** | `7x11`, `222` cols, `12` pg | `4/5` | `124/125` | `710,739` | **`-24.3%`** | `1,016,973` | **`-20.6%`** | `39,153` (`-42.7%`) | `548.6 s` | **`1.14x`** |
| **`v31_7x11_cal`** | `7x11`, `12` pg + `<= 60`L slices | **`5/5`** | **`125/125`** | **`652,412`** | **`-30.5%`** | **`911,237`** | **`-28.8%`** | `44,299` (`-35.2%`) | **`488.9 s`** | **`1.28x`** |

### Gemini 4 family only (`20` runs: Neon, Carbon, Helium, Hydrogen)

| Arm | Exact `25/25` | Total score | Pooled billable (`1 : 0.1 : 5`) | Delta vs. Native | Pooled billable (`1 : 0.1 : 8`) | Thinking tokens | Thinking delta | Avg peak context | Total duration | Speed vs. Native |
| :--- | :---: | :---: | ---: | :---: | ---: | ---: | :---: | ---: | ---: | :---: |
| **`native`** | `4/4` | `100/100` | `795,537` | baseline | `1,107,231` | `91,279` | baseline | `63,406` | `544.4 s` | `1.00x` |
| **`v30_6x9_blind`** | `0/4` | `59/100` | `969,891` | `+21.9%` | `1,468,194` (`+32.6%`) | `151,796` | `+66.3%` | `31,708` (`-50.0%`) | `748.7 s` | `0.73x` |
| **`p1_6x9_smart`** | `0/4` | `83/100` | `670,595` | `-15.7%` | `991,844` (`-10.4%`) | `94,241` | `+3.2%` | `31,903` (`-49.7%`) | `496.5 s` | `1.10x` |
| **`v31_7x11_pure`** | **`4/4`** | **`100/100`** | `616,675` | **`-22.5%`** | `892,873` (`-19.4%`) | `76,785` | **`-15.9%`** | `36,571` (`-42.3%`) | `474.7 s` | **`1.15x`** |
| **`v31_7x11_cal`** | **`4/4`** | **`100/100`** | **`559,663`** | **`-29.6%`** | **`796,171`** (`-28.1%`) | **`62,391`** | **`-31.6%`** | `41,425` (`-34.7%`) | **`430.3 s`** | **`1.27x`** |

---

## 3. Full 5-model x 5-arm matrix (Iteration 1)

Every run below was stream-audited (`37/37` compliant, `0` shell calls). `claude-opus-5-5-high` reports reasoning inside `output_tokens` (`thinking_tokens = 0` in CLI telemetry); Gemini 4 models report `thinking_tokens` as a subset of `output_tokens`. Billable equivalents use `fresh_in + 0.1 * cache_read + 5 * output` (`1 : 0.1 : 5`) and `fresh_in + 0.1 * cache_read + 8 * output` (`1 : 0.1 : 8`).

| Model | Arm | Score | Fresh in | Cache read | Output (`thinking`) | Peak ctx | Billable `1:0.1:5` (vs. Native) | Billable `1:0.1:8` | Dur (s) | Turns | Source reads | Failed checks |
| :--- | :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- |
| **`gemini-4-neon-high`** | `native` | `25/25` | `61,616` | `18,754` | `24,795` (`21,139`) | `61,617` | `187,466` (baseline) | `261,851` | `128.2` | `2` | `7` full | none |
| | `v30_6x9_blind` | `15/25` | `31,440` | `18,749` | `22,868` (`19,135`) | `31,441` | `147,655` (`-21.2%`) | `216,259` | `115.4` | `2` | `0` | `10` checks (`q2a/b` math, `hexTag`, `auditToken`, `q2b_branchTag`, `q4_stale_comment`) |
| | `p1_6x9_smart` | `21/25` | `31,559` | `18,743` | `21,163` (`18,120`) | `31,560` | `139,248` (`-25.7%`) | `202,737` | `103.2` | `2` | `0` | `q2a_hexTag`, `q2a_auditToken`, `q2b_hexTag`, `q2b_auditToken` |
| | `v31_7x11_pure` | **`25/25`** | `36,284` | `18,752` | `22,180` (`18,575`) | `36,285` | `149,059` (**`-20.5%`**) | `215,599` | `109.6` | `2` | `0` | none |
| | `v31_7x11_cal` | **`25/25`** | `23,924` | `72,282` | `19,435` (`15,491`) | `40,623` | `128,327` (**`-31.5%`**) | `186,632` | `98.6` | `3` | `7` (`229`L) | none |
| **`gemini-4-carbon-high`** | `native` | `25/25` | `61,591` | `18,756` | `35,776` (`33,066`) | `61,592` | `242,347` (baseline) | `349,675` | `279.6` | `2` | `7` full | none |
| | `v30_6x9_blind` | `14/25` | `31,794` | `18,757` | `30,576` (`27,533`) | `31,795` | `186,550` (`-23.0%`) | `278,278` | `245.4` | `2` | `0` | `11` checks (`q2a/b` math, `q2b_flags_ascii`, `hexTag`, `auditToken`, `q2b_branchTag`, `q4_stale_comment`) |
| | `p1_6x9_smart` | `23/25` | `32,259` | `18,752` | `26,445` (`23,312`) | `32,260` | `166,359` (`-31.4%`) | `245,694` | `214.5` | `2` | `0` | `q2a_cacheKey`, `q2b_cacheKey` |
| | `v31_7x11_pure` | **`25/25`** | `20,025` | `35,443` | `32,592` (`28,803`) | `36,721` | `186,529` (**`-23.0%`**) | `284,305` | `254.3` | `2` | `0` | none |
| | `v31_7x11_cal` | **`25/25`** | `42,578` | `55,996` | `27,505` (`23,069`) | `42,577` | `185,703` (**`-23.4%`**) | `268,218` | `229.2` | `3` | `7` (`219`L) | none |
| **`gemini-helium-high`** | `native` | `25/25` | `61,595` | `18,750` | `23,033` (`20,127`) | `61,596` | `178,635` (baseline) | `247,734` | `70.7` | `2` | `7` full | none |
| | `v30_6x9_blind` | `15/25` | `33,527` | `48,146` | `37,725` (`34,413`) | `31,481` | `226,967` (`+27.1%`) | `340,142` | `110.5` | `2` | `0` | `10` checks (`q2a/b` math, `hexTag`, `auditToken`, `q2b_branchTag`, `q4_stale_comment`) |
| | `p1_6x9_smart` | `24/25` | `31,567` | `18,754` | `27,516` (`24,516`) | `31,568` | `171,022` (`-4.3%`) | `253,570` | `77.8` | `2` | `0` | `q3a_loc` |
| | `v31_7x11_pure` | **`25/25`** | `36,266` | `18,755` | `19,457` (`15,508`) | `36,267` | `135,427` (**`-24.2%`**) | `193,798` | `55.4` | `2` | `0` | none |
| | `v31_7x11_cal` | **`25/25`** | `40,294` | `55,473` | `17,018` (`12,995`) | `40,293` | `130,931` (**`-26.7%`**) | `181,985` | `43.6` | `3` | `7` (`212`L) | none |
| **`gemini-4-hydrogen-high`** | `native` | `25/25` | `70,868` | `147,507` | `20,294` (`16,947`) | `68,820` | `187,089` (baseline) | `247,971` | `65.9` | `4` | `12` reads | none |
| | `v30_6x9_blind` | `15/25` | `32,112` | `19,466` | `74,932` (`70,715`) | `32,113` | `408,719` (`+118.5%`) | `633,515` | `277.4` | `2` | `0` | `10` checks (`q2a/b` math, `hexTag`, `auditToken`, `q2b_branchTag`, `q4_stale_comment`) |
| | `p1_6x9_smart` | `15/25` | `32,224` | `19,465` | `31,959` (`28,293`) | `32,225` | `193,966` (`+3.7%`) | `289,843` | `100.9` | `2` | `0` | `10` checks (`q2a/b` `flags_ascii`, math, `hexTag`, `auditToken`) |
| | `v31_7x11_pure` | **`25/25`** | `56,475` | `0` | `17,837` (`13,899`) | `37,012` | `145,660` (**`-22.1%`**) | `199,171` | `55.4` | `2` | `0` | none |
| | `v31_7x11_cal` | **`25/25`** | `29,014` | `112,979` | `14,878` (`10,836`) | `42,207` | `114,702` (**`-38.7%`**) | `159,336` | `58.8` | `4` | `11` (`288`L) | none |
| **`claude-opus-5-5-high`** | `native` | `25/25` | `90,225` | `24,010` | `10,101` (`0`) | `87,961` | `143,131` (baseline) | `173,434` | `81.0` | `2` | `7` full | none |
| | `v30_6x9_blind` | `15/25` | `44,664` | `24,018` | `66,990` (`0`) | `42,432` | `382,016` (`+166.9%`) | `582,986` | `516.9` | `2` | `0` | `10` checks (`q2a/b` math, `q2b_flags_ascii`, `hexTag`, `auditToken`, `q4_stale_comment`) |
| | `p1_6x9_smart` | `12/25` | `63,880` | `67,199` | `25,284` (`0`) | `61,642` | `197,020` (`+37.7%`) | `272,872` | `190.9` | `3` | `0` | `13` checks (`q2a/b` `flags_ascii`, math, `hexTag`, `auditToken`, `cacheKey`, `q4_stale_comment`) |
| | `v31_7x11_pure` | `24/25` | `40,480` | `35,235` | `10,012` (`0`) | `49,478` | `94,064` (**`-34.3%`**) | `124,100` | `73.9` | `2` | `0` | `q3a_bypass_role` (`"static_bypass"` vs. `"vault_bypass"`) |
| | `v31_7x11_cal` | **`25/25`** | `47,058` | `84,963` | `7,439` (`0`) | `55,795` | `92,749` (**`-35.2%`**) | `115,066` | `58.6` | `3` | `9` (`241`L) | none |

---

## 4. Flagship `N=3` variance check (`gemini-4-neon-high` and `gemini-4-carbon-high`)

To verify that single-run variance did not mask accuracy drift or cost swings on flagship Gemini 4 models, we ran `N=3` full iterations (`18` runs total, including iteration 1 above) on `native`, `v30_6x9_blind`, and `v31_7x11_pure`.

| Model | Arm | `N` | Per-run scores | Exact `25/25` | Med fresh in | Med output (`think`) | Med peak ctx | Med billable `1:0.1:5` (`min..max`) | Med delta vs. Native | Med billable `1:0.1:8` | Med dur (s) |
| :--- | :--- | :---: | :--- | :---: | ---: | ---: | ---: | :--- | :---: | ---: | ---: |
| **`gemini-4-neon-high`** | `native` | `3` | `25, 25, 25` | `3/3` | `64,826` | `24,497` (`21,139`) | `64,825` | `187,466` (`183,229..195,403`) | baseline | `261,851` | `127.1` |
| | `v30_6x9_blind` | `3` | `15, 15, 15` | `0/3` | `31,445` | `22,691` (`19,135`) | `31,446` | `146,824` (`146,410..147,655`) | `-21.7%` | `214,897` (`-17.9%`) | `115.0` |
| | `v31_7x11_pure` | `3` | `25, 25, 25` | **`3/3`** | `19,623` | `21,544` (`18,115`) | `36,290` (`-44.0%`) | `130,853` (`123,383..149,059`) | **`-30.2%`** | `195,485` (`-25.3%`) | **`109.6`** (`1.16x`) |
| **`gemini-4-carbon-high`** | `native` | `3` | `25, 25, 25` | `3/3` | `61,591` | `35,776` (`33,066`) | `61,653` | `241,410` (`232,828..242,347`) | baseline | `349,675` | `279.6` |
| | `v30_6x9_blind` | `3` | `14, 15, 15` | `0/3` | `19,057` | `30,994` (`27,533`) | `31,795` | `186,550` (`173,575..195,936`) | `-22.7%` | `278,278` (`-20.4%`) | `245.4` |
| | `v31_7x11_pure` | `3` | `25, 25, 25` | **`3/3`** | `20,526` | `31,249` (`26,943`) | `36,721` (`-40.4%`) | `186,529` (`172,776..194,677`) | **`-22.7%`** | `284,305` (`-18.7%`) | **`245.7`** (`1.14x`) |

*Each median column reports the independent median across the three runs for that metric. Even in the worst single iteration of `v31_7x11_pure` (`149,059` eq on Neon; `194,677` eq on Carbon), `v31_7x11_pure` remained cheaper than the cheapest single `native` iteration (`183,229` eq on Neon; `232,828` eq on Carbon) while matching `25/25` accuracy on `6/6` flagship runs.*

---

## 5. Methodology, fixture design, and retry transparency

### Synthetic canary fixture (`123,864 B`, `3,918` lines)

To eliminate training-data memorization and test the exact failure modes observed in real repositories (long expressions wrapped at column boundaries, confusable characters `0/O/1/l/I/5/S/8/B`, bitwise arithmetic, multi-file cross-language contracts, and stale comments), `scripts/bench-visual-pack.mjs --prepare` generates a deterministic 7-file codebase:

| File | Language | Lines | Bytes | Embedded checks |
| :--- | :--- | ---: | ---: | :--- |
| `src/js/config.mjs` | JavaScript | `638` | `19,705` | `CANARY_RETRY_CEILING_MS` (`31250`), stale `45000ms` comment, confusable audit prefixes |
| `src/js/parser.mjs` | JavaScript | `628` | `19,321` | `CANARY_GATE_RE` anchored regex, candidate classification |
| `src/js/policy.mjs` | JavaScript | `638` | `19,359` | Multi-step bitwise scoring and branch-tag execution pipeline |
| `src/js/router.mjs` | JavaScript | `605` | `18,617` | `"|"` cache-key delimiter contract and `q2` entry routing |
| `src/rust/cache_key.rs` | Rust | `460` | `15,296` | `build_edge_cache_key` `":"` unescaped delimiter mismatch (`edge_v5`) |
| `src/rust/rate_guard.rs` | Rust | `478` | `15,799` | Un-factsheeted `ctx.role == "vault_bypass"` auth-bypass bug |
| `src/rust/token_gate.rs` | Rust | `471` | `15,767` | `CANARY_MAX_DRIFT_MS` (`53_400`), `0x7D40_B9E2_6C1F_5A83` mask, epoch delta |
| **Total** | **JS + Rust** | **`3,918`** | **`123,864`** | **25 binary automated JSON assertions (`q1` through `q4`)** |

### Pre-rendered pack parameters

| Pack directory | Cell geometry | Columns | Pages | PNG total bytes | Factsheet bytes | Est. visual tokens (vs. `33,477` text) |
| :--- | :---: | ---: | ---: | ---: | ---: | ---: |
| `pack-v30_6x9_blind` | `6x9` (`cellWBonus=1, cellHBonus=1`) | `260` | `8` | `382,908` | `6,796` | `10,797` (`-67.7%`) |
| `pack-p1_6x9_smart` | `6x9` + boundary-aware wrap | `259` | `8` | `389,484` | `6,796` | `10,797` (`-67.7%`) |
| `pack-v31_7x11` | `7x11` (`cellWBonus=2, cellHBonus=3`) + boundary-aware wrap | `222` | `12` | `564,136` | `6,796` | `15,277` (`-54.4%`) |

### Execution, stream auditing, and pre-retry failure events

- **Environment:** Linux x64, Node.js `v22.19.0`, Antigravity CLI `1.6.7`, headless `agy --no-server -p --output-format stream-json --dangerously-skip-permissions`.
- **Compliance auditing:** Every run is audited live from `stream-json` events before scoring. The auditor enforces `0` shell tool calls across all arms, `0` source reads on `v30_6x9_blind`, `p1_6x9_smart`, and `v31_7x11_pure`, `MediaResolution: "high"` on all PNG reads plus the factsheet read, and `<= 60` lines per `read_file` slice on `v31_7x11_cal`. All `37/37` completed runs passed compliance with zero violations.
- **Pre-retry failure events (recorded transparently):** While `13/14` `v31_7x11` runs succeeded on initial launch (`14/14` once execution began, excluding Carbon iter 3's `0`-token pre-run quota rejection), the broken `v30_6x9_blind` baseline triggered three timeouts and one quota exhaustion during the campaign before `--resume` completed all 37 cells:
  1. `gemini-4-neon-high | v30_6x9_blind` timed out stuck in extended reasoning on iteration 1 at `7m` (`420 s`) and again at `10m` (`600 s`), and timed out once on iteration 2 at `7m`, before finishing all three iterations in `114.4 s` to `115.4 s` (`15/25` each).
  2. `claude-opus-5-5-high | v30_6x9_blind` ran `409.9 s`, re-read `3` PNGs (`11` total PNG reads), and burned `54,301` output tokens (`349,911` eq) before hitting the 5-hour third-party quota limit on its first attempt; on a fresh quota window it completed in `516.9 s` (`66,990` output tokens, `382,016` eq, `15/25`).
  3. `gemini-4-carbon-high | v31_7x11_pure` iteration 3 hit a 5-hour Gemini quota limit immediately (`0` tokens, `2.1 s`) before execution began and succeeded on retry (`25/25`, `245.7 s`).
- **Scope caveat:** Unlike the real-repository `N=3` benchmark in [Context savings and benchmarks](context-savings.md) (where models discovered and ran `agy-context pack` spontaneously across `162 KB` to `265 KB` of real code), this ablation isolates rendering legibility by pre-rendering all packs up front so every model sees identical pixel inputs and spends zero turns invoking the packer CLI.

---

## 6. Reproducing and verifying this benchmark

The exact sanitized 37-run archive (including all five pre-retry timeout and quota-limit attempts for transparency) is committed at `paper/data/visual-pack-ablation-37runs.jsonl` (excluded from published npm tarballs). Maintainers and researchers can verify every published table directly from that archive, check the oracle offline, or rerun any subset of models and arms from a repository checkout:

```bash
# 0. Reproduce every published summary table directly from the archived 37-run dataset
node scripts/bench-visual-pack.mjs --summarize paper/data/visual-pack-ablation-37runs.jsonl

# 1. Verify the 25-point deterministic oracle and synthetic fixture generator offline (no API calls)
node scripts/bench-visual-pack.mjs --self-test

# 2. Generate the deterministic 7-file corpus and all three pre-rendered packs
node scripts/bench-visual-pack.mjs --prepare /tmp/px-ablation-study

# 3. Run the full 37-run matrix (resumable across quota windows)
node scripts/bench-visual-pack.mjs --run --plan official --resume --concurrency 3 --timeout 600 \
  --work-dir /tmp/px-ablation-study --out /tmp/px-ablation-results.jsonl
```

## Related guides

- [Research paper: Breaking Prefix Compounding and Visual Squinting in Coding Agents](paper.md): Consolidated paper unifying ACS-Transcript and Visual Context Pack with literature review, formal analysis, and threats to validity.
- [Context savings and benchmarks](context-savings.md): Real-repository `N=3` Visual Context Pack benchmark, transcript token/cache tables, RTK smoke runs, and methodology.
- [ACS-Transcript vs. Native Antigravity](transcript-cli.md): Companion primary benchmark covering the 9-iteration 214-step forensic audit progression.
- [Core ACS guide](core-acs/index.md): Live-session guardrails, `7x11` Visual Context Pack configuration, and `--set-mode` controls.
- [Architecture and internals](architecture.md): `lib/px-core.mjs` rendering pipeline, Spleen atlas verification, and hook architecture.
