import { expect, mock, test } from 'claude-code/testing'
import type { TurnStepChunk } from 'claude-code'
import type { Engine, MockClock } from 'claude-code/testing'

// Updates: what Claude writes between tool calls, read as it comes with auto-read on All.

const SLOW = { timeoutMs: 30_000 }
const ALL = { ...SLOW, options: { autoRead: true, readUpdates: true } }
const YELLOW = '#F9C74F'

const U1 = 'I will look at the tests first.'
const U2 = 'The mock returns nothing at all.'
const U3 = 'Now the loader is being fixed.'
const U4 = 'The tests are running again.'
const ANSWER = 'The loader is fixed. All the tests pass.'
const A1 = 'The loader is fixed.'
const A2 = 'All the tests pass.'
/** An update of five sentences. */
const LONG = 'The first cause is the mock. The second is the loader. The third is the cache. The fourth is the clock. The fifth is the disk.'
const LONG_SAID = LONG.split('. ').map(part => (part.endsWith('.') ? part : `${part}.`))

type On = Parameters<typeof mock.clock>[0]
type Play = { owner: string; state: string; endsAt: number; wake: () => void; ended: Promise<void> }

/**
 * Stands for the world beneath the plugin: the voice, which plays each sentence for a second of the
 * mocked clock, and Claude, whose next response is what `writes` is given.
 */
