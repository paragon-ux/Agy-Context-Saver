---
name: context-governance
description: >-
  Use ONLY when explicitly configuring or troubleshooting Agy-Context-Saver features
  outside rules/AGENTS.md: sanitized and user-only transcript export, transcript access policies,
  opt-in stall watchdogs or remote CI timers, RTK pre-gate/config, or agy-context
  setup/status/uninstall. Do NOT load for routine quick builds, tests, file reads,
  or standard transcript queries already covered by rules/AGENTS.md (load for
  hang-prone/unattended stall watchdogs or remote CI timers).
---

# Context Governance (`Agy-Context-Saver` + `RTK`)

Follow the always-loaded `rules/AGENTS.md` for routine read choices, batched edits, Pure Yield, and transcript queries. Use this skill for the on-demand workflows below. Consult the linked references for flag details, hook exceptions, or worked examples.

## Quick Reference (On-Demand Workflows)

| Workflow | Command / Rule |
| --- | --- |
| **Sanitized handoff (`--sanitized`)** | Agent-safe redacted index (no `force_ask`, works in subagents, allows workspace `--out`): `agy-context transcript export [--id <u1,u2> \| --parent <id>] --sanitized [--full \| --out <path>] [--json]` |
| **Readable archive (`--user-export`)** | User-requested only (top-level `force_ask`, `~/.gemini/transcripts` `0700`, `<id>[-N].md`, denied for children): `agy-context transcript export [<id> \| --parent <id>] --user-export [dir] [--level 1\|2\|3] [--include-thinking] [--redact] [--redact-paths]` |
| **Transcript `access`** | `agy-context transcript access [status\|off\|on\|reset\|self-only] [--mode open\|allowlist\|self-only\|deny] [--allow <id,@roster*>] [--deny <...>] [--ttl <sec>]`; or first-line launch directive `[agy-transcript-access: deny\|self-only\|allow]` |
| **Opt-in watchdogs & remote CI** | Default local tasks use Pure Yield (no `schedule`). For unattended `/goal` or hang-prone jobs, bind `TimerCondition="<convId>/task-X"` (`45-60s` quick/hang-risk, `120-180s` test suites/builds, `300-600s` E2E/Docker; hard floor `30s -> 75s -> 188s -> 469s -> 600s`). Direct subagents: `TimerCondition="<subagentConvId>"` (`180s -> 450s -> 600s`). Remote CI (`gh pr checks`/`gh run list`): `schedule >= 30s` (no `--watch`). |
| **RTK & config flags** | `AGY_RTK_MODE=pregate\|off` (default `pregate`; explicit `rtk <cmd>` always works; precision tools & `--json`/`--porcelain` pass through). `AGY_DISABLE_BENCHMARK_GUARD=1` opts top-level sessions out of `benchmarks/`/`evaluation/` `force_ask`. |
| **Setup / status / lifecycle** | `agy-context status [--json]`, `agy-context setup [--check] [--allow-degraded]`, `agy-context uninstall [--restore-backups]`, `agy-context restore-backups` (only run `uninstall`/`restore-backups` when explicitly asked) |

## Choosing a `--user-export` Detail Level

Pick `--level` from what the user asks for (combine `--include-thinking` independently when the user asks for reasoning):

| User request | Flag | Contents |
| --- | --- | --- |
| "Export just our conversation" | `--level 1` | Dialogue only (`USER_INPUT` with XML boilerplate stripped, assistant prose, subagent responses); no tool calls or tool results |
| "Export this session" / handoff | `--level 2` *(default)* | Dialogue plus cleaned system messages, checkpoints, error steps, and compact tool activity (`name` plus summary or safe metadata hint) |
| "Export everything, including tool results" | `--level 3` | Full raw transcript with structured JSON tool blocks, fenced tool outputs, and intact `USER_INPUT` XML wrappers |

Pass `--redact` and `--redact-paths` when the user asks to share an export externally (best-effort redaction; review before sharing). Note: Level 1 omits `SYSTEM_MESSAGE`, so subagent transcripts drop their initial task brief at Level 1. Use the default Level 2 to keep subagent task briefs.

## Detailed References (Read Only If Needed)

- **Hook limits, read and edit examples, watchdogs, RTK, and config protection:** Read [guardrails.md](references/guardrails.md)
- **Full `agy-context` CLI Flag Reference & 5-Tier Access Precedence:** Read [cli.md](references/cli.md)
