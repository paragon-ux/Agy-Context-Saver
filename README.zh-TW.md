<p align="center">
  <img src="https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/assets/logo.svg" width="140" alt="Agy-Context-Saver shield crest">
</p>

<h1 align="center">Agy-Context-Saver</h1>

<p align="center"><strong>專為 Google Antigravity 打造的零 MCP 上下文防護、Visual Context Pack 與本機對話檢索外掛</strong></p>

<p align="center">
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/CHANGELOG.md"><img src="https://img.shields.io/github/v/tag/paragon-ux/Agy-Context-Saver?label=version&amp;sort=semver&amp;style=flat-square&amp;color=38BDF8&amp;labelColor=0F172A" alt="version"></a>
  <a href="https://www.npmjs.com/package/agy-context-saver"><img src="https://img.shields.io/npm/v/agy-context-saver?style=flat-square&amp;logo=npm&amp;logoColor=white&amp;color=CB3837&amp;labelColor=0F172A" alt="npm version"></a>
  <a href="https://paragon-ux.github.io/Agy-Context-Saver/installation/"><img src="https://img.shields.io/badge/node-%3E%3D22-22C55E?style=flat-square&amp;logo=node.js&amp;logoColor=white&amp;labelColor=0F172A" alt="Node.js >= 22"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/package.json"><img src="https://img.shields.io/badge/runtime%20deps-0-38BDF8?style=flat-square&amp;labelColor=0F172A" alt="Runtime Dependencies: 0"></a>
  <a href="https://paragon-ux.github.io/Agy-Context-Saver/installation/"><img src="https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-64748B?style=flat-square&amp;labelColor=0F172A" alt="Platforms: Linux, macOS, Windows"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT%20%2B%20Fonts-22C55E?style=flat-square&amp;labelColor=0F172A" alt="License: MIT + Fonts"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml"><img src="https://img.shields.io/github/actions/workflow/status/paragon-ux/Agy-Context-Saver/ci-matrix.yml?branch=main&amp;label=CI&amp;style=flat-square&amp;labelColor=0F172A" alt="CI"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql"><img src="https://img.shields.io/github/actions/workflow/status/paragon-ux/Agy-Context-Saver/github-code-scanning%2Fcodeql?branch=main&amp;label=CodeQL&amp;style=flat-square&amp;labelColor=0F172A" alt="CodeQL"></a>
</p>

<p align="center"><a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/README.md">English</a> &middot; <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/README.zh-CN.md">简体中文</a> &middot; <strong>繁體中文</strong> &middot; <a href="#快速開始">快速開始</a> &middot; <a href="https://paragon-ux.github.io/Agy-Context-Saver/paper/">研究論文</a> &middot; <a href="https://paragon-ux.github.io/Agy-Context-Saver/">文件</a> &middot; <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/CHANGELOG.md">更新日誌</a></p>