function fakeMachine(on: On, clock: MockClock, options: { isInstalled?: boolean; isUp?: boolean; startMs?: number; otherHeard?: boolean; store?: Record<string, unknown> | 'hangs' } = {}) {
  const isInstalled = options.isInstalled ?? true
  const plays = new Map<string, Play>()
  let isUp = options.isUp ?? isInstalled
  let current: Play | null = null
  let heardOwner: string | null = options.otherHeard === true ? 'another-session' : null
  let isMicOn = false
  const hushed = new Set<string>()
  const finish = (play: Play, as: string) => {
    if (play.state !== 'playing') return
    play.state = as
    play.wake()
    if (current === play) current = null
  }
  const host = {
    /** What was heard, in order: a sentence by its text, a chime by its name, with `(over)` over another reading. */
    played: [] as string[],
    toasts: [] as string[],
    /** How each sound ended, by what it was. */
    cut: [] as string[],
    starts: 0,
    /** What Claude's next response streams; a number waits that long. */
    writes: [] as Array<TurnStepChunk | number>,
    /** How many of those have left Claude. */
    written: 0,
    /** Whether the player fails. */
    isBroken: false,
    otherEnds: () => {
      heardOwner = null
    },
    setMic: (isOn: boolean) => {
      isMicOn = isOn
      if (!isOn || heardOwner === null) return
      hushed.add(heardOwner)
      if (current !== null) finish(current, 'mic')
      heardOwner = null
    },
  }
  const json = (data: unknown, status = 200) => ({ value: { status, ok: status < 300, headers: {}, text: JSON.stringify(data) } })
  mock.env(on, { HOME: '/home/u' })
  if (options.store === 'hangs') on('store.get', () => new Promise(() => {}))
  else mock.store(on, options.store ?? {})
  on('session.surfaces', () => ({ value: ['vscode'] as const }))
  on('fs.exists', () => ({ value: isInstalled }))
  on('fs.read', () => (isInstalled ? { value: 'the-token' } : { deny: 'ENOENT' }))
  on('http.fetch', async (_, e) => {
    if (!isUp) return { deny: 'connect ECONNREFUSED' }
    const route = e.url.replace(/^https?:\/\/[^/]+/, '')
    if (route === '/health') return json({ service: 'readalong', protocol: 6, model: true })
    const sent = e.init?.body
    const body = JSON.parse(typeof sent === 'string' ? sent : '{}') as Record<string, unknown>
    const owner = String(body.owner ?? '')
    if (route === '/v1/clips') return json({ clip: String(body.input), words: [] })
    if (route === '/v1/claim') {
      if (hushed.has(owner)) return json({ error: 'a microphone', code: 'mic' }, 409)
      if (body.yields === true && isMicOn) return json({ granted: false, reason: 'mic' })
      if (body.yields === true && heardOwner !== null && heardOwner !== owner) return json({ granted: false, reason: 'heard' })
      if (current !== null && current.owner !== owner) finish(current, 'taken')
      heardOwner = owner
      return json({ granted: true })
    }
    if (route === '/v1/play') {
      if (hushed.has(owner)) return json({ error: 'a microphone', code: 'mic' }, 409)
      if (body.overlay !== true && owner !== heardOwner) return json({ error: 'not heard', code: 'not-heard' }, 409)
      if (host.isBroken) return json({ play: '0', state: 'failed', error: 'Connection refused' })
      const what = `${String(body.sound ?? body.clip)}${body.overlay === true ? ' (over)' : ''}`
      host.played.push(what)
      let wake = () => {}
      const ended = new Promise<void>(resolve => (wake = resolve))
      const play: Play = { owner, state: 'playing', endsAt: clock.now() + 1000, wake, ended }
      void ended.then(() => play.state !== 'done' && host.cut.push(what))
      plays.set(String(plays.size + 1), play)
      if (body.overlay !== true) {
        if (current !== null) finish(current, 'stopped')
        current = play
      }
      return json({ play: String(plays.size), state: 'playing', error: '' })
    }
    if (route === '/v1/wait') {
      const play = plays.get(String(body.play))
      if (play === undefined) return json({ error: 'no such play' }, 404)
      const left = play.endsAt - clock.now()
      if (play.state === 'playing' && left > 0) await Promise.race([clock.sleep(left), play.ended])
      if (play.state === 'playing' && clock.now() >= play.endsAt) finish(play, 'done')
      return json({ state: play.state, error: '' })
    }
    if (route === '/v1/stop' || route === '/v1/release') {
      if (current !== null && current.owner === owner) finish(current, 'stopped')
      if (route === '/v1/release' && heardOwner === owner) heardOwner = null
    }
    return json({})
  })
  on('process.run', async (_, e) => {
    if (e.argv.includes('start')) {
      host.starts += 1
      await clock.sleep(options.startMs ?? 0)
      isUp = true
    }
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.toast', (_, e) => {
    host.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('turn.step', async function* (_, e) {
    host.written = 0
    for (const chunk of host.writes) {
      if (typeof chunk === 'number') await clock.sleep(chunk)
      else {
        host.written += 1
        yield chunk
      }
    }
    return { turnId: e.turnId, index: e.index, answer: 'the result from beneath', toolUses: [], stopReason: 'tool_use' as const, usage: null }
  })
  return host
}
type Host = ReturnType<typeof fakeMachine>

/** A response's pieces: each text in two, then a tool call, unless it is the answer. */
function response(texts: readonly string[], hasTool = true): TurnStepChunk[] {
  const pieces = texts.flatMap((text, index): TurnStepChunk[] => [
    { kind: 'text', index, text: text.slice(0, 9) },
    { kind: 'text', index, text: text.slice(9) },
  ])
  const index = texts.length
  const tool: TurnStepChunk[] = [
    { kind: 'tool', index, id: `tool-${index}`, name: 'Bash' },
    { kind: 'input', index, json: '{"command":"ls"}' },
  ]
  return [...pieces, ...(hasTool ? tool : []), { kind: 'stop', stopReason: hasTool ? 'tool_use' : 'end_turn', usage: null }]
}

let steps = 0
/** Claude writes one response of the turn, whole; what passed through the plugin, in order. */
async function write($: Engine, host: Host, writes: Host['writes'], turn: { turnId?: string; agentId?: string } = {}): Promise<TurnStepChunk[]> {
  host.writes = writes
  const got: TurnStepChunk[] = []
  for await (const chunk of $.turn.step({ turnId: 'turn-1', index: (steps += 1), model: 'claude', messageCount: 1, ...turn })) got.push(chunk)
  return got
}
/** Claude writes an update, then calls a tool. */
const update = ($: Engine, host: Host, ...texts: string[]) => write($, host, response(texts))
const begin = ($: Engine, turnId = 'turn-1') => $.turn.start({ text: 'Fix the loader.', turnId })
/** Claude writes its answer, and the turn ends. */
async function answer($: Engine, host: Host, text = ANSWER, turnId = 'turn-1') {
  await write($, host, response([text], false), { turnId })
  await $.turn.complete({ answer: text, durationMs: 1000, isAborted: false, turnId, reason: 'answer' })
}

const block = (requestId: string, text: string) =>
  ({ plugin: 'readalong', component: 'AssistantMessage', requestId, props: { text, isFirstOfReply: true }, surface: 'vscode' }) as const
type Drawing = {
  find: (q: { type?: string; key?: string }) => Promise<{ props: Record<string, unknown> } | undefined>
  findAll: (q: { type: string; text?: string }) => Promise<Array<{ props: Record<string, unknown> }>>
  press: (target: { key: string; link?: { href: string } }) => Promise<unknown>
}
/** Whether the block shows the player, by its stop button. */
const hasPlayer = async (ui: Drawing) => (await ui.find({ key: 'stop' })) !== undefined
/** Presses a control of the editor's: the link laid over its icon, or a button. */
async function press(ui: Drawing, key: string) {
  const href = /\]\((\S+)\)$/.exec(String((await ui.find({ key, type: 'Markdown' }))?.props.text ?? ''))?.[1]
  await ui.press(href === undefined ? { key } : { key, link: { href } })
}
const send = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false })

