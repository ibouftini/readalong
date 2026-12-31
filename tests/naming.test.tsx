import { expect, mock, test } from 'claude-code/testing'
import type { MockClock, TestBody } from 'claude-code/testing'

import { sayable } from '../hooks/naming'

const SLOW = { timeoutMs: 30_000 }
const AUTO = { ...SLOW, options: { autoRead: true, chimeSound: 'off' } }
const ALERT = { ...SLOW, options: { alert: true } }
const ROOT = '/home/u/code/shop-steady'
const TRANSCRIPT = '/home/u/.claude/projects/shop/1.jsonl'

type On = Parameters<typeof mock.clock>[0]
type Engine = Parameters<TestBody>[0]

/**
 * Stands for the voice, as serve.py answers about the sessions open: `others` are the names the
 * others go by. `isOld` is one from before the names, which only counts the sessions. Each sound
 * lasts a second, and takes `makeMs` to make, one at a time; `heard` is what was said, in order.
 */
function voice(on: On, clock: MockClock, given: { others?: string[]; root?: string; titles?: string[]; isOld?: boolean; isNameLost?: boolean; makeMs?: number } = {}) {
  const v = {
    others: given.others ?? [],
    root: given.root ?? ROOT,
    titles: given.titles,
    /** The session heard last. */
    last: '',
    heard: [] as string[],
    /** What it was asked to make, in order. */
    made: [] as string[],
    /** Every other thing that leaves the plugin: what it runs, shows, keeps, and asks of any other route. */
    told: [] as string[],
  }
  let making = Promise.resolve()
  const answer = (data: unknown, status = 200) => ({ value: { status, ok: status < 300, headers: {}, text: JSON.stringify(data) } })
  mock.store(on)
  mock.env(on, { HOME: '/home/u' })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('classic.PermissionRequest', () => ({}))
  on('classic.UserPromptSubmit', () => ({}))
  on('classic.SessionStart', () => ({}))
  on('session.surfaces', () => ({ value: ['terminal' as const] }))
  on('session.root', () => ({ value: v.root }))
  on('session.info', () => (v.titles === undefined ? { deny: 'no transcript' } : { value: { transcriptPath: TRANSCRIPT } as never }))
  on('fs.exists', () => ({ value: true }))
  on('fs.stat', () => ({ value: { size: 1000 } as never }))
  on('fs.read', (_, e) => ({ value: e.path === TRANSCRIPT ? (v.titles ?? []).join('\n') : 'the-token' }))
  on('ui.toast', (_, e) => {
    v.told.push(e.text)
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    v.told.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('http.fetch', async (_, e) => {
    const route = e.url.replace(/^https?:\/\/[^/]+/, '')
    const sent = String(e.init?.body ?? '{}')
    const body = JSON.parse(sent) as Record<string, unknown>
    if (route !== '/v1/session' && route !== '/v1/clips') v.told.push(`${route} ${sent.replace(/"clip":"[^"]*"/, '')}`)
    if (route === '/health') return answer({ service: 'readalong', protocol: 6, model: true, sessions: 1 + v.others.length })
    if (route === '/v1/session') {
      const sessions = 1 + v.others.length
      return answer(given.isOld ? { sessions } : { sessions, shared: v.others.includes(String(body.name)), last: v.last === body.session })
    }
    if (route === '/v1/clips') {
      v.made.push(String(body.input))
      if (given.makeMs !== undefined) await (making = making.then(() => clock.sleep(given.makeMs ?? 0)))
      const isName = !String(body.input).includes(' is ')
      return given.isNameLost && isName ? answer({ error: 'synthesis failed' }, 500) : answer({ clip: body.input, words: [], ms: 1000 })
    }
    if (route === '/v1/claim') return answer({ granted: true })
    if (route === '/v1/play') {
      v.heard.push(String(body.clip))
      v.last = String(body.session)
      return answer({ play: String(clock.now() + 1000), state: 'playing' })
    }
    if (route === '/v1/wait') {
      await clock.sleep(Math.max(0, Number(body.play) - clock.now()))
      return answer({ state: 'done' })
    }
    return answer({})
  })
  return v
}

/** Claude answers, and all of it is heard. */
async function answers($: Engine, clock: MockClock, answer = 'All is done.') {
  await $.turn.complete({ answer, reason: 'answer', durationMs: 1000, isAborted: false, turnId: 'turn-1' })
  await clock.advance(5000)
}

/** A prompt opens, and the alert for it is heard. */
async function waits($: Engine, clock: MockClock) {
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'git status' } })
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  await clock.advance(5000)
}

const titled = (title: string) => JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId: '1' })

test('with one session open, no name is said, before an answer or in an alert', { ...SLOW, options: { ...AUTO.options, alert: true } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await answers($, clock)
  await waits($, clock)
  expect(v.heard).toEqual(['All is done.', 'Claude is waiting for your OK to run git.'])
})

test('with several, the folder is said when the voice passes to this session, and not again while it stays', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['notes'] })
  await answers($, clock)
  await answers($, clock, 'It is tested.')
  expect(v.heard).toEqual(['shop steady.', 'All is done.', 'It is tested.'])
  v.last = 'another session'
  await answers($, clock, 'It is over.')
  expect(v.heard.slice(3)).toEqual(['shop steady.', 'It is over.'])
})

