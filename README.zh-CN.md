<p align="center">
  <img src="https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/assets/logo.svg" width="140" alt="Agy-Context-Saver shield crest">
</p>

<h1 align="center">Agy-Context-Saver</h1>

<p align="center"><strong>面向 Google Antigravity 的零 MCP 上下文防护、Visual Context Pack 与本地会话检索插件</strong></p>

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

<p align="center"><a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/README.md">English</a> &middot; <strong>简体中文</strong> &middot; <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/README.zh-TW.md">繁體中文</a> &middot; <a href="#快速开始">快速开始</a> &middot; <a href="https://paragon-ux.github.io/Agy-Context-Saver/paper/">研究论文</a> &middot; <a href="https://paragon-ux.github.io/Agy-Context-Saver/">文档</a> &middot; <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/CHANGELOG.md">更新日志</a></p>

**Agy-Context-Saver** 让 Google Antigravity（Desktop、IDE 与 `agy` CLI）的长会话保持精简高效，无需运行 MCP 服务器，也不代理 API 流量。通过单个本地 `PreToolUse` Hook，它将冗长的构建与测试日志交由 [RTK](https://github.com/rtk-ai/rtk) 压缩，把大批多文件代码读取打包为带行号的 PNG 页面（**Visual Context Pack**），拦停轮询死循环、保护关键配置文件，并检索本地会话历史（**ACS-Transcript**）。

| 批量读取新增输入 | 峰值上下文窗口 | 会话检索预填充量 | 资源占用与形态 |
| :---: | :---: | :---: | :---: |
| **`-51.9%`**<br><sub>8 文件打包达 `-61.5%` &middot; `99/99` 评分满分</sub> | **`-53.2%`**<br><sub>峰值缩小 `2.14x` &middot; `N=3`（18 次运行）</sub> | **`-81.9%`**<br><sub>审计提速 `7.06x` &middot; `0` 次落盘溢出</sub> | **`0` MCP**<br><sub>`0` 运行时依赖 &middot; `0` 代理或客户端修改</sub> |

![Agy-Context-Saver 架构：Core ACS、Visual Context Pack 与 ACS-Transcript](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/architecture-overview.svg)

---

## 快速开始

需要 **Node.js 22+** 与 Google Antigravity Desktop / IDE 2.0+ 或 `agy` CLI，支持 Linux、macOS 与 Windows（已在 `agy` 1.6.1 至 1.6.7 上验证）。

```bash
npx --package=agy-context-saver@latest agy-context setup
npx --package=agy-context-saver@latest agy-context status
```

> [!TIP]
> 请运行 `agy-context setup`（不要仅运行 `agy plugin install`），以完成全局 Hook、终端 CLI 入口以及经 SHA-256 校验的 RTK（`>= 1.1.0`）注册，随后重新加载 Antigravity。完整改动清单见：[安装与本机变更说明](https://paragon-ux.github.io/Agy-Context-Saver/installation/#what-setup-changes-on-your-machine)。

### 暂停或卸载

在 Desktop / IDE 中暂停实时 Hook，可在 **Customizations -> Plugins** 里停用 `agy-context-saver`；在终端中可执行：

```bash
# 暂停实时 Hook（独立终端命令仍可用；恢复请运行：agy plugin enable agy-context-saver）
agy plugin disable agy-context-saver

# 移除 Hook、CLI 入口、缓存的 Visual Pack 图片及插件注册（加 --restore-backups 可还原原有 Hook）
npx --package=agy-context-saver@latest agy-context uninstall
```

卸载不会触碰其他插件、第三方 MCP 服务器、你在 `scratch/` 中的个人文件以及此前已安装的 RTK 与配置。卸载后请重新加载 Antigravity。

### 日常使用方式与 Agent 视角

- **你需要输入什么：** 日常对话无需额外操作，照常提问、读代码、跑构建与测试即可。当你询问历史进展（例如“压缩前哪条命令失败了？”、“把本次会话导出为 Markdown”）时，Agent 会自动调用 `agy-context transcript`。6 个会话命令（`read`、`list`、`health`、`query`、`step`、`export`）以及 `agy-context pack` 也可在任意终端直接运行。
- **Agent 会看到什么：** 常驻加载 `rules/AGENTS.md`（`3.5 KB`）、11 份按需读取的参考文档（5 份 Core ACS、6 份 ACS-Transcript），以及在触发读取或轮询上限时收到的简短提示。检索历史时，它会收到带步骤与行号定位的精简摘要，自动捕获退出码为 `0` 的隐性失败，并查看 Token 与压缩统计，而非直接塞入原始 JSONL。

---

## 1. Core ACS：实时会话防护

Core ACS 通过单个全局 `PreToolUse` Hook 管理顶层会话、子 Agent 与 `/swarm` 工作节点，同时完整保留 Antigravity 原生的终端、文件与任务工具（空闲轮次 `0` 个 MCP 工具定义）。

| 上下文浪费来源 | Core ACS 如何解决 |
| :--- | :--- |
| **冗长的构建、测试与 `git` 输出** | 将高噪声命令（`pytest`、`vitest`、`jest`、`tsc`、`eslint`、`ruff`、`cargo`、`go`、依赖安装、`docker`、`kubectl`、`git status/push/pull/fetch`）交由 [RTK](https://github.com/rtk-ai/rtk) 压缩，本地示例测试输出可减少 `60%` 至 `96%`。精确查找与差异工具（`rg`、`grep`、`find`、`git diff/show/log`）、管道及 `--json`/`--porcelain` 参数原样放行（设置 `AGY_RTK_MODE=off` 可跳过 RTK）。 |
| **超大单文件与多文件批量读取** | `800` 行 / `45 KiB` 以内的工作区文件一次完整读取，更大文件按段切片。拦截 `read_many_files`，在受支持的视觉模型上将 `>= 64 KiB` 的多文件代码自动打包为 Visual Context Pack 图片，否则回退为受控文本读取。 |
| **反复轮询后台任务** | 对重复查询后台任务状态施加递增等待间隔（`30 s` 至最高 `10 min`；直接子 Agent 先允许 `30 s`，随后递增至 `180 s` 至 `10 min`），阻止直接读取运行中的 `RUNNING` 原始日志，累计 5 次过早查询后要求确认。 |
| **误改关键配置与会话数据库** | 禁止写入 Hook 文件、状态文件、`hooks.json` 与会话数据库；修改 `benchmarks/` 或 `scoring/` 前要求确认（设置 `AGY_DISABLE_BENCHMARK_GUARD=1` 可跳过）。当 JSONL 日志缺少宿主内部记录（如 HTTP 429、改写后的参数或会话分支前记录）时，顶层会话仍可执行只读 SQLite 查询（`mode=ro`）。 |
| **子 Agent 越权读取历史记录** | 父会话可对子 Agent 与 `/swarm` 工作节点设定历史访问策略（`open`、`allowlist`、`self-only`、`deny`），并用单条命令汇总检查所有子任务运行状态（`agy-context transcript health --parent`）。这套多 Agent 治理层同样支撑 [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) 与 [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator)。 |

### 与相近工具的对比

| 相近工具 | 与 ACS 的区别 |
| :--- | :--- |
| **独立 RTK** | ACS 复用 RTK 压缩终端输出，并在此之上通过同一 Hook 增加文件读取上限、Visual Context Pack、轮询退避、关键文件写保护及本地会话检索与权限控制。 |
| **MCP 上下文服务器** *（如 `context-mode`）* | MCP 服务器需要常驻后台进程并在每轮注入工具 Schema；ACS 保持 `0` MCP 服务器，直接沿用 Antigravity 原生 `read_file` 与 `run_command`。 |
| **`pxpipe`** | `pxpipe` 通过本地 HTTP 代理拦截 API 流量；ACS 直接在本地 Node.js（`lib/px-core.mjs`）渲染 Spleen 5x8（`7x11` 间距）PNG 并经原生 `read_file` 加载，不触碰 API 流量与 OAuth 令牌。 |

<details>
<summary><strong>对比默认 Antigravity 与 Core ACS 防护效果（架构对比图）</strong></summary>

![默认 Antigravity 会话与启用 Agy-Context-Saver 的对比](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/default-vs-context-saver.svg)

</details>

---

## 2. Visual Context Pack（免代理、类 pxpipe 的 Gemini 4 视觉 PNG 读取）

以纯文本一次读取 5 到 8 个大文件会迅速占满上下文，而仅保留大纲的代码摘要会丢失函数体细节，导致 Agent 重复造轮子。**Visual Context Pack**（`agy-context pack`）将带行号的完整源码渲染为紧凑的无损 PNG 页面，并附带精确文本事实清单，利用视觉模型按像素尺寸而非字符数计费的特性压缩输入。在真实仓库 `N=3` 评测中，它将新增输入 Token 降低了 **`51.9%`**；在 `v3.1.0` `7x11` 密度消融中，它将加权计费成本降低了 **`24.3%` 至 `30.5%`**，且读取速度提升 **`1.14x` 至 `1.28x`**。

| 能力 | 工作方式 |
| :--- | :--- |
| **完整源码 + 精确事实清单** | 通过 `lib/px-core.mjs` 与内置 Spleen `5x8` 位图字体（Gemini 默认 `7x11` 间距、`222` 列、按词元与行边界智能换行，默认上限 `20` 页）生成 `<= 1568x728` 无损 PNG，并配对输出正则、常量、`<`/`<=` 循环边界、Rust 符号、Unicode 字符串及令牌/URL 字面量的精确文本清单，确保关键数值不只依赖小像素辨识。 |
| **语言感知排版与密钥过滤** | 针对 Python、YAML、Makefile、Haskell、Nim 自动切换保持缩进的 3 栏布局（`git diff` 为 2 栏），遵守 `.gitignore`，并自动跳过常见敏感路径（`.env*`、`*.tfvars*`、`*.tfstate*`、`*.pem`、`*.key`、SSH 私钥、`secrets/`、`credentials/`、`private-keys/`）。 |
| **原生并行读取，修改前必读文本** | 在单轮并行原生 `read_file` 中载入全部 PNG 页面；小文件（自动触发 `< 64 KiB` / CLI `< 24 KiB`）保持纯文本读取，且在调用 `edit_file`、精确引用语法或核验事实清单未收录的字面量与注释前，按 `<= 60` 行切片逐字读取文本。 |
| **零外部基础设施** | 仅使用 Node.js 内置 `zlib` 渲染，零 HTTP 代理、零运行时 npm 依赖、零 MCP 服务器。 |

![Visual Context Pack 跨模型密度消融：5 款模型的准确率与计费成本对比](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-density-ablation.svg)

### 实际渲染 PNG 样例

![Visual Context Pack 历史示例 page-001.png（1568x728，Spleen 5x8 带行号源码）](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-example.png)

*历史未经修改的 `5x8` 示例 `page-001.png`（`1568x728`，`83.8 KB`），由 `agy-context pack lib/backoff.mjs scripts/hook/task-guard.mjs lib/access-policy.mjs` 生成（源码共 `85.6 KB` -> 4 页，预估节省 `79.2%` 输入 Token）。*

### CLI 示例

```bash
agy-context pack lib/ scripts/hook/ --include "**/*.mjs"         # 将目录打包为 PNG 页面 + 事实清单
agy-context pack --git --exclude "**/*.test.js"                  # 打包工作区变更与未跟踪文本文件
agy-context pack --diff main src/                                # 打包指定目录的分支 diff
agy-context transcript export current --visual --pre-compaction  # 打包压缩前脱敏时间线索引
```

### 速度、准确率与控制

- **打包后快于原生纯文本（`v3.1.0` `7x11` 密度消融，5 模型共 37 次运行）：** 将像素单元格从 `6x9`（8 页）放宽至 `7x11`（12 页 + 边界感知换行）后，消除了旧版 `v3.0` `6x9` 因字迹过密引发的额外思考开销（旧版真实仓库 `N=3` 中思考 Token `+101.4%`、耗时 `1.98x`；`6x9` 压力测试中慢 `2.02x`）。在 `123.9 KB`（`3,918` 行）的 7 文件 JS + Rust 基准压力测试中（覆盖 4 个 Gemini 4 模型与 Claude Opus 5.5 High），`v3.1.0` `7x11` 在 4 个 Gemini 4 模型上全部取得 **`12/12`（`100%`）** 满分 `25/25`（此前 `6x9` 为 `0/12`），将 Gemini 4 思考 Token 压低至原生纯文本以下（纯视觉少 `15.9%`，配合 `<= 60` 行切片少 `31.6%`），5 模型汇总加权计费成本（`1 : 0.1 : 5`）降低 **`24.3%`** 至 **`30.5%`**，且读取速度**比原生快 `1.14x` 至 `1.28x`**。
- **何时保持纯文本：** 本地 PNG 渲染耗时 `< 0.5 s`，短任务上唯一剩余的延迟开销仅是首次调用 `agy-context pack` 的一次额外命令轮次；小文件或单轮查询保持纯文本读取（自动模式 `< 64 KiB` / CLI `< 24 KiB`）。关于形式化计费模型与密度-成本反比定律，请阅读[研究论文](https://paragon-ux.github.io/Agy-Context-Saver/paper/)第 5 节（[PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf)），完整原始表格与复现脚本见 [Visual Pack 密度消融基准](https://paragon-ux.github.io/Agy-Context-Saver/visual-pack-benchmark/)。
- **模型安全与长会话：** 活跃会话会自动识别当前模型；若模型未知或不属于受支持的 Gemini 4 视觉模型，默认回退纯文本（除非显式传入 `--force`）。当上下文超过 `150k` Token 时，建议在短期 `research` 子 Agent 内打包，避免图片页面长期驻留在主对话历史中。
- **模式切换（`auto` | `manual` | `off`）：** 运行 `agy-context pack --set-mode <auto|manual|off>` 可在 Desktop、IDE 与 CLI 间持久化默认模式（也可通过环境变量 `AGY_PX_MODE` 按终端覆盖）。`manual` 关闭自动打包并在对话中打包前请求确认；`off` 在会话内彻底禁用视觉打包。

<details>
<summary><strong>支持的模型、模式阈值、缓存清理与计费折算说明</strong></summary>

- **受支持的视觉模型（Gemini 4 系列）：** `PreToolUse` 会从活跃会话自动注入 `--model`（若缺失则回退至 `transcript.jsonl` 末尾记录，独立终端默认 `gemini-4`）。支持范围涵盖已验证的 Gemini 4 系列（Argon、Neon、Carbon、Hydrogen、Pro、Flash）、Gemini Helium 与 `Orchestrator`（`gemini-pro-orchestrator`、`Orchestrator (Neon|Carbon)`）；非 Gemini 4 模型（包括 Claude、Gemini 3.x 与 GPT）以及 `lite` 变体默认保持纯文本读取（除非传入 `--force`）。下方 37 次密度消融覆盖 4 款 Gemini 4 模型与 Claude Opus 5.5 High 的 JS + Rust 任务；真实仓库 `N=3` 基准基于 `gemini-4-neon-high` 的 JS/TS 任务测得。
- **事实清单与高清加载：** 每次打包都会生成逐字提取的 `[REGEXES]`、`[CONSTANTS]`、`[LOOP_BOUNDS]`、`[SYMBOLS]`、`[UNICODE_VERBATIM]` 与 `[TOKENS]` 清单，字形来自经 SHA-256 校验的 `5.4 KB` 722 字形图集（`assets/spleen-5x8-gray.bin.gz`），并以 `MediaResolution: "high"` 读取。
- **模式阈值与缓存目录：** `agy-context pack --set-mode <auto|manual|off>`（或 `npx --package=agy-context-saver@latest agy-context pack --set-mode <auto|manual|off>`）会写入 `<stateDir>/px-config.json`。`auto`（默认）启用 `>= 64 KiB` 自动打包、`>= 24 KiB` CLI 打包与 `>= 12 KiB` 视觉会话导出；`manual` 在对话中运行 CLI `pack` 或 `transcript export --visual` 前请求确认；`off` 在 `PreToolUse` 中硬拒绝且不可用 `--force` 绕过。ACS 管理的打包输出写入会话内的 `~/.gemini/antigravity/brain/<conversation-id>/scratch/px/`（独立终端写入 `~/.gemini/cache/agy-context-px/`），超过 20 个包或 24 小时自动清理，且 `agy-context uninstall` 仅清理 ACS 创建的打包目录。
- **计费折算公式：** `1 : 0.1 : 5` 按 `non_cache + 0.1 * cache_read + 5 * output` 计算并折合为新增输入等效值（`eq`）；`1 : 0.1 : 8` 将输出权重计为 `8x`（在 `v3.1.0` `7x11` 消融中纯视觉为 `-20.6%`、校准切片为 `-28.8%`；在 `v3.0` `N=3` 真实仓库套件中为 `-18.6%`）。

</details>

<details>
<summary><strong>跨模型 6x9 对比 7x11 密度消融汇总表（37 次运行，5 模型）</strong></summary>

| 方案（第 1 轮，5 模型汇总） | 满分 `25/25` | 总分 | 计费等效（`1 : 0.1 : 5`） | 对比原生 | 平均峰值上下文 | 总耗时 |
| :--- | :---: | :---: | ---: | :---: | ---: | ---: |
| **`native`**（原生纯文本，7 文件） | `5/5` | `125/125` | `938,668` | 基准 | `68,317` | `625.4 s` |
| **`v30_6x9_blind`**（`6x9`，8 页，固定宽度硬换行） | `0/5` | `74/125` | `1,351,907` | `+44.0%` | `33,852`（`-50.4%`） | `1,265.6 s`（`0.49x`） |
| **`p1_6x9_smart`**（`6x9`，8 页，边界换行） | `0/5` | `95/125` | `867,615` | `-7.6%` | `37,851`（`-44.6%`） | `687.5 s`（`0.91x`） |
| **`v31_7x11_pure`**（`7x11`，12 页，零源码读取） | `4/5`（Gemini 4 `4/4`） | `124/125` | `710,739` | **`-24.3%`** | `39,153`（`-42.7%`） | `548.6 s`（**`1.14x`**） |
| **`v31_7x11_cal`**（`7x11`，12 页 + `<= 60` 行切片） | **`5/5`** | **`125/125`** | **`652,412`** | **`-30.5%`** | `44,299`（`-35.2%`） | **`488.9 s`**（**`1.28x`**） |

各模型完整明细、旗舰模型 `N=3` 方差与复现命令见：[Visual Pack 密度消融基准](https://paragon-ux.github.io/Agy-Context-Saver/visual-pack-benchmark/)。

</details>

<details>
<summary><strong>真实仓库 N=3 基准测试方法与完整数据表（18 次运行，旧版 v3.0 6x9 布局）</strong></summary>

![Core ACS Visual Context Pack 对比原生文件读取的 N=3 基准测试（旧版 v3.0 6x9 布局）](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-benchmark.svg)

我们在 `gemini-4-neon-high` 上选取 3 组真实仓库多文件任务（每组 `162 KB` 至 `265 KB`，5 至 8 个文件），按交替顺序完成 `N=3` 轮对照测试，并在第 2 轮反转全部 3 组执行顺序。每组对比 `9` 次启用 ACS 与 `9` 次原生运行（通过 `agy plugin disable/enable agy-context-saver` 隔离并将 `agy-context` 移出 `PATH`，无头模式，`0` 条额外提示词）。ACS 组在 **9/9** 次运行中自主发现并调用了 `agy-context pack`（原生组 `0/9`），且在功能修改任务中对需编辑的单个文件坚持逐字文本读取、仅将其余 4 个上下文文件打包为 PNG。同模型首轮启用/关闭对照测试显示，常驻 `rules/AGENTS.md`（`3,394 B`）与技能元数据的固定输入开销为 **`+1,257` 个初始输入 Token**（ACS `17,193` 对比原生 `15,936`，`0` MCP Schema）。

| 指标（9 次 ACS 对比 9 次原生汇总） | 原生 Antigravity | Core ACS Visual Pack | 汇总差值（胜出次数） | `N=3` 套件中位数‡ |
| :--- | ---: | ---: | :--- | :--- |
| 非缓存新增输入 Token | `752,698` | `361,995` | **`-51.9%`**（减少 `2.08x`，`9/9`） | `116,941` 对比 `237,293`（**`-50.7%`**） |
| 缓存命中读取 Token | `863,214` | `784,769` | **`-9.1%`**（`7/9`） | `260,895` 对比 `302,901`（**`-13.9%`**） |
| 合计输入 + 缓存 Token | `1,615,912` | `1,146,764` | **`-29.0%`**（减少 `1.41x`，`9/9`） | `377,836` 对比 `533,223`（**`-29.1%`**） |
| 平均峰值上下文占用 | `76,262` | `35,692` | **`-53.2%`**（缩小 `2.14x`，`9/9`） | `35,193` 对比 `75,409`（**`-53.3%`**） |
| 输出 Token（总计 / 思考 / 非思考） | `27,211` / `18,396` / `8,815` | `52,469` / `37,045` / `15,424` | `+92.8%` / `+101.4%` / `+75.0%`（`0/9`） | `17,418` 对比 `8,966`（`+94.3%`） |
| 预估净计费等效值（`1 : 0.1 : 5`） | `975,074` eq | `702,817` eq | **`-27.9%`**（`9/9`） | `230,121` 对比 `315,886`（**`-27.2%`**） |
| 预估净计费等效值（`1 : 0.1 : 8`） | `1,056,707` eq | `860,224` eq | **`-18.6%`**（`8/9`） | `284,784` 对比 `344,203`（**`-17.3%`**） |
| 自动化评分量表得分 | `99 / 99` | `99 / 99` | 持平（`100%`） | 每次均为 `33/33` |
| 工具轮次 / 端到端耗时 | `21` / `236.0 s` | `36` / `467.1 s` | `+15` 轮 / 耗时 `1.98x` | `12` / `158.3 s` 对比 `7` / `80.2 s` |

*‡`N=3` 套件中位数列中每一行均单独取 3 轮迭代的中位数，因此各分项之和未必等于汇总行的独立中位数。*

**各任务 `N=3` 中位数表现：**
- **任务 1（6 文件安全与治理审计，`167` 至 `169 KB`，量表 `42/42`）：** 新增输入 `-45.6%`（`36,836` 对比 `67,691`），峰值上下文 `-49.3%`（`34,285` 对比 `67,690`），`1 : 0.1 : 5` 预估净计费 `-17.4%`。
- **任务 2（5 文件理解 + 代码修改与验证，`162` 至 `163 KB`，量表 `15/15`）：** 新增输入 `-42.5%`（`39,871` 对比 `69,358`），峰值上下文 `-39.1%`（`35,632` 对比 `58,481`），`1 : 0.1 : 5` 预估净计费 `-18.7%`。
- **任务 3（8 文件跨模块上限追踪，`245` 至 `265 KB`，量表 `42/42`）：** 新增输入 `-61.5%`（`38,486` 对比 `100,027`），峰值上下文 `-64.1%`（`35,939` 对比 `100,026`），`1 : 0.1 : 5` 预估净计费 `-40.1%`（`1 : 0.1 : 8` 下为 `-31.9%`）。

完整表格及多语言/边界基准计划见：[上下文节省与基准测试](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/)。

</details>

---

## 3. ACS-Transcript：本地会话检索与回溯

基于零依赖本地引擎（`lib/transcript-core.mjs`），**ACS-Transcript**（`agy-context transcript`）直接检索与排查 Desktop、IDE 与 CLI 的本地 JSONL 会话日志，无需将原始文件塞入上下文。6 条命令（`read`、`list`、`health`、`query`、`step`、`export`）在暂停 Hook 时也能在任意终端独立使用；会话内的 `analyze`（`jq` 过滤）与子会话 `access` 策略控制通过 Core ACS 运行。

在一组约 `1.4 MB`（`18,765` 行）的 Antigravity 日志实测中，ACS-Transcript 的审计工具阶段快了 **`7.06x`**（`47 s` 对比 `332 s`；此前 `N=3` 中位数为 `78 s` / `4.26x`），轮次减少 **`85%`**（`6` 次工具轮 / 共 `7` 轮对比 `47` 轮），输出量减少 **`65%`**（`131.3 KB` 对比 `372.9 KB`），且超过 Antigravity 约 `10 KB` 内联阈值的落盘溢出次数为 **`0` 对比 `25`**。关于三角前缀复利模型、5 组模型 Token 实测及 9 轮审计演进，请阅读[研究论文](https://paragon-ux.github.io/Agy-Context-Saver/paper/)第 4 节（[PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf)）。

![Agy-Context-Saver Transcript CLI 对比原生 Antigravity 基准测试](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/transcript-cli-benchmark.svg)

<details>
<summary><strong>4 组对照会话检索基准测试（模型 Token、缓存与收益公式）</strong></summary>

我们在同一推理模型上按交替顺序完成了 4 组会话检索对照测试（`4` 次 ACS 对比 `4` 次隔离原生运行，每对 `N=1`，无头模式）。两组均通过 `4/4` 盲评事实校验，且 ACS 在 4 组中的 3 组找回了原生模式遗漏的已验证细节：

| 指标 | 原生 Antigravity | 启用 Agy-Context-Saver | 变化 |
| :--- | ---: | ---: | :--- |
| 非缓存输入 Token | `909,024` | `464,998` | **`-48.8%`** |
| 缓存读取 Token（重发前缀） | `13,153,893` | `2,074,916` | **`-84.2%`** |
| 合计输入 + 缓存（预填充总量） | `14,062,917` | `2,539,914` | **`-81.9%`（减少 `5.54x`）** |
| 输出 Token（总计 / 非思考） | `154,956` / `72,771` | `112,906` / `33,417` | **`-27.1%` / `-54.1%`** |
| 工具轮次 / 落盘溢出（`> ~10 KB`） | `123` / `54` | `35` / `0` | **轮次 `-71.5%`，`0` 溢出** |
| 端到端耗时 | `899.9 s` | `566.6 s` | **提速 `1.59x`**（`-37.0%`） |

- 由于每一轮都会从缓存重发不断增长的前缀，批量结构化查询（每轮 `4.31` 对比 `1.41` 个工具，轮次降至 `0.28x`）叠加 `<= 9.2 KB` 的单次内联上限（累计输入降至 `0.51x`），两者叠加直接带来 **`84.2%`** 的缓存读取降幅（`~0.28 x ~0.51 ≈ 0.15`）。
- 模型思考 Token 基本持平（`79.5k` 对比 `82.2k`，`-3.3%`），而非思考输出下降 `54.1%`，省去了原生模式下为解析原始 JSONL 和 SQLite 编写临时 Python/Shell 脚本所消耗的 88 个额外轮次。
- 固定提示开销始终保持 `0` MCP 工具 Schema（`rules/AGENTS.md` 加技能元数据实测首轮增加 `+1,228` 至 `+1,257` 输入 Token）。针对小文件的 4 轮短编辑无法立刻收回这部分固定开销；Core ACS 的收益重点在于长会话、高噪声构建、多文件大批量阅读以及异步等待任务。

完整 5 组套件与评测方法见：[上下文节省与基准测试](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/)。

</details>

---

## 文档

### 研究论文

*Breaking Prefix Compounding and Visual Squinting in Coding Agents: Structured Local Transcript Retrieval and Legibility-Calibrated Bitmap Packing*（paragon-ux，Agy-Context-Saver `v3.1.0`，2027 年 1 月）系统整理了 ACS-Transcript 前缀复利实验与 Visual Context Pack 37 次跨模型密度消融，包含 26 篇经核验的参考文献与完整可复现评测材料。

- [阅读网页版论文](https://paragon-ux.github.io/Agy-Context-Saver/paper/) 或 [下载已编译 LaTeX PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf)（`10` 页，单栏预印本排版）
- [LaTeX 源码与 BibTeX](https://github.com/paragon-ux/Agy-Context-Saver/tree/main/paper) · [37 次原始 JSONL 数据集](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/data/visual-pack-ablation-37runs.jsonl) · [复现测试脚本](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/scripts/bench-visual-pack.mjs)

### 指南与参考

- [Core ACS](https://paragon-ux.github.io/Agy-Context-Saver/core-acs/)：实时会话防护、Visual Context Pack、RTK 路由、文件读取限制、计时退避与子会话权限控制。
- [上下文节省与基准测试](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/)：`N=3` Visual Pack 数据表、会话 Token/缓存表、收益推演、RTK 1.1.0 示例实测与方法说明。
- [Visual Pack 密度消融基准](https://paragon-ux.github.io/Agy-Context-Saver/visual-pack-benchmark/)：Gemini 4 四款模型与 Claude Opus 5.5 High 的 37 次 `6x9` 对比 `7x11` 评测及可复现 CLI 工具。
- [ACS-Transcript](https://paragon-ux.github.io/Agy-Context-Saver/transcript/)：本地会话引擎完整 8 条命令、日志追踪、遥测统计、对话与终端模式及导出功能。
- [安装与配置](https://paragon-ux.github.io/Agy-Context-Saver/installation/)：环境要求、安装修改的全部路径、`PATH` 配置与回滚卸载。
- [文档总览](https://paragon-ux.github.io/Agy-Context-Saver/)：系统架构、RTK 支持矩阵、完整 CLI 参考、发布流程与路线图。

### 相关项目

以下独立 Antigravity 插件可单独使用，也可组合协同（ACS 在任意会话底层提供全局 Hook、RTK、Visual Context Pack 与本地会话检索/权限层）：

- [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator)（[文档](https://paragon-ux.github.io/Agy-Orchestrator/)）：纯技能插件（`0` Hook、`0` MCP），通过 `/orchestrate` 实现单协调者处理高耦合开发、真实浏览器核验与独立上下文只读审查。
- [Agy-Squad](https://github.com/paragon-ux/Agy-Squad)（[文档](https://paragon-ux.github.io/Agy-Squad/)）：受控 `/swarm` 协作面板、子 Agent 审查分组、开箱即用审查命令（`/pr-review`、`/full-review`、`/day-one-review`）以及带 SHA-256 与会话日志审计的证据包。

## 引用

如果在研究论文或工程报告中引用本论文、基准数据或 Agy-Context-Saver，请使用 [`CITATION.cff`](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/CITATION.cff) 或下方 BibTeX 条目：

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

## 致谢

Agy-Context-Saver 构建于以下开源项目与位图字体成果之上：

- **[RTK (Rust Token Killer)](https://github.com/rtk-ai/rtk)**（RTK AI Labs）：驱动 Core ACS 对构建、测试与 `git` 终端输出的压缩（`agy-context setup` 自动安装经 SHA-256 校验的预编译二进制文件，`>= 1.1.0`）。
- **[`teamchong/pxpipe`](https://github.com/teamchong/pxpipe)** 及 `claude-image-proxy` 贡献者：构建了面向视觉模型的 Spleen `5x8` 视觉代码代理，启发了 Visual Context Pack 的免代理 Node.js 渲染器（`lib/px-core.mjs`，[MIT 许可证](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/PXPIPE_LICENSE.txt)）。
- **[Spleen](https://github.com/fcambus/spleen)**（Frederic Cambus，[BSD-2-Clause 许可证](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/SPLEEN_LICENSE.txt)）与 **[GNU Unifont 16.0.04](https://unifoundry.com/unifont/)**（Roman Czyborra 与 Paul Hardy，[OFL-1.1 或带字体例外的 GPL-2.0-or-later](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/UNIFONT_LICENSE.txt)）：提供内置于 `assets/spleen-5x8-gray.bin.gz` 的 ASCII 与 Unicode 回退字形。

## 许可证

本仓库源代码采用 [MIT 许可证](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/LICENSE)（Copyright (c) 2026 paragon-ux）。发布包随附的位图字体字形采用复合 SPDX 声明：`MIT AND BSD-2-Clause AND (OFL-1.1 OR GPL-2.0-or-later WITH Font-exception-2.0)`。商业与企业用户可为内置 Unifont 回退字形选择 SIL Open Font License 1.1（`OFL-1.1`）。维护者可运行 `node scripts/build-px-atlas.mjs --verify` 从源码重建字形图集并核验固定校验和。