test('each piece of a response is passed on unchanged and at once, whatever the plugin waits for', ALL, async ($, on) => {
  const clock = mock.clock(on)
  // The settings the plugin asks for never come: were a piece held for them, the response would hang.
  const host = fakeMachine(on, clock, { store: 'hangs' })
  await begin($)
  host.writes = [{ kind: 'thinking', index: 0, text: 'Hm.' }, ...response([U1, U2])]
  const stream = $.turn.step({ turnId: 'turn-1', index: 0, model: 'claude', messageCount: 1 })
  const got: unknown[] = []
  let piece = await stream.next()
  for (; piece.done !== true; piece = await stream.next()) {
    got.push(piece.value)
    // Each arrives before the next is asked for: none is kept back to look at a later one.
    expect(host.written).toBe(got.length)
  }
  expect(got).toEqual(host.writes)
  expect(piece.value.answer).toBe('the result from beneath')
})

test('an update is read as its tool call begins, before the tool has its arguments, with no chime', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  const [first, second, tool, ...rest] = response([U1])
  if (first === undefined || second === undefined || tool === undefined) throw new Error('no response')
  // A second between the pieces, and a minute for the arguments.
  const writing = write($, host, [first, 1000, second, 1000, tool, 60_000, ...rest])
  await clock.advance(1900)
  // Whether it is an update or the answer is not known yet.
  expect(host.played).toEqual([])
  await clock.advance(200)
  expect(host.played).toEqual([U1])
  await clock.advance(60_000)
  await writing
  expect(host.played).toEqual([U1])
  expect(host.toasts).toEqual([])
})

test('a text after a tool call in the same response is an update too; one of code alone is passed over', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await write($, host, [
    { kind: 'tool', index: 0, id: 'a', name: 'Read' },
    { kind: 'text', index: 1, text: U1 },
    { kind: 'stop', stopReason: 'tool_use', usage: null },
  ])
  await clock.advance(2000)
  await update($, host, '```\nls -la\n```')
  await clock.advance(2000)
  expect(host.played).toEqual([U1])
})

test('while an update is read, newer ones do not cut it off, and the newest alone is read next', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await update($, host, `${U1} It takes a while.`)
  await clock.advance(300)
  await update($, host, U2)
  await update($, host, U3)
  await update($, host, U4)
  await clock.advance(300)
  expect(host.played).toEqual([U1])
  await clock.advance(5000)
  // The first whole, both sentences; two and three are old news by then.
  expect(host.played).toEqual([U1, 'It takes a while.', U4])
  expect(host.cut).toEqual([])
  expect(host.toasts).toEqual([])
})

test('a long update gives way to a newer one after three sentences, and is read whole when none comes', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await update($, host, LONG)
  await clock.advance(6000)
  expect(host.played).toEqual(LONG_SAID)
  host.played.length = 0

  await update($, host, `${LONG} That is all.`)
  await clock.advance(500)
  await update($, host, U2)
  await clock.advance(6000)
  expect(host.played).toEqual([...LONG_SAID.slice(0, 3), U2])
  host.played.length = 0

  // One of nothing to say takes no one's turn.
  await update($, host, LONG)
  await clock.advance(500)
  await update($, host, '```\nls\n```')
  await clock.advance(6000)
  expect(host.played).toEqual(LONG_SAID)
})