test('an answer the person plays has no name: they are there', { ...SLOW, options: { chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['notes'] })
  const ui = await $.ui.mount({ plugin: 'readalong', component: 'AssistantMessage', requestId: 'msg-1', props: { text: 'All is done.', isFirstOfReply: true }, surface: 'terminal' })
  await ui.press({ key: 'read' })
  await clock.advance(3000)
  expect(v.heard).toEqual(['All is done.'])
  await ui.unmount()
})

test('two sessions in one project are told apart by the title on the tab, the last one written', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['shop steady'], titles: [titled('Old title'), '{"type":"user"}', titled('Login redirect loop'), '{"type":"assistant"}'] })
  await answers($, clock)
  expect(v.heard).toEqual(['Login redirect loop.', 'All is done.'])
})

for (const [what, titles] of [
  ['there is none yet', []],
  ['the transcript cannot be read', undefined],
  ['its row is not what it was', ['{"type":"ai-title","aiTitle":']],
  ['its row names it otherwise', ['{"type":"ai-title","name":"Login"}']],
] as const) {
  test(`where a title is needed and ${what}, the folder is said, and the answer read`, AUTO, async ($, on) => {
    const clock = mock.clock(on)
    const v = voice(on, clock, { others: ['shop steady'], titles: titles === undefined ? undefined : [...titles] })
    await answers($, clock)
    expect(v.heard).toEqual(['shop steady.', 'All is done.'])
  })
}

test('the name the person gave comes first, and a new one is said from the next message on', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['notes'] })
  await $.classic.SessionStart({ source: 'resume', session_title: 'Paris tour' })
  await answers($, clock)
  v.last = ''
  await $.classic.UserPromptSubmit({ prompt: 'go on', session_title: 'Rome-tour' })
  await answers($, clock)
  expect(v.heard).toEqual(['Paris tour.', 'All is done.', 'Rome tour.', 'All is done.'])
})

test('a voice from before the names only counts the sessions: the folder is said before each answer', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['shop steady'], isOld: true })
  await answers($, clock)
  await answers($, clock)
  expect(v.heard).toEqual(['shop steady.', 'All is done.', 'shop steady.', 'All is done.'])
})

test('a name that cannot be said is "another session" before an answer, as silence would say the last one goes on', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['notes'], root: '/home/u' })
  await answers($, clock)
  expect(v.heard).toEqual(['another session.', 'All is done.'])
})

test('a worktree Claude Code made is called by its project', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['notes'], root: '/home/u/code/shop/.claude/worktrees/bright-fox' })
  await answers($, clock)
  expect(v.heard).toEqual(['shop.', 'All is done.'])
})

test('the name is made while Claude works, and an answer that comes meanwhile waits for that one', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['notes'], makeMs: 1000 })
  await $.turn.start({ text: 'Go on.', turnId: 'turn-1' })
  await clock.advance(500)
  expect(v.made).toEqual(['shop steady.'])
  await answers($, clock)
  expect(v.made).toEqual(['shop steady.', 'All is done.'])
  expect(v.heard).toEqual(['shop steady.', 'All is done.'])
  // Made before, it is asked for again all the same: the voice may have let it go, and gives it at once if not.
  v.last = ''
  await answers($, clock)
  expect(v.made.filter(made => made === 'shop steady.').length).toBe(2)
})

test('an answer whose name the voice fails to make is read all the same, and nothing shows', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['notes'], isNameLost: true })
  await answers($, clock)
  expect(v.heard).toEqual(['All is done.'])
  expect(v.told.filter(told => /synthesis|shop/.test(told))).toEqual([])
})

test('an alert names the session each time, though it was the last heard', ALERT, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['shop steady'], titles: [titled('Login redirect loop')] })
  await waits($, clock)
  await $.session.state({ status: 'busy' })
  v.others = ['notes']
  await waits($, clock)
  expect(v.heard).toEqual(['In Login redirect loop, Claude is waiting for your OK to run git.', 'In shop steady, Claude is waiting for your OK to run git.'])
})

test('the name goes to the voice alone, to be compared and said: to no command, toast or other request', { ...SLOW, options: { ...AUTO.options, alert: true } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { others: ['zanzibar'], root: '/home/u/code/zanzibar', titles: [titled('Quagga')] })
  await answers($, clock)
  await waits($, clock)
  expect(v.heard).toEqual(['Quagga.', 'All is done.', 'In Quagga, Claude is waiting for your OK to run git.'])
  expect(v.told.length).toBeGreaterThan(0)
  expect(v.told.filter(told => /zanzibar|quagga/i.test(told))).toEqual([])
})

test('a name is said as words, five at most, with no date; a key, an id or another alphabet is not', () => {
  for (const [name, said] of [
    ['Read_along-steady', 'Read along steady'],
    ['my-app-v2', 'my app v2'],
    ['2026-12-31-report', 'report'],
    ["client's site", "client's site"],
    ['one-two-three-four-five-six', 'one two three four five'],
    ['project2024', 'project2024'],
    ['日本語', undefined],
    ['2026-12-31', undefined],
    ['', undefined],
    ['7f3a9c0e5b2d4816a0c97f3e', undefined],
    ['550e8400-e29b-41d4-a716-446655440000', undefined],
  ] as const)
    expect([name, sayable(name)]).toEqual([name, said])
})
