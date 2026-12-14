# Claude Code triage loop

A Claude Code skill and mod for triage duty on the JavaScript SDKs team.

- The skill (`skills/triage`) checks the Linear triage queue (team `JS`, state `triage`) for new issues with an SLA. For each new issue, it opens the GitHub issue in Chrome and writes a 1 to 2 sentence next action. It can also fix new Dependabot alerts in a background subagent.
- The mod (`mods/triage`) runs the loop on a timer, so a check with no new issue starts no model turn. A row above the prompt shows each check: `✓` for nothing new, `●` with the issue IDs for new issues, `✗` with the reason for a failed check.

## Requirements

- Claude Code with the claude.ai Linear connector signed in.
- The Claude in Chrome extension (to open the issues).
- `gh`, signed in, with access to the Dependabot alerts of `getsentry/sentry-javascript` (for `/triage security`).
- macOS for the alert sound (`afplay`).

## Install

```bash
git clone https://github.com/andreiborza/claude-triage-loop.git
cp -R claude-triage-loop/skills/triage ~/.claude/skills/triage
cp -R claude-triage-loop/mods/triage ~/.claude/mods/triage
```

Load the mod: add its folder to `CLAUDE_CODE_PLUGIN_DIRS` in the `env` of `~/.claude/settings.json`. Separate more folders with `:`.

```json
{
  "env": {
    "CLAUDE_CODE_PLUGIN_DIRS": "/Users/<you>/.claude/mods/triage"
  }
}
```

Restart Claude Code. The skill works without the mod too: it then uses a cron job and a model turn for each check.

## Use

| Command | What it does |
| --- | --- |
| `/triage on` | Starts the loop. It checks every 5 minutes and checks Dependabot alerts each hour. |
| `/triage off` | Stops the loop. |
| `/triage status` | Shows if the loop is on, and the last and next check. |
| `/triage check` | Runs one check now. |
| `/triage security` | Fixes all open Dependabot alerts in a draft PR. |

The loop keeps the IDs it has seen in `~/.claude/triage/seen.txt` and `~/.claude/triage/alerts-seen.txt`.

For your own alert sound, save a clip as `~/.claude/triage/alert.mp3` (or `.m4a`, `.wav`, `.aiff`).

## Change it for your team

- `SKILL.md` and `hooks/register.tsx`: the Linear team (`JS`) and the GitHub repo.
- `SKILL.md`, the `security` prompt: the branch name prefix (`ab/`) and the commit rules.

## Tests

The mod tests are in `mods/triage/hooks/triage.test.tsx`. Claude Code generates the types in `.claude-plugin/types/` when it loads the mod.
