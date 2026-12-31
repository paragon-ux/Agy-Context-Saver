---
name: context-governance
description: >-
  Use ONLY when explicitly configuring or troubleshooting Agy-Context-Saver features
  outside rules/AGENTS.md: visual pack, sanitized/user-only transcript export, transcript
  access policies, opt-in stall watchdogs or remote CI timers, RTK pre-gate/config, or
  agy-context setup/status/uninstall. Do NOT load for routine quick builds, tests, file
  reads, or standard transcript queries already covered by rules/AGENTS.md (load for
  hang-prone/unattended stall watchdogs or remote CI timers).
---

# Context Governance (`Agy-Context-Saver` + `RTK`)

Follow `rules/AGENTS.md` for routine reads, edits, Pure Yield, and standard transcript queries. Open `references/*.md` pages directly via `read_file` (relative to this `SKILL.md` dir; each `<= 5 KiB`).

## Quick Dispatch & Reference Wiki

| Workflow | Primary Command / Rule | Wiki Page |
| --- | --- | --- |
| **CLI rules & caps** | Unchained `agy-context transcript`; `9.2 KB` inline / `512 KB` piped `--full` or `--out`; read-only filters | [transcript-cli-rules.md](references/transcript-cli-rules.md) |
| **Discover & health** | `transcript list [<pat>] [--top-level]` and `health [<id> \| --parent <uuid\|current>] [--json]` | [transcript-discover.md](references/transcript-discover.md) |
| **Search & outlines** | `transcript query [<pat>] [--roles error] [--summary] [--last-turns 1]` (`tools`/`outline`/`summary`) | [transcript-query.md](references/transcript-query.md) |
| **Read & extract** | `transcript read [--last-turns N]` and `step <N\|N#C> --field content\|tool_calls\|tool_args:<Key>` | [transcript-read-step.md](references/transcript-read-step.md) |
| **`jq` & DB fallback** | `transcript analyze <id> --jq '<expr>'` (`--jq64`); read-only SQLite URI (`mode=ro`, `<= 4 KB`) | [transcript-analyze-db.md](references/transcript-analyze-db.md) |
| **Sanitized & user export** | `transcript export <id> --sanitized` or `--user-export [dir] [--level 1\|2\|3] [--redact] [--redact-paths]` | [transcript-export.md](references/transcript-export.md) |
| **Access policies** | `transcript access [status\|off\|on\|reset\|self-only]`; line-1 `[agy-transcript-access: deny\|self-only\|allow]` | [access-policy.md](references/access-policy.md) |
| **Tasks & timers** | Pure Yield default; `schedule` (`TimerCondition="<convId>/task-X"` or strict subagent UUID); remote CI `>= 30s` | [tasks-and-timers.md](references/tasks-and-timers.md) |
| **RTK & lifecycle CLI** | `AGY_RTK_MODE=pregate\|off`; `10s` sync window (`AGY_MAX_WAIT_MS`); `agy-context status\|setup\|uninstall` | [rtk-and-lifecycle.md](references/rtk-and-lifecycle.md) |
| **File & config guards** | `read_file` `<= 800L / 45 KiB`; spillovers/`COMPLETED` logs; brain subdirs; `config.json` & benchmark guard | [file-and-config-guards.md](references/file-and-config-guards.md) |
| **Visual bulk pack** | `agy-context pack <paths>` (`>= 64 KiB` auto / `>= 24 KiB` CLI) & `transcript export --visual` -> PNGs (`high`) | [visual-pack.md](references/visual-pack.md) |