test('the answer waits for the sentence being heard, not for the update, nor for one waiting; then chimes', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await update($, host, LONG)
  await clock.advance(1500)
  await update($, host, U2)
  await answer($, host)
  await clock.advance(300)
  expect(host.played).toEqual(LONG_SAID.slice(0, 2))
  await clock.advance(6000)
  expect(host.played).toEqual([...LONG_SAID.slice(0, 2), 'rise', A1, A2])
  expect(host.cut).toEqual([])
  expect(host.toasts).toEqual([])
})

test('an update gives way at the end of a sentence, never between the two pieces of a long first one', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  const pieces = ['I looked at the page and at all of its tests this morning,', 'and both of the faults come from the same old change.']
  await update($, host, `${pieces.join(' ')} Now the fix.`)
  await clock.advance(500)
  expect(host.played).toEqual(pieces.slice(0, 1))
  await answer($, host)
  await clock.advance(6000)
  expect(host.played).toEqual([...pieces, 'rise', A1, A2])
})

test('the answer is read once, after the updates; an update that ends the turn is not read again', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await update($, host, U1)
  await clock.advance(2000)
  await answer($, host)
  await clock.advance(5000)
  expect(host.played).toEqual([U1, 'rise', A1, A2])

  // The turn ends on a tool call: its last text, already read, comes as the answer.
  host.played.length = 0
  await begin($, 'turn-2')
  await write($, host, response([U2]), { turnId: 'turn-2' })
  await clock.advance(2000)
  await $.turn.complete({ answer: U2, durationMs: 1, isAborted: false, turnId: 'turn-2', reason: 'answer' })
  await clock.advance(3000)
  expect(host.played).toEqual([U2])

  // Still being read, it goes on, and is not said again; nor is it chimed.
  host.played.length = 0
  await begin($, 'turn-3')
  await write($, host, response([`${U2} And more.`]), { turnId: 'turn-3' })
  await clock.advance(300)
  await $.turn.complete({ answer: `${U2} And more.`, durationMs: 1, isAborted: false, turnId: 'turn-3', reason: 'answer' })
  await clock.advance(4000)
  expect(host.played).toEqual([U2, 'And more.'])

  // An answer in the words of an update is an answer all the same.
  host.played.length = 0
  await begin($, 'turn-4')
  await write($, host, response([U3]), { turnId: 'turn-4' })
  await clock.advance(2000)
  await answer($, host, U3, 'turn-4')
  await clock.advance(3000)
  expect(host.played).toEqual([U3, 'rise', U3])
})

test('an alert due during an update is said after its sentence, its last one too, before what comes next', { ...ALL, options: { ...ALL.options, alertMode: 'on' } }, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  on('session.state', (_, e) => ({ status: e.status }))
  on('session.root', () => ({ value: '/home/u/code/loader' }))
  const CALL = 'Claude is waiting for your OK.'
  // A subagent's prompt: Claude writes on meanwhile. It opens, and is called out, during the second sentence.
  await begin($)
  await update($, host, LONG)
  await clock.advance(1000)
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  await clock.advance(7000)
  expect(host.played).toEqual([...LONG_SAID.slice(0, 2), CALL, ...LONG_SAID.slice(2)])
  host.played.length = 0

  // During the third, which is the last as a newer update waits.
  await $.session.state({ status: 'busy' })
  await update($, host, LONG)
  await update($, host, U2)
  await clock.advance(2000)
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  await clock.advance(6000)
  expect(host.played).toEqual([...LONG_SAID.slice(0, 3), CALL, U2])
  expect(host.cut).toEqual([])
})

