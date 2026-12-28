# Claude Code triage loop

A Claude Code skill and mod for triage duty on the JavaScript SDKs team.

- The skill (`skills/triage`) checks the Linear triage queue (team `JS`, state `triage`) for new issues with an SLA. For each new issue, it opens the GitHub issue in Chrome and writes a 1 to 2 sentence next action. It can also fix new Dependabot alerts in a background subagent.
- The mod (`mods/triage`) runs the loop on a timer, so a check with no new issue starts no model turn. A row above the prompt shows each check: `✓` for nothing new, `●` with the issue IDs for new issues, `✗` with the reason for a failed check.

![The triage row above the prompt, and the summary for three new issues](docs/screenshot.png)

The issues in this screenshot are examples.

## Requirements

- Claude Code with the claude.ai Linear connector signed in.
- The Claude in Chrome extension (to open the issues).
- `gh`, signed in, with access to the Dependabot alerts of `getsentry/sentry-javascript` (for `/triage security`).
- macOS for the alert sound (`afplay`).

## Install

Install both parts. The mod finds new issues, and the skill handles them.

### The skill

With [dotagents](https://github.com/getsentry/dotagents):

```bash
npx @sentry/dotagents add andreiborza/claude-triage-loop triage
```

This installs the skill for your user (in `~/.agents/skills`). Add `--project` to install it into the current repo.

Without dotagents, copy the folder:

```bash
git clone https://github.com/andreiborza/claude-triage-loop.git
cp -R claude-triage-loop/skills/triage ~/.claude/skills/triage
```

### The mod

dotagents cannot install the mod. This repo is a Claude Code plugin marketplace, so install the mod from the prompt of a Claude Code session in a terminal:

```
/plugin install triage --marketplace andreiborza/claude-triage-loop
```

Type `y` to add the marketplace, then select a scope. From a shell:

```bash
claude plugin install triage --marketplace andreiborza/claude-triage-loop
```

You need Claude Code 2.1.275 or later. The skill works without the mod too: it then uses a cron job and a model turn for each check, and shows no row above the prompt.

## Use

| Command | What it does |
| --- | --- |
| `/triage on` | Starts the loop. It checks every 5 minutes and checks Dependabot alerts each hour. |
| `/triage off` | Stops the loop. |
| `/triage status` | Shows if the loop is on, and the last and next check. |
| `/triage check` | Runs one check now. |
| `/triage security` | Fixes all open Dependabot alerts in a draft PR. |

The loop keeps the IDs it has seen in `~/.claude/triage/seen.txt` and `~/.claude/triage/alerts-seen.txt`.

The mod and the skill find `alert.sh` in `.agents/skills/triage` or `.claude/skills/triage`, in the project or in your home folder. For your own alert sound, save a clip as `~/.claude/triage/alert.mp3` (or `.m4a`, `.wav`, `.aiff`).

## Change it for your team

- `SKILL.md` and `hooks/register.tsx`: the Linear team ID (the ID of `JS`) and the GitHub repo.
- `SKILL.md`, the `security` prompt: the branch name prefix (`ab/`) and the commit rules.

## Tests

```bash
claude plugin validate mods/triage
claude plugin test mods/triage
```

Claude Code generates the types in `mods/triage/.claude-plugin/types/` when it loads the mod.
