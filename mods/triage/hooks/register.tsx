import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Check } from '../types'

// The loop of the triage skill (~/.claude/skills/triage/SKILL.md). A timer asks Linear for
// the triage issues, so a check with nothing new starts no model turn and adds no row to
// the transcript. A new issue with an SLA plays the alert and goes to the model as
// `/triage new <ids>`. The row above the prompt shows the checks. Each hour a second timer
// asks GitHub for the open Dependabot alerts, and new ones go to the model as
// `/triage security <numbers>`.

const PERIOD_MS = 5 * 60_000
const ALERT_PERIOD_MS = 60 * 60_000
const ALERTS =
  'repos/getsentry/sentry-javascript/dependabot/alerts?state=open&per_page=100'
const TOOL = 'mcp__triage__loop'
// The Linear team `JS` (sentry-javascript).
const TEAM_ID = '3f0bf603-5995-46f9-bc09-6b66bd11fcbb'
// The skill can be in the project or in the home folder, and in `.agents` (dotagents) or
// `.claude`. Relative paths are from the session's folder.
const ALERT = [
  'for f in .agents/skills/triage/alert.sh .claude/skills/triage/alert.sh',
  '"$HOME"/.agents/skills/triage/alert.sh "$HOME"/.claude/skills/triage/alert.sh;',
  'do [ -f "$f" ] && exec bash "$f"; done;',
  'exec afplay /System/Library/Sounds/Sosumi.aiff',
].join(' ')

const isOn = atom({ plugin: 'triage', key: 'isOn' } as const, false)
const checks = atom({ plugin: 'triage', key: 'checks' } as const, [], {
  shape: 'checks-1',
})
const nextAt = atom({ plugin: 'triage', key: 'nextAt' } as const, 0)

type Page = { issues: { identifier: string }[] }

// A reload of the module stops the timer; `session.start` starts it again.
let timer: Timer | undefined
let alertTimer: Timer | undefined

const clock = (ms: number): string => {
  const date = new Date(ms)
  const two = (n: number): string => String(n).padStart(2, '0')

  return `${two(date.getHours())}:${two(date.getMinutes())}`
}