**Agy-Context-Saver** 讓 Google Antigravity（Desktop、IDE 與 `agy` CLI）的長時間工作階段保持精簡高效，不需啟動 MCP 伺服器，也不代理 API 流量。透過單一本機 `PreToolUse` Hook，它將冗長的建置與測試日誌交由 [RTK](https://github.com/rtk-ai/rtk) 壓縮，將大量多檔案程式碼讀取打包為含行號的 PNG 頁面（**Visual Context Pack**），攔截重複輪詢迴圈、保護關鍵設定檔，並檢索本機對話紀錄（**ACS-Transcript**）。

| 批次讀取新增輸入 | 峰值上下文視窗 | 對話檢索預填總量 | 資源佔用與架構 |
| :---: | :---: | :---: | :---: |
| **`-51.9%`**<br><sub>8 檔案打包達 `-61.5%` &middot; `99/99` 評分滿分</sub> | **`-53.2%`**<br><sub>峰值縮小 `2.14x` &middot; `N=3`（18 次執行）</sub> | **`-81.9%`**<br><sub>稽核加速 `7.06x` &middot; `0` 次溢位寫檔</sub> | **`0` MCP**<br><sub>`0` 執行期相依 &middot; `0` 代理或修改主程式</sub> |

![Agy-Context-Saver 架構：Core ACS、Visual Context Pack 與 ACS-Transcript](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/architecture-overview.svg)

---

## 快速開始

需要 **Node.js 22+** 與 Google Antigravity Desktop / IDE 2.0+ 或 `agy` CLI，支援 Linux、macOS 與 Windows（已於 `agy` 1.6.1 至 1.6.7 實測驗證）。

```bash
npx --package=agy-context-saver@latest agy-context setup
npx --package=agy-context-saver@latest agy-context status
```

> [!TIP]
> 請執行 `agy-context setup`（不要只執行 `agy plugin install`），以完成全域 Hook、終端機 CLI 啟動指令與經 SHA-256 驗證的 RTK（`>= 1.1.0`）註冊，接著重新載入 Antigravity。完整檔案異動清單請見：[安裝與本機變更說明](https://paragon-ux.github.io/Agy-Context-Saver/installation/#what-setup-changes-on-your-machine)。

### 暫停或解除安裝

若要在 Desktop / IDE 中暫停即時 Hook，請至 **Customizations -> Plugins** 停用 `agy-context-saver`；於終端機可執行：

```bash
# 暫停即時 Hook（獨立終端機指令仍可使用；恢復請執行：agy plugin enable agy-context-saver）
agy plugin disable agy-context-saver

# 移除 Hook、CLI 啟動指令、快取的 Visual Pack 圖片與外掛註冊（加 --restore-backups 可還原既有 Hook）
npx --package=agy-context-saver@latest agy-context uninstall
```

解除安裝不會更動其他外掛、第三方 MCP 伺服器、你在 `scratch/` 中的個人檔案，以及原先已安裝的 RTK 與設定。解除安裝後請重新載入 Antigravity。

### 日常使用方式與 Agent 視角

- **你需要輸入什麼：** 日常對話完全不需改變習慣，照常提問、讀程式碼、執行建置與測試即可。當你追問先前進度（例如「壓縮前是哪條指令失敗？」、「將這段對話匯出成 Markdown」）時，Agent 會自動執行 `agy-context transcript`。6 個對話檢索指令（`read`、`list`、`health`、`query`、`step`、`export`）與 `agy-context pack` 也可在任意終端機直接執行。
- **Agent 會看到什麼：** 常駐載入 `rules/AGENTS.md`（`3.5 KB`）、11 份依需求讀取的參考文件（5 份 Core ACS、6 份 ACS-Transcript），以及在觸及讀取或輪詢上限時的簡短提示。檢索歷史時，它會收到含步驟與行號定位的精簡摘要，自動偵測結束代碼為 `0` 的隱性錯誤，並查看 Token 與壓縮統計，而非直接灌入原始 JSONL。

---

## 1. Core ACS：即時工作階段防護

Core ACS 透過單一全域 `PreToolUse` Hook 管理頂層工作階段、子 Agent 與 `/swarm` 工作節點，同時完整保留 Antigravity 原生的終端機、檔案與任務工具（閒置輪次 `0` 個 MCP 工具定義）。

| 上下文浪費來源 | Core ACS 如何攔截 |
| :--- | :--- |
| **冗長的建置、測試與 `git` 輸出** | 將高雜訊指令（`pytest`、`vitest`、`jest`、`tsc`、`eslint`、`ruff`、`cargo`、`go`、套件安裝、`docker`、`kubectl`、`git status/push/pull/fetch`）交由 [RTK](https://github.com/rtk-ai/rtk) 壓縮，本機範例測試輸出可縮減 `60%` 至 `96%`。精確搜尋與差異工具（`rg`、`grep`、`find`、`git diff/show/log`）、管線與 `--json`/`--porcelain` 參數原樣放行（設定 `AGY_RTK_MODE=off` 可略過 RTK）。 |
| **過大單檔與多檔案批次讀取** | `800` 行 / `45 KiB` 以內的工作區檔案一次完整讀取，更大檔案按區段切片。攔截 `read_many_files`，在受支援的視覺模型上將 `>= 64 KiB` 的多檔程式碼自動打包為 Visual Context Pack 圖片，否則退回受控純文字讀取。 |
| **反覆輪詢背景任務** | 對重複查詢背景任務狀態施加遞增等待間隔（`30 s` 至最高 `10 min`；直接子 Agent 先允許 `30 s`，再遞增至 `180 s` 至 `10 min`），阻止直接讀取執行中的 `RUNNING` 原始日誌，累計 5 次過早查詢後要求確認。 |
| **誤改關鍵設定與對話資料庫** | 禁止寫入 Hook 檔案、狀態檔、`hooks.json` 與對話資料庫；修改 `benchmarks/` 或 `scoring/` 前要求確認（設定 `AGY_DISABLE_BENCHMARK_GUARD=1` 可略過）。當 JSONL 日誌缺少主程式內部紀錄（如 HTTP 429、改寫後的參數或對話分支前紀錄）時，頂層工作階段仍可執行唯讀 SQLite 查詢（`mode=ro`）。 |
| **子 Agent 越權讀取歷史紀錄** | 父工作階段可對子 Agent 與 `/swarm` 工作節點設定歷史存取原則（`open`、`allowlist`、`self-only`、`deny`），並以單一指令總覽所有子任務狀態（`agy-context transcript health --parent`）。這套多 Agent 治理層也支撐 [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) 與 [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator)。 |

### 與相近工具的比較

| 相近工具 | 與 ACS 的差異 |
| :--- | :--- |
| **獨立 RTK** | ACS 沿用 RTK 壓縮終端機輸出，再透過同一 Hook 補齊檔案讀取上限、Visual Context Pack、輪詢退避、關鍵檔案保護以及本機對話檢索與權限控管。 |
| **MCP 上下文伺服器** *（如 `context-mode`）* | MCP 伺服器需常駐背景行程並在每輪注入工具 Schema；ACS 維持 `0` MCP 伺服器，直接沿用 Antigravity 原生 `read_file` 與 `run_command`。 |
| **`pxpipe`** | `pxpipe` 透過本機 HTTP 代理攔截 API 流量；ACS 直接於本機 Node.js（`lib/px-core.mjs`）繪製 Spleen 5x8（`7x11` 間距）PNG 並由原生 `read_file` 載入，不介入 API 流量或 OAuth 權杖。 |

<details>
<summary><strong>比較預設 Antigravity 與 Core ACS 防護效果（架構對照圖）</strong></summary>

![預設 Antigravity 工作階段與啟用 Agy-Context-Saver 的對比](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/default-vs-context-saver.svg)

</details>

---

## 2. Visual Context Pack（免代理、類 pxpipe 的 Gemini 4 視覺 PNG 讀取）

以純文字一次讀取 5 到 8 個大檔案會快速填滿上下文視窗，而只留大綱的程式碼摘要會略去函式實作細節，讓 Agent 重複撰寫既有工具函式。**Visual Context Pack**（`agy-context pack`）將含行號的完整原始碼繪製為緊湊的無失真 PNG 頁面，並搭配精確文字事實清單，利用視覺模型依圖片像素尺寸而非字元數計費的特性壓縮輸入。於真實專案 `N=3` 評測中，它將新增輸入 Token 降低了 **`51.9%`**；於 `v3.1.0` `7x11` 密度消融中，它將加權計費成本降低了 **`24.3%` 至 `30.5%`**，同時加快 **`1.14x` 至 `1.28x`**。

| 能力 | 運作方式 |
| :--- | :--- |
| **完整原始碼 + 精確事實清單** | 透過 `lib/px-core.mjs` 與內建 Spleen `5x8` 點陣字型（Gemini 預設 `7x11` 間距、`222` 欄、依詞元與行邊界智慧換行，預設上限 `20` 頁）產生 `<= 1568x728` 無失真 PNG，並同步輸出正規表示式、常數、`<`/`<=` 迴圈邊界、Rust 符號、Unicode 字串與權杖/URL 字面值的逐字清單，確保精確數值不必單靠細小像素辨識。 |
| **語言感知排版與機敏過濾** | 對 Python、YAML、Makefile、Haskell、Nim 自動切換保留縮排的 3 欄排版（`git diff` 為 2 欄），遵守 `.gitignore`，並略過常見敏感路徑（`.env*`、`*.tfvars*`、`*.tfstate*`、`*.pem`、`*.key`、SSH 私鑰、`secrets/`、`credentials/`、`private-keys/`）。 |
| **原生平行讀取，編輯前必讀文字** | 在單輪平行原生 `read_file` 中載入全部 PNG 頁面；小檔案（自動觸發 `< 64 KiB` / CLI `< 24 KiB`）維持純文字讀取，且在呼叫 `edit_file`、精確引用語法或核對事實清單未收錄的字面值與註解前，以 `<= 60` 行切片逐字讀取文字。 |
| **零外部基礎設施** | 僅使用 Node.js 內建 `zlib` 繪製，零 HTTP 代理、零執行期 npm 相依、零 MCP 伺服器。 |

![Visual Context Pack 跨模型密度消融：5 款模型的準確率與計費成本對比](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-density-ablation.svg)

### 實際繪製 PNG 範例

![Visual Context Pack 歷史範例 page-001.png（1568x728，Spleen 5x8 含行號原始碼）](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-example.png)

*歷史未經修改的 `5x8` 範例 `page-001.png`（`1568x728`，`83.8 KB`），由 `agy-context pack lib/backoff.mjs scripts/hook/task-guard.mjs lib/access-policy.mjs` 產生（原始碼共 `85.6 KB` -> 4 頁，預估節省 `79.2%` 輸入 Token）。*

### CLI 範例

```bash
agy-context pack lib/ scripts/hook/ --include "**/*.mjs"         # 將目錄打包為 PNG 頁面 + 事實清單
agy-context pack --git --exclude "**/*.test.js"                  # 打包工作區變更與未追蹤文字檔
agy-context pack --diff main src/                                # 打包指定目錄的分支 diff
agy-context transcript export current --visual --pre-compaction  # 打包壓縮前去識別時間軸索引
```

### 速度、準確率與控制

- **打包後快於原生純文字（`v3.1.0` `7x11` 密度消融，5 模型共 37 次執行）：** 將字元格從 `6x9`（8 頁）放寬至 `7x11`（12 頁 + 邊界感知換行）後，徹底消除了舊版 `v3.0` `6x9` 因字跡過密造成的額外思考負擔（舊版真實專案 `N=3` 中曾造成思考 Token `+101.4%`、耗時 `1.98x`；`6x9` 壓力測試中慢 `2.02x`）。在 `123.9 KB`（`3,918` 行）的 7 檔 JS + Rust 基準壓力測試中（涵蓋 4 款 Gemini 4 模型與 Claude Opus 5.5 High），`v3.1.0` `7x11` 於 4 款 Gemini 4 模型全數取得 **`12/12`（`100%`）** 滿分 `25/25`（此前 `6x9` 為 `0/12`），將 Gemini 4 思考 Token 降至原生純文字以下（純視覺少 `15.9%`，搭配 `<= 60` 行切片少 `31.6%`），5 模型彙總加權計費成本（`1 : 0.1 : 5`）降低 **`24.3%`** 至 **`30.5%`**，且讀取速度**比原生快 `1.14x` 至 `1.28x`**。
- **何時維持純文字：** 本機繪製耗時 `< 0.5 s`，短任務唯一剩餘的延遲成本僅為首次呼叫 `agy-context pack` 的一次額外指令輪次；小檔案或單輪查詢維持純文字讀取（自動模式 `< 64 KiB` / CLI `< 24 KiB`）。關於形式化計費模型與密度與成本反比定律，請閱讀[研究論文](https://paragon-ux.github.io/Agy-Context-Saver/paper/)第 5 節（[PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf)），完整原始表格與重現腳本請見 [Visual Pack 密度消融基準](https://paragon-ux.github.io/Agy-Context-Saver/visual-pack-benchmark/)。
- **模型安全與長工作階段：** 執行中的工作階段會自動偵測模型；若模型未知或不屬於受支援的 Gemini 4 視覺模型，預設退回純文字（除非明確加上 `--force`）。當上下文超過 `150k` Token 時，建議改於短生命週期的 `research` 子 Agent 內打包，避免圖片頁面長期留在主對話歷史中。
- **模式切換（`auto` | `manual` | `off`）：** 執行 `agy-context pack --set-mode <auto|manual|off>` 可於 Desktop、IDE 與 CLI 間永久儲存預設模式（也可用環境變數 `AGY_PX_MODE` 依終端機覆寫）。`manual` 停用自動打包並在對話中打包前詢問確認；`off` 則於工作階段內徹底停用視覺打包。

<details>
<summary><strong>支援的模型、模式門檻、快取清理與計費折算說明</strong></summary>

- **受支援的視覺模型（Gemini 4 系列）：** `PreToolUse` 會自作用中的工作階段自動注入 `--model`（若缺漏則退回讀取 `transcript.jsonl` 尾端紀錄，獨立終端機預設 `gemini-4`）。支援範圍涵蓋已驗證的 Gemini 4 系列（Argon、Neon、Carbon、Hydrogen、Pro、Flash）、Gemini Helium 與 `Orchestrator`（`gemini-pro-orchestrator`、`Orchestrator (Neon|Carbon)`）；非 Gemini 4 模型（包含 Claude、Gemini 3.x 與 GPT）以及 `lite` 變體預設維持純文字讀取（除非傳入 `--force`）。下方 37 次密度消融涵蓋 4 款 Gemini 4 模型與 Claude Opus 5.5 High 的 JS + Rust 任務；真實專案 `N=3` 基準係於 `gemini-4-neon-high` 上以 JS/TS 任務測得。
- **事實清單與高解析度載入：** 每次打包皆輸出逐字擷取的 `[REGEXES]`、`[CONSTANTS]`、`[LOOP_BOUNDS]`、`[SYMBOLS]`、`[UNICODE_VERBATIM]` 與 `[TOKENS]` 清單，字形取自經 SHA-256 驗證的 `5.4 KB` 722 字形圖集（`assets/spleen-5x8-gray.bin.gz`），並以 `MediaResolution: "high"` 讀取。
- **模式門檻與快取目錄：** `agy-context pack --set-mode <auto|manual|off>`（或 `npx --package=agy-context-saver@latest agy-context pack --set-mode <auto|manual|off>`）會寫入 `<stateDir>/px-config.json`。`auto`（預設）啟用 `>= 64 KiB` 自動打包、`>= 24 KiB` CLI 打包與 `>= 12 KiB` 視覺對話匯出；`manual` 於對話中執行 CLI `pack` 或 `transcript export --visual` 前要求確認；`off` 於 `PreToolUse` 直接拒絕且無法以 `--force` 繞過。由 ACS 管理的打包輸出寫入工作階段內的 `~/.gemini/antigravity/brain/<conversation-id>/scratch/px/`（獨立終端機寫入 `~/.gemini/cache/agy-context-px/`），超過 20 個包或 24 小時自動清理，且 `agy-context uninstall` 僅清理 ACS 建立的打包資料夾。
- **計費折算公式：** `1 : 0.1 : 5` 依 `non_cache + 0.1 * cache_read + 5 * output` 計算並折算為新增輸入等值（`eq`）；`1 : 0.1 : 8` 將輸出權重計為 `8x`（於 `v3.1.0` `7x11` 消融中純視覺為 `-20.6%`、校準切片為 `-28.8%`；於 `v3.0` `N=3` 真實專案套件中為 `-18.6%`）。

</details>

<details>
<summary><strong>跨模型 6x9 對照 7x11 密度消融彙總表（37 次執行，5 模型）</strong></summary>

| 方案（第 1 輪，5 模型彙總） | 滿分 `25/25` | 總分 | 計費等值（`1 : 0.1 : 5`） | 對照原生 | 平均峰值上下文 | 總耗時 |
| :--- | :---: | :---: | ---: | :---: | ---: | ---: |
| **`native`**（原生純文字，7 檔） | `5/5` | `125/125` | `938,668` | 基準 | `68,317` | `625.4 s` |
| **`v30_6x9_blind`**（`6x9`，8 頁，固定寬度強制換行） | `0/5` | `74/125` | `1,351,907` | `+44.0%` | `33,852`（`-50.4%`） | `1,265.6 s`（`0.49x`） |
| **`p1_6x9_smart`**（`6x9`，8 頁，邊界換行） | `0/5` | `95/125` | `867,615` | `-7.6%` | `37,851`（`-44.6%`） | `687.5 s`（`0.91x`） |
| **`v31_7x11_pure`**（`7x11`，12 頁，零原始碼讀取） | `4/5`（Gemini 4 `4/4`） | `124/125` | `710,739` | **`-24.3%`** | `39,153`（`-42.7%`） | `548.6 s`（**`1.14x`**） |
| **`v31_7x11_cal`**（`7x11`，12 頁 + `<= 60` 行切片） | **`5/5`** | **`125/125`** | **`652,412`** | **`-30.5%`** | `44,299`（`-35.2%`） | **`488.9 s`**（**`1.28x`**） |

各模型完整明細、旗艦模型 `N=3` 變異數與重現指令見：[Visual Pack 密度消融基準](https://paragon-ux.github.io/Agy-Context-Saver/visual-pack-benchmark/)。

</details>

<details>
<summary><strong>真實專案 N=3 基準測試方法與完整數據表（18 次執行，舊版 v3.0 6x9 版面）</strong></summary>

![Core ACS Visual Context Pack 對比原生檔案讀取的 N=3 基準測試（舊版 v3.0 6x9 版面）](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-benchmark.svg)

我們在 `gemini-4-neon-high` 上挑選 3 組真實專案多檔案任務（每組 `162 KB` 至 `265 KB`，5 至 8 個檔案），以交替順序完成 `N=3` 輪對照測試，並於第 2 輪反轉全部 3 組順序。每組比較 `9` 次啟用 ACS 與 `9` 次原生執行（透過 `agy plugin disable/enable agy-context-saver` 隔離並將 `agy-context` 移出 `PATH`，無頭模式、`0` 額外提示詞）。ACS 組在 **9/9** 次執行中皆自主發現並呼叫 `agy-context pack`（原生組 `0/9`），且在功能修改任務中對待編輯的單一檔案堅持以純文字讀取，僅將其餘 4 個上下文檔案打包為 PNG。同模型首輪啟用/停用對照測試顯示，常駐 `rules/AGENTS.md`（`3,394 B`）與技能中繼資料的固定負擔為 **`+1,257` 個初始輸入 Token**（ACS `17,193` 對照原生 `15,936`，`0` MCP Schema）。

| 指標（9 次 ACS 對照 9 次原生彙總） | 原生 Antigravity | Core ACS Visual Pack | 彙總差值（勝出次數） | `N=3` 套件中位數‡ |
| :--- | ---: | ---: | :--- | :--- |
| 非快取新增輸入 Token | `752,698` | `361,995` | **`-51.9%`**（減少 `2.08x`，`9/9`） | `116,941` 對照 `237,293`（**`-50.7%`**） |
| 快取命中讀取 Token | `863,214` | `784,769` | **`-9.1%`**（`7/9`） | `260,895` 對照 `302,901`（**`-13.9%`**） |
| 合計輸入 + 快取 Token | `1,615,912` | `1,146,764` | **`-29.0%`**（減少 `1.41x`，`9/9`） | `377,836` 對照 `533,223`（**`-29.1%`**） |
| 平均峰值上下文佔用 | `76,262` | `35,692` | **`-53.2%`**（縮小 `2.14x`，`9/9`） | `35,193` 對照 `75,409`（**`-53.3%`**） |
| 輸出 Token（總計 / 思考 / 非思考） | `27,211` / `18,396` / `8,815` | `52,469` / `37,045` / `15,424` | `+92.8%` / `+101.4%` / `+75.0%`（`0/9`） | `17,418` 對照 `8,966`（`+94.3%`） |
| 預估淨計費等值（`1 : 0.1 : 5`） | `975,074` eq | `702,817` eq | **`-27.9%`**（`9/9`） | `230,121` 對照 `315,886`（**`-27.2%`**） |
| 預估淨計費等值（`1 : 0.1 : 8`） | `1,056,707` eq | `860,224` eq | **`-18.6%`**（`8/9`） | `284,784` 對照 `344,203`（**`-17.3%`**） |
| 自動化評分量表得分 | `99 / 99` | `99 / 99` | 持平（`100%`） | 每次皆為 `33/33` |
| 工具輪次 / 端對端耗時 | `21` / `236.0 s` | `36` / `467.1 s` | `+15` 輪 / 耗時 `1.98x` | `12` / `158.3 s` 對照 `7` / `80.2 s` |

*‡`N=3` 套件中位數欄中每一列皆個別計算 3 輪迭代的中位數，因此各分項相加未必等於彙總列的獨立中位數。*

**各任務 `N=3` 中位數表現：**
- **任務 1（6 檔安全與治理稽核，`167` 至 `169 KB`，量表 `42/42`）：** 新增輸入 `-45.6%`（`36,836` 對照 `67,691`），峰值上下文 `-49.3%`（`34,285` 對照 `67,690`），`1 : 0.1 : 5` 預估淨計費 `-17.4%`。
- **任務 2（5 檔理解 + 程式碼修改與驗證，`162` 至 `163 KB`，量表 `15/15`）：** 新增輸入 `-42.5%`（`39,871` 對照 `69,358`），峰值上下文 `-39.1%`（`35,632` 對照 `58,481`），`1 : 0.1 : 5` 預估淨計費 `-18.7%`。
- **任務 3（8 檔跨模組上限追蹤，`245` 至 `265 KB`，量表 `42/42`）：** 新增輸入 `-61.5%`（`38,486` 對照 `100,027`），峰值上下文 `-64.1%`（`35,939` 對照 `100,026`），`1 : 0.1 : 5` 預估淨計費 `-40.1%`（`1 : 0.1 : 8` 下為 `-31.9%`）。

完整表格與多語言/邊界基準計畫請見：[上下文節省與基準測試](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/)。

</details>

---

## 3. ACS-Transcript：本機對話檢索與回溯

建置於零相依本機引擎（`lib/transcript-core.mjs`），**ACS-Transcript**（`agy-context transcript`）直接檢索與排查 Desktop、IDE 與 CLI 的本機 JSONL 對話日誌，無須將原始檔案灌入上下文。6 項指令（`read`、`list`、`health`、`query`、`step`、`export`）在暫停 Hook 時也能於任意終端機獨立執行；工作階段內的 `analyze`（`jq` 過濾）與子工作階段 `access` 權限控管則透過 Core ACS 運作。

在一組約 `1.4 MB`（`18,765` 行）的 Antigravity 日誌實測中，ACS-Transcript 的稽核工具階段快了 **`7.06x`**（`47 s` 對照 `332 s`；先前 `N=3` 中位數為 `78 s` / `4.26x`），輪次減少 **`85%`**（`6` 次工具輪 / 共 `7` 輪對照 `47` 輪），輸出減少 **`65%`**（`131.3 KB` 對照 `372.9 KB`），且超過 Antigravity 約 `10 KB` 內嵌門檻的溢位寫檔次數為 **`0` 對照 `25`**。關於三角前綴複利模型、5 組模型 Token 實測與 9 輪稽核演進，請閱讀[研究論文](https://paragon-ux.github.io/Agy-Context-Saver/paper/)第 4 節（[PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf)）。

![Agy-Context-Saver Transcript CLI 對比原生 Antigravity 基準測試](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/transcript-cli-benchmark.svg)

<details>
<summary><strong>4 組對照對話檢索基準測試（模型 Token、快取與效益公式）</strong></summary>

我們在同一推理模型上依交替順序完成了 4 組對話檢索對照測試（`4` 次 ACS 對照 `4` 次隔離原生執行，每對 `N=1`，無頭模式）。兩組皆通過 `4/4` 盲測事實核對，且 ACS 在 4 組中的 3 組找回了原生模式遺漏的已驗證細節：

| 指標 | 原生 Antigravity | 啟用 Agy-Context-Saver | 變化 |
| :--- | ---: | ---: | :--- |
| 非快取輸入 Token | `909,024` | `464,998` | **`-48.8%`** |
| 快取讀取 Token（重送前綴） | `13,153,893` | `2,074,916` | **`-84.2%`** |
| 合計輸入 + 快取（預填總量） | `14,062,917` | `2,539,914` | **`-81.9%`（減少 `5.54x`）** |
| 輸出 Token（總計 / 非思考） | `154,956` / `72,771` | `112,906` / `33,417` | **`-27.1%` / `-54.1%`** |
| 工具輪次 / 溢位寫檔（`> ~10 KB`） | `123` / `54` | `35` / `0` | **輪次 `-71.5%`，`0` 溢位** |
| 端對端耗時 | `899.9 s` | `566.6 s` | **加速 `1.59x`**（`-37.0%`） |

- 由於每一輪都會自快取重送不斷增長的前綴，批次結構化查詢（每輪 `4.31` 對照 `1.41` 個工具，輪次降至 `0.28x`）搭配 `<= 9.2 KB` 的單次內嵌上限（累計輸入降至 `0.51x`），兩者相乘直接帶來 **`84.2%`** 的快取讀取降幅（`~0.28 x ~0.51 ≈ 0.15`）。
- 模型思考 Token 大致持平（`79.5k` 對照 `82.2k`，`-3.3%`），而非思考輸出下降 `54.1%`，省下了原生模式為解析原始 JSONL 與 SQLite 而撰寫臨時 Python/Shell 腳本所耗費的 88 個額外輪次。
- 固定提示成本維持 `0` MCP 工具 Schema（`rules/AGENTS.md` 加技能中繼資料實測首輪增加 `+1,228` 至 `+1,257` 輸入 Token）。針對小檔案的 4 輪短修改不會立即攤平這筆固定成本；Core ACS 的效益重心在於長時間工作階段、高雜訊建置、多檔案大量閱讀與非同步等待任務。

完整 5 組套件與評測方法請見：[上下文節省與基準測試](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/)。

</details>

---

## 文件

### 研究論文

*Breaking Prefix Compounding and Visual Squinting in Coding Agents: Structured Local Transcript Retrieval and Legibility-Calibrated Bitmap Packing*（paragon-ux，Agy-Context-Saver `v3.1.0`，2027 年 1 月）完整整理了 ACS-Transcript 前綴複利研究與 Visual Context Pack 37 次跨模型密度消融，包含 26 篇經核驗的參考文獻與完整可重現評測資料。

- [閱讀網頁版論文](https://paragon-ux.github.io/Agy-Context-Saver/paper/) 或 [下載已編譯 LaTeX PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf)（`10` 頁，單欄預印本排版）
- [LaTeX 原始碼與 BibTeX](https://github.com/paragon-ux/Agy-Context-Saver/tree/main/paper) · [37 次原始 JSONL 資料集](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/data/visual-pack-ablation-37runs.jsonl) · [重現測試腳本](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/scripts/bench-visual-pack.mjs)

### 指南與參考

- [Core ACS](https://paragon-ux.github.io/Agy-Context-Saver/core-acs/)：即時工作階段防護、Visual Context Pack、RTK 路由、檔案讀取限制、計時退避與子工作階段權限控管。
- [上下文節省與基準測試](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/)：`N=3` Visual Pack 數據表、對話 Token/快取表、效益推導、RTK 1.1.0 範例實測與方法說明。
- [Visual Pack 密度消融基準](https://paragon-ux.github.io/Agy-Context-Saver/visual-pack-benchmark/)：Gemini 4 四款模型與 Claude Opus 5.5 High 的 37 次 `6x9` 對照 `7x11` 評測及可重現 CLI 工具。
- [ACS-Transcript](https://paragon-ux.github.io/Agy-Context-Saver/transcript/)：本機對話引擎完整 8 項指令、日誌追蹤、遙測統計、對話與終端機模式及匯出功能。
- [安裝與設定](https://paragon-ux.github.io/Agy-Context-Saver/installation/)：環境需求、安裝異動的所有路徑、`PATH` 設定與還原解除安裝。
- [文件總覽](https://paragon-ux.github.io/Agy-Context-Saver/)：系統架構、RTK 支援矩陣、完整 CLI 參考、發布流程與路線圖。

### 相關專案

以下獨立 Antigravity 外掛可單獨安裝，也能搭配協作（ACS 於任意工作階段底層提供全域 Hook、RTK、Visual Context Pack 與本機對話檢索/權限層）：

- [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator)（[文件](https://paragon-ux.github.io/Agy-Orchestrator/)）：純技能外掛（`0` Hook、`0` MCP），透過 `/orchestrate` 由單一協調者處理高度相依的開發任務、即時瀏覽器檢查與獨立上下文唯讀審查。
- [Agy-Squad](https://github.com/paragon-ux/Agy-Squad)（[文件](https://paragon-ux.github.io/Agy-Squad/)）：受控 `/swarm` 協作看板、子 Agent 審查分組、內建審查指令（`/pr-review`、`/full-review`、`/day-one-review`）與具備 SHA-256 及對話紀錄稽核的證據包。

## 引用

若在研究論文或工程報告中引用本論文、基準數據或 Agy-Context-Saver，請使用 [`CITATION.cff`](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/CITATION.cff) 或下方 BibTeX 條目：

```bibtex
@misc{paragonux2027acs,
  title        = {Breaking Prefix Compounding and Visual Squinting in Coding Agents: Structured Local Transcript Retrieval and Legibility-Calibrated Bitmap Packing},
  author       = {{paragon-ux}},
  year         = {2027},
  month        = jan,
  howpublished = {Agy-Context-Saver v3.1.0 Technical Report},
  url          = {https://paragon-ux.github.io/Agy-Context-Saver/paper/}
}
```

## 致謝

Agy-Context-Saver 建構於以下開源專案與點陣字型成果之上：

- **[RTK (Rust Token Killer)](https://github.com/rtk-ai/rtk)**（RTK AI Labs）：驅動 Core ACS 對建置、測試與 `git` 終端機輸出的壓縮（`agy-context setup` 自動安裝並驗證經 SHA-256 固定的發布執行檔，`>= 1.1.0`）。
- **[`teamchong/pxpipe`](https://github.com/teamchong/pxpipe)** 與 `claude-image-proxy` 貢獻者：建構了針對視覺模型的 Spleen `5x8` 視覺程式碼代理，啟發了 Visual Context Pack 的免代理 Node.js 繪製器（`lib/px-core.mjs`，[MIT 授權](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/PXPIPE_LICENSE.txt)）。
- **[Spleen](https://github.com/fcambus/spleen)**（Frederic Cambus，[BSD-2-Clause 授權](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/SPLEEN_LICENSE.txt)）與 **[GNU Unifont 16.0.04](https://unifoundry.com/unifont/)**（Roman Czyborra 與 Paul Hardy，[OFL-1.1 或含字型例外條款的 GPL-2.0-or-later](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/UNIFONT_LICENSE.txt)）：提供內建於 `assets/spleen-5x8-gray.bin.gz` 的 ASCII 與 Unicode 後備字形。

## 授權

本專案原始碼採用 [MIT 授權條款](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/LICENSE)（Copyright (c) 2026 paragon-ux）。發布套件隨附之點陣字型字形採用複合 SPDX 聲明：`MIT AND BSD-2-Clause AND (OFL-1.1 OR GPL-2.0-or-later WITH Font-exception-2.0)`。商業與企業使用者可為內建 Unifont 後備字形選用 SIL Open Font License 1.1（`OFL-1.1`）。維護者可執行 `node scripts/build-px-atlas.mjs --verify` 從原始碼重建字形圖集並驗證固定雜湊值。
