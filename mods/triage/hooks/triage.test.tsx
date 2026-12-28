import { expect, mock, test } from 'claude-code/testing'
import type { McpToolResult, On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

const PERIOD_MS = 5 * 60_000
const ALERT_PERIOD_MS = 60 * 60_000

const BAND = {
  plugin: 'triage',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 9 },
    view: {},
  },
} as const

// Linear also returns its UUID as `id`; the mod must use `identifier`.
const linear = (...identifiers: string[]): McpToolResult => ({
  content: [
    {
      type: 'text',
      text: JSON.stringify({
        page: { offset: 0, count: identifiers.length, hasMore: false },
        issues: identifiers.map(identifier => ({ id: `uuid-${identifier}`, identifier })),
      }),
    },
  ],
  isError: false,
})

// Each hook here stands for the engine, beneath the mod.
const world = (on: On, seenFile = '') => {
  const seen = { text: seenFile, writes: 0 }
  const alertsSeen = { text: '' }
  const gh = { stdout: '', calls: 0 }
  const answer = { now: linear() }
  const asked: unknown[] = []
  const processes: string[] = []
  const commands: string[] = []
  const clock = mock.clock(on, { now: Date.UTC(2026, 10, 18, 14, 0) })

  mock.env(on, { HOME: '/home/me' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', () => ({ value: { tool: 'mcp__triage__loop' } }))
  on('fs.read', (_, e) => {
    if (e.path === '/home/me/.claude/triage/alerts-seen.txt') {
      return { value: alertsSeen.text }
    }
    if (e.path !== '/home/me/.claude/triage/seen.txt') throw new Error(e.path)

    return { value: seen.text }
  })
  on('fs.write', (_, e) => {
    if (e.path === '/home/me/.claude/triage/alerts-seen.txt') {
      alertsSeen.text = e.text
      return { value: undefined }
    }
    seen.text = e.text
    seen.writes += 1

    return { value: undefined }
  })
  on('mcp.call', (_, e) => {
    asked.push({ server: e.server, tool: e.tool, view: e.args.view, filter: e.args.filter })

    return { value: answer.now }
  })
  on('process.run', (_, e) => {
    const isGh = e.argv[0] === 'gh'
    if (isGh) gh.calls += 1
    else processes.push(e.argv.join(' '))

    return {
      value: {
        exitCode: 0,
        stdout: isGh ? gh.stdout : '',
        stderr: '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }
  })
  on('command.run', (_, e) => {
    commands.push(`/${e.command} ${e.args}`)

    return {}
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>no row</Text>
  })

  return { seen, alertsSeen, gh, answer, asked, processes, commands, clock }
}

const triage = async ($: Engine, args: string) => {
  const { text } = await $.command.run({
    command: 'triage',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 120 },
  })

  return text
}

const row = async (
  $: Engine,
  surface: 'terminal' | 'desktop' = 'terminal',
  bodyColumns = 100,
) => {
  const ui = await $.ui.mount({
    ...BAND,
    surface,
    props: { ...BAND.props, bodyColumns },
  })
  const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  await ui.unmount()

  return texts.join(' | ')
}

test('a check with nothing new adds a check mark and starts nothing', async ($, on) => {
  const { seen, asked, processes, commands, clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  expect(await triage($, 'on')).toMatch(/^Triage loop is on\./)
  await clock.advance(1)

  expect(asked).toEqual([
    {
      server: 'claude.ai Linear',
      tool: 'ListIssues',
      view: {
        type: 'Team',
        teamId: '3f0bf603-5995-46f9-bc09-6b66bd11fcbb',
        facet: 'triage',
        includeSubTeams: false,
      },
      filter: { slaStatus: { $not: 'missing' } },
    },
  ])
  for (const surface of ['terminal', 'desktop'] as const) {
    expect(await row($, surface)).toMatch(/triage.*✓.*\d\d:\d\d.*next \d\d:\d\d/)
  }
  expect(processes).toEqual([])
  expect(commands).toEqual([])
  expect(seen.writes).toBe(0)
})

test('a new issue with an SLA is saved as seen, plays the alert and goes to the model', async ($, on) => {
  const { seen, answer, processes, commands, clock } = world(on, 'JS-1\n')
  answer.now = linear('JS-7', 'JS-1')
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await triage($, 'on')
  await clock.advance(1)

  expect(seen.text).toBe('JS-1\nJS-7\n')
  expect(processes).toHaveLength(1)
  expect(processes[0]).toMatch(/^bash -c .*skills\/triage\/alert\.sh/)
  expect(commands).toEqual(['/triage new JS-7'])
  expect(await row($)).toMatch(/● \d\d:\d\d JS-7/)

  // The next check finds the same issues: no second alert.
  await clock.advance(PERIOD_MS)
  expect(processes).toHaveLength(1)
  expect(commands).toHaveLength(1)
})

test('a failed check shows the reason, and the loop goes on', async ($, on) => {
  const { answer, processes, commands, clock } = world(on)
  answer.now = { content: [{ type: 'text', text: 'Not signed in' }], isError: true }
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await triage($, 'on')
  await clock.advance(1)
  expect(await row($)).toMatch(/✗ \d\d:\d\d Not signed in/)
  // In a narrow row the newest check still shows, cut to fit.
  expect(await row($, 'terminal', 40)).toMatch(/✗ \d\d:\d\d Not signed …/)

  answer.now = linear()
  await clock.advance(PERIOD_MS)
  expect(await row($)).toMatch(/✗ \d\d:\d\d .*✓/)
  expect(processes).toEqual([])
  expect(commands).toEqual([])
})

test('off stops the checks and removes the row', async ($, on) => {
  const { asked, clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await triage($, 'on')
  await clock.advance(1)
  await clock.advance(PERIOD_MS)
  expect(asked).toHaveLength(2)

  expect(await triage($, 'off')).toBe('Triage loop is off.')
  await clock.advance(2 * PERIOD_MS)
  expect(asked).toHaveLength(2)
  expect(await row($)).toBe('no row')
})

test('one check by hand answers with the result while the loop is off', async ($, on) => {
  const { answer, commands, clock } = world(on)
  answer.now = linear('JS-7')
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  expect(await triage($, 'check')).toBe('New triage issues with an SLA: JS-7.')
  await clock.advance(1)
  expect(commands).toEqual(['/triage new JS-7'])
  expect(await row($)).toBe('no row')
})

test('other arguments go on to the skill', async ($, on) => {
  const { asked, commands } = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await triage($, 'new JS-7')

  expect(commands).toEqual(['/triage new JS-7'])
  expect(asked).toEqual([])
})

test('new open Dependabot alerts go to the model once, then each hour only the new ones', async ($, on) => {
  const { alertsSeen, gh, commands, clock } = world(on)
  gh.stdout = '1046\n1047\n'
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await triage($, 'on')
  await clock.advance(1)
  expect(commands).toEqual(['/triage security 1046 1047'])
  expect(alertsSeen.text).toBe('1046\n1047\n')

  gh.stdout = '1046\n1047\n1050\n'
  await clock.advance(ALERT_PERIOD_MS)
  expect(commands).toEqual(['/triage security 1046 1047', '/triage security 1050'])

  await triage($, 'off')
  await clock.advance(ALERT_PERIOD_MS)
  expect(gh.calls).toBe(2)
})