test('stop silences the rest of the turn, but not its answer, nor the next turn', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount(block('msg-1', U1))
  await begin($)
  await update($, host, U1)
  await clock.advance(300)
  await update($, host, U2)
  const drawn = await $.ui.mount(block('msg-2', U1))
  await press(drawn, 'stop')
  await clock.advance(2000)
  await update($, host, U3)
  await clock.advance(2000)
  expect(host.played).toEqual([U1])
  await answer($, host)
  await clock.advance(5000)
  expect(host.played).toEqual([U1, 'rise', A1, A2])

  await begin($, 'turn-2')
  await write($, host, response([U4]), { turnId: 'turn-2' })
  await clock.advance(1000)
  expect(host.played.at(-1)).toBe(U4)
  await drawn.unmount()
  await ui.unmount()
})

test('stop, or a message, while the answer waits for a sentence to end: the answer is not read', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  for (const [turnId, end] of [['turn-1', 'stop'], ['turn-2', 'message']] as const) {
    host.played.length = 0
    await begin($, turnId)
    await write($, host, response([U1]), { turnId })
    const ui = await $.ui.mount(block(`msg-${turnId}`, U1))
    await clock.advance(300)
    await answer($, host, ANSWER, turnId)
    await clock.advance(100)
    if (end === 'stop') await press(ui, 'stop')
    else await send($, 'And the docs?')
    await clock.advance(5000)
    expect([end, host.played]).toEqual([end, [U1]])
    await ui.unmount()
  }
})

test('a message sent while Claude works ends the update and what waits; later updates are read', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await update($, host, U1)
  await clock.advance(300)
  await update($, host, U2)
  await send($, 'Look at the cache too.')
  await clock.advance(3000)
  expect(host.played).toEqual([U1])
  await update($, host, U3)
  await clock.advance(2000)
  expect(host.played).toEqual([U1, U3])
})

test('while a reply is read by hand, or held paused, updates are passed over, and the answer only chimes', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  const ui = await $.ui.mount(block('msg-old', LONG))
  await press(ui, 'read')
  await clock.advance(300)
  await update($, host, U1)
  await clock.advance(1000)
  await press(ui, 'read')
  await update($, host, U2)
  await clock.advance(3000)
  expect(host.played).toEqual(LONG_SAID.slice(0, 2))
  expect(host.toasts).toEqual([])
  await press(ui, 'read')
  await clock.advance(100)
  await answer($, host)
  await clock.advance(5000)
  expect(host.played.slice(2)).toEqual([LONG_SAID[1], 'rise (over)', ...LONG_SAID.slice(2)])
  await ui.unmount()
})

test('an update paused holds still: the newest is read once it is resumed and over', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await update($, host, U1)
  const ui = await $.ui.mount(block('msg-1', U1))
  await clock.advance(300)
  await press(ui, 'read')
  await update($, host, U2)
  await update($, host, U3)
  await clock.advance(5000)
  expect(host.played).toEqual([U1])
  await press(ui, 'read')
  await clock.advance(3000)
  expect(host.played).toEqual([U1, U1, U3])
  await ui.unmount()
})

test('a microphone ends the update, and none is read while it records; the next one after is', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await update($, host, U1)
  await clock.advance(300)
  host.setMic(true)
  await update($, host, U2)
  await clock.advance(3000)
  expect(host.played).toEqual([U1])
  host.setMic(false)
  await update($, host, U3)
  await clock.advance(2000)
  expect(host.played).toEqual([U1, U3])
  expect(host.toasts).toEqual([])
})

test('while another session is heard, updates are passed over: no chime, no toast, and nothing told of them after', { ...SLOW, options: ALL.options }, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock, { otherHeard: true })
  await begin($)
  await update($, host, U1)
  await clock.advance(2000)
  host.otherEnds()
  await clock.advance(20_000)
  expect([host.played, host.toasts]).toEqual([[], []])
  await update($, host, U2)
  await clock.advance(2000)
  expect(host.played).toEqual([U2])
})

test('an answer that waits to be told of still does after an update that could not be read either', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock, { otherHeard: true })
  await answer($, host)
  await clock.advance(1000)
  // Claude goes on by itself, as after a background task.
  await begin($, 'turn-2')
  await write($, host, response([U1]), { turnId: 'turn-2' })
  await clock.advance(10_000)
  host.otherEnds()
  await clock.advance(7000)
  expect(host.played).toEqual(['rise (over)', 'The answer is ready.'])
})

