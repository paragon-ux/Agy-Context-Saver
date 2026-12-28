# Transcript Access Policies (`access`)

Use this page to control whether child subagents and `/swarm` workers can read transcripts via parent CLI policies or immutable first-line launch directives.

## Command (Alias: `policy`)

```bash
agy-context transcript access [status|off|on|reset|self-only] [--status | --off (--deny-children) | --on (--reset) | --self-only | --mode <open|allowlist|self-only|deny> | --allow <id,@roster*...> | --deny <id,@roster*...> | --ttl <sec>] [--json]
```

| Subcommand / Flag | Behavior |
| --- | --- |
| `status` / `--status` | Show current parent CLI policy (`OPEN`, `DENY`, `SELF-ONLY`, `ALLOWLIST`) plus active `launchRestrictions`. |
| `off` / `--off` / `--deny-children` | Deny child subagents and `/swarm` workers from reading transcripts (`--mode deny`). |
| `self-only` / `--self-only` | Restrict children to inspecting only their own conversation transcript (`--mode self-only`). |
| `--mode allowlist --allow <id,@roster*>` | Allow specific child UUIDs or `@roster*` prefix globs (such as `@reviewer-*`); `--deny` overrides `--allow`. |
| `on` / `reset` / `--on` / `--reset` | Clear the parent CLI policy override (does NOT clear immutable Tier 4 launch directives). |
| `--ttl <sec>` | Override the default 1-hour (`3600 s`) parent policy TTL (stale-lock protection). |

## First-Line Launch Directives (Immutable Tier 4)

Place `[agy-transcript-access: deny]`, `[agy-transcript-access: self-only]`, or `[agy-transcript-access: allow]` on the **first non-empty line** of a `define_subagent` `SystemPrompt`, `invoke_subagent` `Prompt`, or `/swarm` worker `brief`. Later lines and code blocks are ignored.

## 5-Tier Access Precedence

| Tier | Rule | Scope |
| :---: | --- | --- |
| 1 | Policy Owner | Parent session that owns the policy always has access. |
| 2 | Explicit CLI `--deny` | Explicitly denied child UUID or `@roster*` pattern. |
| 3 | Explicit CLI `--allow` | Explicitly allowed child UUID or `@roster*` pattern (outranks Tier 4). |
| 4 | First-Line Launch Directive | Immutable child-level `deny`, `self-only`, or `allow` directive on line 1. |
| 5 | Cohort Default Mode | Parent CLI mode (`open`, `allowlist`, `self-only`, or `deny`). |

## Limits and Gotchas

* **Immutable Tier 4 disclosure:** Parent CLI policies expire after 1 hour (`--on`/`--reset` clears only parent overrides), while Tier 4 `deny` and `self-only` launch directives remain enforced. Both `agy-context transcript access --status` and `agy-context status` disclose active `launchRestrictions`.
* **Top-level bypass:** Step 0 `USER_INPUT` top-level user sessions bypass child locks automatically.
* **Corrupt policy fail-closed:** If `transcript-access.json` is corrupt, restricted reads fail closed until the user repairs or removes the policy file manually outside agent hooks.
* **Do not retry denials:** Restricted children must stop immediately on isolation denials (`5` cumulative denials trip `force_ask`).

## See Also

* [Transcript Export (`export`)](transcript-export.md)
* [Structured Analysis & DB Fallback (`analyze`, SQLite)](transcript-analyze-db.md)
* [Discovery & Health (`list`, `health`)](transcript-discover.md)
* [Wiki Home](../SKILL.md)
