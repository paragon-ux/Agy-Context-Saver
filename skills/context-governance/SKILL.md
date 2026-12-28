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

Follow always-loaded `rules/AGENTS.md` for routine reads, batched edits, Pure Yield, and standard transcript queries. Open any `references/*.md` wiki page directly with `read_file` (resolve paths relative to this `SKILL.md` directory; every page is `<= 5 KiB`).

## Quick Dispatch & Reference Wiki

| Workflow | Primary Command / Rule | Wiki Page |
| --- | --- | --- |
| **CLI rules & anti-truncation** | Unchained `agy-context transcript`; `9,200 B` inline / `512 KB` piped `--full` or `--out`; read-only stdin filters | [transcript-cli-rules.md](references/transcript-cli-rules.md) |
| **Discover & health telemetry** | `agy-context transcript list [<pat>] [--top-level]` and `health [<id> \| --parent <uuid\|current>] [--json]` | [transcript-discover.md](references/transcript-discover.md) |
| **Search, errors & outlines** | `agy-context transcript query [<pat>] [--roles error] [--summary] [--last-turns 1]` (`tools`/`outline`/`summary`) | [transcript-query.md](references/transcript-query.md) |
| **Read turns & extract steps** | `agy-context transcript read [--last-turns N]` and `step <N\|N#C> --field content\|tool_calls\|tool_args:<Key>` | [transcript-read-step.md](references/transcript-read-step.md) |
| **Structured `jq` & DB fallback** | `agy-context transcript analyze <id> --jq '<expr>'` (or `--jq64`); read-only SQLite URI (`mode=ro`, `<= 4 KB`) | [transcript-analyze-db.md](references/transcript-analyze-db.md) |
| **Sanitized & user export** | `agy-context transcript export <id> --sanitized` or `--user-export [dir] [--level 1\|2\|3] [--redact] [--redact-paths]` | [transcript-export.md](references/transcript-export.md) |
| **Transcript access policies** | `agy-context transcript access [status\|off\|on\|reset\|self-only]`; line-1 `[agy-transcript-access: deny\|self-only\|allow]` | [access-policy.md](references/access-policy.md) |
| **Tasks, watchdogs & timers** | Pure Yield default; `schedule` with `TimerCondition="<convId>/task-X"` or strict subagent UUID; remote CI `>= 30s` | [tasks-and-timers.md](references/tasks-and-timers.md) |
| **RTK, tests & lifecycle CLI** | `AGY_RTK_MODE=pregate\|off`; `10s` sync window (`AGY_MAX_WAIT_MS`); `agy-context status\|setup\|uninstall\|restore-backups` | [rtk-and-lifecycle.md](references/rtk-and-lifecycle.md) |
| **File, spillover & config guards** | `read_file` `<= 800L / 45 KiB`; spillovers/`COMPLETED` logs; brain subdirs; `config.json` & `AGY_DISABLE_BENCHMARK_GUARD=1` | [file-and-config-guards.md](references/file-and-config-guards.md) |