test('an update in a language with no voice is passed over, with no toast', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  // Even its one English sentence, which could be read.
  await update($, host, 'テストを確認しています。すべて成功しました。ローダーのキャッシュも確認します。\n\nThat is the note you asked for.')
  await clock.advance(2000)
  expect([host.played, host.toasts]).toEqual([[], []])
})

test('a turn that is interrupted leaves the update being read to its end, and reads none after it', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await update($, host, `${U1} It takes a while.`)
  await clock.advance(300)
  await update($, host, U2)
  await $.turn.complete({ answer: U2, durationMs: 1, isAborted: true, turnId: 'turn-1', reason: 'aborted' })
  await clock.advance(5000)
  expect(host.played).toEqual([U1, 'It takes a while.'])
})

test('an update that cannot be played ends in silence, and the next one is tried', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  host.isBroken = true
  await update($, host, U1)
  await clock.advance(1000)
  expect([host.played, host.toasts]).toEqual([[], []])
  host.isBroken = false
  await update($, host, U2)
  await clock.advance(1000)
  expect(host.played).toEqual([U2])
})

test('with the voice not installed, updates say nothing and offer nothing; the answer offers the install', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock, { isInstalled: false })
  const ui = await $.ui.mount(block('msg-1', U1))
  const last = await $.ui.mount(block('msg-2', ANSWER))
  await begin($)
  await update($, host, U1)
  await clock.advance(1000)
  expect(host.toasts).toEqual([])
  expect(await ui.findAll({ type: 'Text', text: 'needs the readalong voice' })).toEqual([])
  await answer($, host)
  await clock.advance(1000)
  expect((await last.findAll({ type: 'Text', text: 'needs the readalong voice' })).length).toBeGreaterThan(0)
  await ui.unmount()
  await last.unmount()
})

test('of the updates written while the voice starts, the newest is read', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock, { isUp: false, startMs: 4000 })
  await begin($)
  await update($, host, U1)
  await clock.advance(1000)
  await update($, host, U2)
  await clock.advance(6000)
  expect(host.played).toEqual([U2])
  expect(host.starts).toBe(1)
})

test("a subagent's messages are never read", ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await $.turn.start({ text: 'Look around.', turnId: 'turn-a', agentId: 'agent-1' })
  const got = await write($, host, response([U1]), { turnId: 'turn-a', agentId: 'agent-1' })
  expect(got).toEqual(response([U1]))
  await clock.advance(2000)
  expect(host.played).toEqual([])
  // Nor does its turn take the place of the conversation's own.
  await update($, host, U2)
  await clock.advance(500)
  await $.turn.complete({ answer: U1, durationMs: 1, isAborted: false, turnId: 'turn-a', reason: 'answer', agentId: 'agent-1' })
  await clock.advance(2000)
  expect(host.played).toEqual([U2])
})

for (const [name, options, heard] of [
  ['auto-read on, as before there were updates: answers alone', { autoRead: true }, ['rise', A1, A2]],
  ['auto-read off: nothing is read, whatever the other setting says, and the chime chosen alone says the answer is ready', { autoRead: false, readUpdates: true, chimeSound: 'ripple' }, ['ripple (over)']],
  ['nothing set: nothing', {}, []],
  ['auto-read and the chime off: nothing', { autoRead: false, readUpdates: true, chimeSound: 'off' }, []],
] as const) {
  test(`from /config, ${name}`, { ...SLOW, options }, async ($, on) => {
    const clock = mock.clock(on)
    const host = fakeMachine(on, clock)
    await begin($)
    await update($, host, U1)
    await clock.advance(2000)
    await answer($, host)
    await clock.advance(5000)
    expect(host.played).toEqual([...heard])
  })
}

/** The choice of the Auto-read row in force: the one not dim. */
async function chosen(ui: Drawing) {
  const words = ['Answers', 'All', 'Off']
  const buttons = await Promise.all(words.map(word => ui.find({ key: `autoRead:${word}` })))
  return words.filter((_, i) => buttons[i]?.props.dimColor === false).join()
}