const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, Math.max(most - 1, 0))}…` : text

const sentence = (check: Check): string => {
  if (check.error !== '') return `Triage check failed: ${check.error}`
  if (check.fresh.length > 0) {
    return `New triage issues with an SLA: ${check.fresh.join(' ')}.`
  }

  return 'No new triage issue has an SLA.'
}

/** Asks Linear, and adds the new issues with an SLA to the seen file. */
const look = async ($: EngineInterface): Promise<Check> => {
  let fresh: string[] = []
  let error = ''

  try {
    const seenPath = `${await $.env.get('HOME')}/.claude/triage/seen.txt`
    const seen = (await $.fs.read(seenPath).catch(() => ''))
      .split('\n')
      .filter(Boolean)
    const { content, isError } = await $.mcp.call(
      'claude.ai Linear',
      'ListIssues',
      {
        view: {
          type: 'Team',
          teamId: TEAM_ID,
          facet: 'triage',
          includeSubTeams: false,
        },
        filter: { slaStatus: { $not: 'missing' } },
        select: { identifier: true },
        orderBy: 'createdAt',
        limit: 50,
      },
    )
    const text = content.find(block => block.type === 'text')?.text ?? ''
    if (isError) throw new Error(text)

    const { issues } = JSON.parse(text) as Page
    fresh = issues
      .map(issue => issue.identifier)
      .filter(identifier => !seen.includes(identifier))
    if (fresh.length > 0) {
      await $.fs.write(seenPath, `${[...seen, ...fresh].join('\n')}\n`)
    }
  } catch (thrown) {
    error = thrown instanceof Error ? thrown.message : String(thrown)
  }

  return { at: await $.clock.now(), fresh, error }
}

/** Shows the check in the row. New issues: plays the alert and starts the model. */
const report = async ($: EngineInterface, check: Check): Promise<void> => {
  await update($, checks, list => [...list, check].slice(-30))
  if (check.fresh.length === 0) return

  void $.process.run(['bash', '-c', ALERT])
  void $.command.run({
    command: 'triage',
    args: `new ${check.fresh.join(' ')}`,
  })
}

const run = async ($: EngineInterface): Promise<void> => report($, await look($))

/** Adds the new open Dependabot alerts to their seen file and starts the model. */
const lookAlerts = async ($: EngineInterface): Promise<void> => {
  const seenPath = `${await $.env.get('HOME')}/.claude/triage/alerts-seen.txt`
  const seen = (await $.fs.read(seenPath).catch(() => ''))
    .split('\n')
    .filter(Boolean)
  const { exitCode, stdout, stderr } = await $.process.run([
    'gh',
    'api',
    '--paginate',
    ALERTS,
    '--jq',
    '.[].number',
  ])
  if (exitCode !== 0) {
    await $.ui.toast(`Dependabot check failed: ${cut(stderr.trim(), 80)}`)
    return
  }

  const fresh = stdout
    .split('\n')
    .filter(Boolean)
    .filter(number => !seen.includes(number))
  if (fresh.length === 0) return

  await $.fs.write(seenPath, `${[...seen, ...fresh].join('\n')}\n`)
  void $.command.run({ command: 'triage', args: `security ${fresh.join(' ')}` })
}

const schedule = async ($: EngineInterface): Promise<void> => {
  const now = await $.clock.now()
  await update($, nextAt, () => now + PERIOD_MS)
}

const start = async ($: EngineInterface): Promise<void> => {
  timer?.cancel()
  timer = $.clock.every(PERIOD_MS, () => void schedule($).then(() => run($)))
  alertTimer?.cancel()
  alertTimer = $.clock.every(ALERT_PERIOD_MS, () => void lookAlerts($))
  await schedule($)
}

/** Answers `/triage <action>` and the tool; undefined for any other action. */
const act = async (
  $: EngineInterface,
  action: string,
): Promise<string | undefined> => {
  switch (action) {
    case 'on':
      if (await read($, isOn)) return 'Triage loop is already on.'
      await update($, isOn, () => true)
      await update($, checks, () => [])
      await start($)
      // From a timer, because a hook that a turn waits on cannot start `/triage new`.
      $.clock.after(1, () => void run($).then(() => lookAlerts($)))

      return 'Triage loop is on. It checks every 5 minutes; the row above the prompt shows each check.'
    case 'off': {
      const wasOn = await read($, isOn)
      timer?.cancel()
      alertTimer?.cancel()
      await update($, isOn, () => false)

      return wasOn ? 'Triage loop is off.' : 'Triage loop was not on.'
    }
    case 'status': {
      if (!(await read($, isOn))) return 'Triage loop is off.'
      const last = (await read($, checks)).at(-1)
      const then = last === undefined ? '' : ` Last check ${clock(last.at)}.`

      return `Triage loop is on.${then} Next check ${clock(await read($, nextAt))}.`
    }
    case 'check': {
      const check = await look($)
      $.clock.after(1, () => void report($, check))

      return sentence(check)
    }
    default:
      return undefined
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'loop',
      description:
        'Controls the triage loop of this session. The loop checks the JavaScript SDKs triage view in Linear every 5 minutes without a model turn, and starts `/triage new <ids>` when a new issue has an SLA. Each hour it also starts `/triage security <numbers>` for new open Dependabot alerts. Actions: `on`, `off`, `status`, `check` (one check now). Returns one line for the user.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['on', 'off', 'status', 'check'] },
        },
        required: ['action'],
      },
    })
    if (await read($, isOn)) await start($)

    return next(e)
  })

  on('command.run', { command: 'triage' }, async ($, e, next) => {
    const text = await act($, e.args.trim())

    return text === undefined ? next(e) : { text, isTextDisplayOnly: true }
  })

  on('tool.run', { tool: TOOL }, async ($, e) => {
    const text = await act($, String(e.action))

    return { result: text ?? 'Unknown action. Use on, off, status, or check.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, isOn))) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const list = await read($, checks)
    const upcoming = `next ${clock(await read($, nextAt))}`
    const latest = list.at(-1)

    // The newest checks that fit in one row, drawn oldest first. The newest one always
    // shows: it is cut to the room there is.
    let room = e.props.bodyColumns - 'triage  '.length - upcoming.length
    const shown: { check: Check; label: string }[] = []
    for (const check of list.toReversed()) {
      let label = `✓ ${clock(check.at)}`
      if (check.fresh.length > 0) {
        label = `● ${clock(check.at)} ${check.fresh.join(' ')}`
      } else if (check.error !== '') {
        label = `✗ ${clock(check.at)}`
      }
      if (check === latest) {
        if (check.error !== '') label = cut(`${label} ${check.error}`, 48)
        label = cut(label, room - 2)
      }
      if (label.length + 2 > room) break
      room -= label.length + 2
      shown.unshift({ check, label })
    }

    return (
      <Box>
        <Text dimColor>triage{'  '}</Text>
        {shown.map(({ check, label }) =>
          check.fresh.length > 0 ? (
            <Text color="warning">{label}{'  '}</Text>
          ) : check.error !== '' ? (
            <Text color="error">{label}{'  '}</Text>
          ) : (
            <Text dimColor>
              <Text color="success">✓</Text>
              {label.slice(1)}{'  '}
            </Text>
          ),
        )}
        <Text dimColor>{upcoming}</Text>
      </Box>
    )
  })
}