for (const [kept, word, heard] of [
  [true, 'Answers', ['rise', A1, A2]],
  [false, 'Off', []],
] as const) {
  test(`auto-read kept as ${kept} by an earlier version is ${word} in the menu, and reads the same`, { ...SLOW, options: { autoRead: !kept } }, async ($, on) => {
    const clock = mock.clock(on)
    const host = fakeMachine(on, clock, { store: { autoRead: { value: kept, configured: !kept } } })
    await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
    const ui = await $.ui.mount(block('msg-1', 'An older reply.'))
    await press(ui, 'settings')
    expect(await chosen(ui)).toBe(word)
    await begin($)
    await update($, host, U1)
    await clock.advance(2000)
    await answer($, host)
    await clock.advance(5000)
    expect(host.played).toEqual([...heard])
    await ui.unmount()
  })
}

test('All picked in the menu reads the next update, and is remembered; Answers and Off silence them', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount(block('msg-1', 'An older reply.'))
  await press(ui, 'settings')
  expect(await chosen(ui)).toBe('Off')
  await begin($)
  for (const [word, heard] of [['All', [U1]], ['Answers', []], ['All', [U1]], ['Off', []]] as const) {
    await press(ui, `autoRead:${word}`)
    expect(await chosen(ui)).toBe(word)
    host.played.length = 0
    await update($, host, U1)
    await clock.advance(2000)
    expect([word, host.played]).toEqual([word, [...heard]])
  }
  await press(ui, 'autoRead:All')
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'settings')
  expect(await chosen(ui)).toBe('All')
  await ui.unmount()
})

test('the player shows above the update being read, drawn before or after, and not above an older one in the same words', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  // Drawn in an earlier turn, with the same words.
  const older = await $.ui.mount(block('msg-old', U1))
  await begin($)
  await update($, host, `${U1}\n`)
  await clock.advance(100)
  expect(await hasPlayer(older)).toBe(false)
  // Its own block is drawn as it is read.
  const own = await $.ui.mount(block('msg-1', U1))
  expect([await hasPlayer(older), await hasPlayer(own)]).toEqual([false, true])
  const lit = await own.findAll({ type: 'Text', text: U1 })
  expect(lit.some(text => text.props.backgroundColor === YELLOW)).toBe(true)
  await clock.advance(2000)
  expect(await hasPlayer(own)).toBe(false)

  // The next one is drawn as it is written, before its tool call.
  const [first, second, ...rest] = response([U2])
  if (first === undefined || second === undefined) throw new Error('no response')
  const writing = write($, host, [first, second, 1000, ...rest])
  await clock.advance(500)
  const next = await $.ui.mount(block('msg-2', U2))
  await clock.advance(600)
  await writing
  expect(host.played.at(-1)).toBe(U2)
  expect([await hasPlayer(older), await hasPlayer(own), await hasPlayer(next)]).toEqual([false, false, true])
  await own.unmount()
  await older.unmount()
  await next.unmount()
})

test('of two updates in the same words, the player shows above the one being read alone', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  await update($, host, U1)
  const one = await $.ui.mount(block('msg-1', U1))
  await clock.advance(300)
  // The second is written and drawn while the first is still being read.
  await update($, host, U1)
  const two = await $.ui.mount(block('msg-2', U1))
  await clock.advance(300)
  expect([await hasPlayer(one), await hasPlayer(two)]).toEqual([true, false])
  await clock.advance(700)
  expect(host.played).toEqual([U1, U1])
  expect([await hasPlayer(one), await hasPlayer(two)]).toEqual([false, true])
  await one.unmount()
  await two.unmount()
})

test('an update played by hand while it was being written is read to its end', ALL, async ($, on) => {
  const clock = mock.clock(on)
  const host = fakeMachine(on, clock)
  await begin($)
  const long = `${'This update opens with a sentence long enough that its first hundred and sixty characters are drawn, and marked, well before Claude has written the whole of it.'} ${U1} ${U2}`
  const first = long.slice(0, long.indexOf(U2) - 1)
  const writing = write($, host, [{ kind: 'text', index: 0, text: first }, 1500, { kind: 'text', index: 0, text: long.slice(first.length) }, ...response([])])
  const ui = await $.ui.mount(block('msg-1', first))
  await press(ui, 'read')
  await clock.advance(1600)
  await writing
  await clock.advance(5000)
  expect(host.played.slice(-2)).toEqual([U1, U2])
  await ui.unmount()
})
