import { expect, mock, test } from 'claude-code/testing'
import type { RenderSurface } from 'claude-code'
import type { Engine, MockClock } from 'claude-code/testing'

import { CHEVRON, iconSvg } from '../hooks/icons'
import type { IconName } from '../hooks/icons'

// Three sentences, then code that is never read.
const TEXT = 'First sentence here. Second one follows!\n\n- A list item.\n\n```\nls -la\n```'
const S1 = 'First sentence here.'
const S2 = 'Second one follows!'
const S3 = 'A list item.'
/** What the last sentence says: the code after it too, which is drawn and not read. */
const S3_SAID = 'A list item. Code, 1 line.'
const YELLOW = '#F9C74F'
/** The colour row's swatches, by the word each is labelled with. */
const SWATCHES = ['Red', 'Orange', 'Yellow', 'Green', 'Teal', 'Blue']
/** The chime row's choices, as labelled. */
const CHIMES = ['Rise', 'Ripple', 'Chord', 'Off']
// Each act waits for the reading's background work to settle, so a whole reading takes seconds.
const SLOW = { timeoutMs: 30_000 }
const HOME = '/home/u'
/** The plugin's data folder, where the voice is installed. */
const VOICE = `${HOME}/.claude/plugins/data/readalong-readalong`
const PYTHON = `${VOICE}/server/.venv/bin/python`

/** Whether a Markdown is a clear area to click over an icon or a colour, not part of the reply. */
const isClickArea = (found: { props: Record<string, unknown> }) => /^\[\\\n[^\]]*\u00a0+\]\(file:\S+\)$/.test(String(found.props.text))

/** Presses a control as a click does: a button, or the link of a clear area laid over an icon or a colour. */
async function press(ui: Pressable, key: string): Promise<void> {
  const href = /\]\((\S+)\)$/.exec(String((await ui.find({ key, type: 'Markdown' }))?.props.text ?? ''))?.[1]
  await ui.press(href === undefined ? { key } : { key, link: { href } })
}
type Pressable = {
  find: (q: { key: string; type: string }) => Promise<{ props: Record<string, unknown> } | undefined>
  press: (target: { key: string; link?: { href: string } }) => Promise<unknown>
}

const reply = (requestId = 'msg-1', text = TEXT) =>
  ({ plugin: 'readalong', component: 'AssistantMessage', requestId, props: { text, isFirstOfReply: true } }) as const

/** How the fake service names a sentence it played: its text, speed and voice. */
const heard = (text: string, speed = 1, voice = 'af_heart') => `${text} @${speed} ${voice}`

/**
 * The colour behind the innermost Text that shows exactly `text`: 'none' when it has none,
 * undefined when no Text shows it. Innermost, as a paragraph that is one sentence shows it too.
 */
async function litColour(
  ui: { findAll: (q: { type: string; text: RegExp }) => Promise<Array<{ props: Record<string, unknown> }>> },
  text: string,
) {
  const exact = new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
  const found = await ui.findAll({ type: 'Text', text: exact })
  const innermost = found[found.length - 1]
  return innermost === undefined ? undefined : (innermost.props.backgroundColor ?? 'none')
}

type Found = { props: Record<string, unknown>; text: string }
type Drawing = {
  find: (q: { type?: string; key?: string; text?: string | RegExp }) => Promise<Found | undefined>
  findAll: (q: { type?: string; key?: string; text?: string | RegExp }) => Promise<Found[]>
}

/** The names of the icons drawn, in order: what a screen reader says for each control. */
async function icons(ui: Drawing): Promise<string[]> {
  // The transparent pixels that lift each button have no name.
  return (await ui.findAll({ type: 'Svg' })).map(icon => String(icon.props.alt)).filter(alt => alt.trim() !== '')
}

/** What the play/pause control shows: Pause, Resume or Loading. */
async function toggleShows(ui: Drawing): Promise<string | undefined> {
  return (await icons(ui)).find(name => ['Pause', 'Resume', 'Loading'].includes(name))
}

/** Whether the reply shows only its read-aloud control, as when it is not being read. */
async function isIdle(ui: Drawing): Promise<boolean> {
  return (await icons(ui)).join() === 'Read aloud,Settings' && (await ui.find({ key: 'read' })) !== undefined
}

/** Whether the reply offers to read on from where its reading ended, or from its start. */
async function isStoppedPartWay(ui: Drawing): Promise<boolean> {
  return (await icons(ui)).join() === 'Read on from where it stopped,Read from the start,Settings'
}

type Host = {
  said: string[]
  voices: string[]
  /** The language each sentence was asked in; '' where none was named. */
  langs: string[]
  /** The words of each sentence asked to be said in English; [] where none were. */
  english: unknown[]
  /** What the service played, by `heard`; a chime by its name, as `rise`, or `rise (over)` over another reading. */
  played: string[]
  /** The player each sound was asked of. */
  players: string[]
  /** The speech server of the user's own each sentence was asked of, if any. */
  upstreams: string[]
  /** How many times the reader asked the service to stop what it was playing. */
  stops: number
  toasts: string[]
  /** How the reader held the voice: claim:yield, claim:take, release. */
  listed: string[]
  /** What the session told the voice of itself: true for open, false for closed. */
  opened: boolean[]
  /** The commands the plugin ran, by their first two words after the program. */
  ran: string[][]
  /** Paths the plugin checked for. */
  checked: string[]
  /** Another session's reading takes the voice. */
  takeOver: () => void
  /** A program starts recording from a microphone, or stops: the service stops the reading heard. */
  setMic: (isOn: boolean) => void
  /** The service as it stands: installed, and answering. */
  state: { isInstalled: boolean; isUp: boolean }
  /** The service stops, on its idle timer or in the middle of a sound, forgetting the clips it made; the plugin starts it again. */
  idleStop: () => void
  /** The sentences the service cannot make. */
  cannotSay: Set<string>
}

type On = Parameters<typeof mock.clock>[0]

type Play = { id: string; owner: string; state: string; endsAt: number; wake: () => void; ended: Promise<void> }

/**
 * Stands for the readalong service beneath the plugin: it makes each sentence at once (or after
 * `synthMs` on the clock), plays each for a second of the mocked clock, and holds the voice for
 * one reading at a time. With `otherHeard`, another session's reading is heard, so a claim that
 * yields is refused; with `failPlayer`, that player fails; with `isInstalled` false, nothing is
 * installed until the installer has run; with `upstreamDown`, a speech server of the user's own
 * does not answer.
 */
function fakeMachine(
  on: On,
  clock: MockClock,
  options: {
    synthMs?: number
    wordMs?: number
    otherHeard?: boolean
    failPlayer?: string
    isInstalled?: boolean
    isUp?: boolean
    upstreamDown?: boolean
    env?: Record<string, string>
    install?: Array<{ line: string; ms?: number }>
    /** How long the voice takes to start, and an update at session start to run, on the clock. */
    startMs?: number
    updateMs?: number
    /** Where the session is drawn. */
    surfaces?: RenderSurface[]
  } = {},
): Host {
  const state = { isInstalled: options.isInstalled ?? true, isUp: options.isUp ?? options.isInstalled ?? true }
  const plays = new Map<string, Play>()
  let current: Play | null = null
  let heardOwner: string | null = options.otherHeard === true ? 'another-session' : null
  let count = 0
  let isMicOn = false
  /** Whether the reading heard asked for the microphone to be ignored. */
  let isMicIgnored = false
  /** The clips the service holds: those made since it last started. */
  const clips = new Set<string>()
  /** The readings a microphone stopped, which the service refuses from then on. */
  const hushed = new Set<string>()
  const finish = (play: Play, as: string) => {
    if (play.state !== 'playing') return
    play.state = as
    play.wake()
    if (current === play) current = null
  }
  const host: Host = {
    said: [],
    voices: [],
    langs: [],
    english: [],
    played: [],
    players: [],
    upstreams: [],
    stops: 0,
    toasts: [],
    listed: [],
    opened: [],
    ran: [],
    checked: [],
    cannotSay: new Set(),
    state,
    takeOver: () => {
      if (current !== null) finish(current, 'taken')
      heardOwner = 'another-session'
    },
    idleStop: () => {
      state.isUp = false
      clips.clear()
      current?.wake()
      current = null
      heardOwner = null
    },
    setMic: isOn => {
      if (isOn && !isMicOn && !isMicIgnored) {
        if (heardOwner !== null) hushed.add(heardOwner)
        if (current !== null) {
          hushed.add(current.owner)
          finish(current, 'mic')
        }
        heardOwner = null
      }
      isMicOn = isOn
    },
  }
  const json = (data: unknown, status = 200) => ({
    value: { status, ok: status >= 200 && status < 300, headers: { 'content-type': 'application/json' }, text: JSON.stringify(data) },
  })
  mock.env(on, options.env ?? { HOME })
  on('session.surfaces', () => ({ value: options.surfaces ?? ['terminal'] }))
  on('fs.exists', ($, e) => {
    host.checked.push(e.path)
    return { value: state.isInstalled }
  })
  on('fs.read', () => (state.isInstalled ? { value: 'the-token' } : { deny: 'ENOENT' }))
  on('http.fetch', async ($, e) => {
    const route = e.url.replace(/^https?:\/\/[^/]+/, '')
    if (!state.isUp) return { deny: 'connect ECONNREFUSED' }
    if (route === '/health') return json({ status: 'healthy', service: 'readalong', protocol: 6, model: true })
    const sent = e.init?.body
    const body = JSON.parse(typeof sent === 'string' ? sent : '{}') as Record<string, unknown>
    const owner = String(body.owner ?? '')
    if (route === '/v1/clips') {
      const input = String(body.input)
      host.said.push(`${input} @${String(body.speed)}`)
      host.voices.push(String(body.voice))
      host.langs.push(String(body.lang ?? ''))
      host.english.push(body.english ?? [])
      if (typeof body.upstream === 'string') host.upstreams.push(body.upstream)
      if (options.synthMs !== undefined) await clock.sleep(options.synthMs)
      if (!state.isUp) return { deny: 'socket hang up' }
      if (host.cannotSay.has(input)) return json({ error: 'synthesis failed (ValueError)', code: 'sentence-failed' }, 500)
      if (options.upstreamDown === true) return json({ error: `nothing answers at ${String(body.upstream)}`, code: 'server-down' }, 502)
      // With `wordMs`, each word starts that long after the one before.
      const words = options.wordMs === undefined ? [] : input.split(' ').map((_, i) => i * (options.wordMs ?? 0))
      const clip = heard(input, Number(body.speed), String(body.voice))
      clips.add(clip)
      return json({ clip, words, ms: 1000 })
    }
    if (route === '/v1/play') {
      const isOverlay = body.overlay === true
      host.players.push(String(body.player))
      if (hushed.has(owner)) return json({ error: 'a microphone started recording, which stopped this reading', code: 'mic' }, 409)
      if (!isOverlay && owner !== heardOwner) return json({ error: 'another reading is being heard', code: 'not-heard' }, 409)
      if (typeof body.clip === 'string' && !clips.has(body.clip)) return json({ error: 'no such clip', code: 'unknown-clip' }, 404)
      const id = `play-${(count += 1)}`
      if (body.player === options.failPlayer) return json({ play: id, state: 'failed', error: 'Connection refused' })
      host.played.push(typeof body.sound === 'string' ? `${body.sound}${isOverlay ? ' (over)' : ''}` : String(body.clip))
      let wake = () => {}
      const ended = new Promise<void>(resolve => (wake = resolve))
      const play: Play = { id, owner, state: 'playing', endsAt: clock.now() + 1000, wake, ended }
      plays.set(id, play)
      if (!isOverlay) {
        if (current !== null) finish(current, 'stopped')
        current = play
      }
      return json({ play: id, state: 'playing', error: '' })
    }
    if (route === '/v1/wait') {
      const play = plays.get(String(body.play))
      if (play === undefined) return json({ error: 'no such play', code: 'unknown-play' }, 404)
      const left = play.endsAt - clock.now()
      if (play.state === 'playing' && left > 0) await Promise.race([clock.sleep(Math.min(left, Number(body.seconds) * 1000)), play.ended])
      if (!state.isUp) return { deny: 'socket hang up' }
      if (play.state === 'playing' && clock.now() >= play.endsAt) finish(play, 'done')
      return json({ state: play.state, error: '' })
    }
    if (route === '/v1/stop') {
      host.stops += 1
      if (current !== null && current.owner === owner) finish(current, 'stopped')
      return json({})
    }
    if (route === '/v1/claim') {
      host.listed.push(`claim:${body.yields === true ? 'yield' : 'take'}`)
      if (hushed.has(owner)) return json({ error: 'a microphone started recording, which stopped this reading', code: 'mic' }, 409)
      if (body.yields === true && isMicOn && body.ignores_mic !== true) return json({ granted: false, reason: 'mic' })
      if (body.yields === true && heardOwner !== null && heardOwner !== owner) return json({ granted: false })
      if (current !== null && current.owner !== owner) finish(current, 'taken')
      heardOwner = owner
      isMicIgnored = body.ignores_mic === true
      return json({ granted: true })
    }
    if (route === '/v1/mic') {
      if (heardOwner === owner) isMicIgnored = body.ignores_mic === true
      return json({})
    }
    if (route === '/v1/session') {
      host.opened.push(body.open === true)
      return json({})
    }
    if (route === '/v1/release') {
      host.listed.push('release')
      if (current !== null && current.owner === owner) finish(current, 'stopped')
      if (heardOwner === owner) heardOwner = null
      return json({})
    }
    return json({ error: 'not found' }, 404)
  })
  on('process.run', async ($, e) => {
    host.ran.push(e.argv.slice(2, 4).map(String))
    if (e.argv.includes('--update') && options.updateMs !== undefined) await clock.sleep(options.updateMs)
    if (e.argv.includes('start') && options.startMs !== undefined) await clock.sleep(options.startMs)
    const ok = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv.includes('--update')) return ok('{"state": "current"}\n')
    if (e.argv.includes('stop')) host.idleStop()
    if (e.argv.includes('start')) {
      if (!state.isInstalled) return { value: { exitCode: 1, stdout: '', stderr: 'not installed\n', isStdoutTruncated: false, isStderrTruncated: false } }
      state.isUp = true
    }
    return ok()
  })
  on('process.spawn', async function* ($, e) {
    host.ran.push(e.argv.map(String))
    for (const { line, ms } of options.install ?? [{ line: '{"step":"done","text":"The voice is installed"}' }]) {
      if (ms !== undefined) await clock.sleep(ms)
      if (line.includes('"done"')) {
        state.isInstalled = true
        state.isUp = true
      }
      yield { stream: 'stdout' as const, text: `${line}\n` }
    }
    return { value: { code: 0, signal: null } }
  })
  on('ui.toast', ($, e) => {
    host.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return host
}

test('play reads the first sentence and lights it, then moves on by itself', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })

  await press(ui, 'read')
  expect(host.said[0]).toBe('First sentence here. @1')
  expect(host.played).toEqual([heard(S1)])
  expect(await litColour(ui, S1)).toBe(YELLOW)
  expect(await icons(ui)).toEqual(['Previous sentence', 'Pause', 'Next sentence', 'Stop reading', 'Settings', 'Slower', 'Faster'])
  expect(await ui.find({ type: 'Text', text: '1 / 3' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '1×' })).toBeDefined()
  // The next two sentences are made ahead, while the first plays.
  expect(host.said).toEqual(['First sentence here. @1', 'Second one follows! @1', `${S3_SAID} @1`])
  expect(host.players).toEqual(['auto'])

  await clock.advance(1000)
  expect(host.played).toEqual([heard(S1), heard(S2)])
  expect(await litColour(ui, S2)).toBe(YELLOW)
  expect(await litColour(ui, S1)).toBeUndefined()

  // The last sentence is a list item: drawn with its marker, and lit.
  await clock.advance(1000)
  expect(await litColour(ui, S3)).toBe(YELLOW)
  expect(await ui.find({ type: 'Text', text: '• ' })).toBeDefined()

  // At the end the reply is drawn as the engine draws it again, with its read-aloud button, and
  // the voice is let go.
  await clock.advance(1000)
  expect(await isIdle(ui)).toBe(true)
  expect(await ui.find({ key: 'next' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'engine' })).toBeDefined()
  expect(host.listed).toEqual(['claim:take', 'release'])
  await ui.unmount()
})

test('the editor shows a turning loader icon while the first sentence is synthesised', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { synthMs: 600 })
  const ui = await $.ui.mount({ ...reply(), surface: 'desktop' })

  await press(ui, 'read')
  expect(await toggleShows(ui)).toBe('Loading')
  const loader = (await ui.findAll({ type: 'Svg' })).find(icon => icon.props.alt === 'Loading')
  expect(String(loader?.props.source)).toContain('<animateTransform')
  expect(host.played).toEqual([])

  await clock.advance(600)
  expect(host.played).toEqual([heard(S1)])
  expect(await toggleShows(ui)).toBe('Pause')
  await press(ui, 'stop')
  await ui.unmount()
})

test('the terminal turns a spinner of text while the first sentence is synthesised', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock, { synthMs: 600 })
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })

  await press(ui, 'read')
  const first = (await ui.find({ key: 'read' }))?.props.label
  expect(String(first)).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]$/)
  await clock.advance(240)
  expect((await ui.find({ key: 'read' }))?.props.label).not.toBe(first)
  await clock.advance(400)
  expect((await ui.find({ key: 'read' }))?.props.label).toBe('pause')
  await press(ui, 'stop')
  expect((await ui.find({ key: 'read' }))?.props.label).toBe('read aloud')
  await ui.unmount()
})

test('a voice that is installed but not running is started by the first press', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.checked).toEqual([PYTHON, `${VOICE}/ready.json`])
  expect(host.ran).toContainEqual([`${VOICE}/server/serve.py`, 'start'])
  expect(host.played).toEqual([heard(S1)])
  expect(host.toasts).toEqual([])
  await press(ui, 'stop')
  await ui.unmount()
})

test('next and previous move the highlight and the audio by a sentence', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')

  // The sentence playing stops, and the next is heard at once.
  await press(ui, 'next')
  expect(host.stops).toBe(1)
  expect(host.played).toEqual([heard(S1), heard(S2)])
  expect(await litColour(ui, S2)).toBe(YELLOW)
  expect(await ui.find({ type: 'Text', text: '2 / 3' })).toBeDefined()

  await press(ui, 'previous')
  expect(await litColour(ui, S1)).toBe(YELLOW)
  expect(host.played.at(-1)).toBe(heard(S1))
  // Going back plays the audio already made; nothing is synthesised twice.
  expect(host.said.filter(s => s.startsWith('First'))).toHaveLength(1)

  await press(ui, 'stop')
  expect(await isIdle(ui)).toBe(true)
  await ui.unmount()
})

test('pause stops the audio, keeps the place and lets the voice go; play says that sentence again', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)

  await press(ui, 'read')
  expect(host.listed).toEqual(['claim:take', 'release'])
  expect(await toggleShows(ui)).toBe('Resume')
  expect(await litColour(ui, S2)).toBe(YELLOW)
  await clock.advance(5000)
  expect(host.played).toEqual([heard(S1), heard(S2)])

  await press(ui, 'read')
  expect(host.played).toEqual([heard(S1), heard(S2), heard(S2)])
  expect(host.listed).toEqual(['claim:take', 'release', 'claim:take'])
  expect(await toggleShows(ui)).toBe('Pause')
  await press(ui, 'stop')
  expect(host.listed.at(-1)).toBe('release')
  await ui.unmount()
})

test('a reading that another session takes the voice from holds still, and resumes where it was', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)
  expect(host.played).toEqual([heard(S1), heard(S2)])

  host.takeOver()
  await clock.settle()
  expect(await toggleShows(ui)).toBe('Resume')
  expect(await litColour(ui, S2)).toBe(YELLOW)
  await clock.advance(5000)
  expect(host.played).toHaveLength(2)

  await press(ui, 'read')
  expect(host.played.at(-1)).toBe(heard(S2))
  expect(host.toasts).toEqual([])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a reading that a microphone stops holds still, with no toast, and resumes where it was', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)
  expect(host.played).toEqual([heard(S1), heard(S2)])

  host.setMic(true)
  await clock.settle()
  expect(await toggleShows(ui)).toBe('Resume')
  expect(await litColour(ui, S2)).toBe(YELLOW)
  await clock.advance(5000)
  expect(host.played).toHaveLength(2)
  expect(host.toasts).toEqual([])

  // Pressed while the microphone records, as during a call, it reads on from there.
  await press(ui, 'read')
  await clock.advance(10)
  expect(host.played).toHaveLength(3)
  expect(host.played.at(-1)).toBe(heard(S2))
  await clock.advance(1000)
  expect(host.played.at(-1)).toBe(heard(S3_SAID))
  await press(ui, 'stop')
  await ui.unmount()
})

test('a microphone opened for a moment stops the reading at once, which goes on by itself a second later', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)
  host.setMic(true)
  await clock.settle()
  expect(await toggleShows(ui)).toBe('Resume')
  await clock.advance(500)
  host.setMic(false)
  await clock.advance(499)
  expect([await toggleShows(ui), host.played]).toEqual(['Resume', [heard(S1), heard(S2)]])
  // The sentence it was stopped in, again. It asked first if the voice was free.
  await clock.advance(1)
  expect([await toggleShows(ui), host.played]).toEqual(['Pause', [heard(S1), heard(S2), heard(S2)]])
  expect(host.listed).toEqual(['claim:take', 'claim:yield'])
  await clock.advance(2000)
  expect(host.played.at(-1)).toBe(heard(S3_SAID))
  expect([await isIdle(ui), host.toasts]).toEqual([true, []])

  // One that still records after that second holds it until a press, however soon it ends then.
  await press(ui, 'read')
  host.setMic(true)
  await clock.advance(1100)
  host.setMic(false)
  await clock.advance(10_000)
  expect(await toggleShows(ui)).toBe('Resume')
  expect(host.listed.filter(claim => claim === 'claim:yield')).toHaveLength(2)
  await press(ui, 'stop')
  await ui.unmount()
})

for (const [what, act, held] of [
  ['the next sentence asked for', (_, ui) => press(ui, 'next'), 'Resume'],
  ['play, which is not asked for twice,', (_, ui) => press(ui, 'read'), 'Pause'],
  ['play then pause', async (_, ui) => [await press(ui, 'read'), await press(ui, 'read')], 'Resume'],
  ['stop', (_, ui) => press(ui, 'stop'), undefined],
  ['a message', $ => $.prompt.submit({ text: 'Go on', origin: { kind: 'composer' }, wait: false }), undefined],
] as ReadonlyArray<readonly [string, ($: Engine, ui: Pressable) => Promise<unknown>, string | undefined]>) {
  test(`in the second after a microphone stopped the reading, ${what} is what holds`, SLOW, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    on('prompt.submit', (_, e) => ({ text: e.text }))
    const host = fakeMachine(on, clock)
    const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
    await press(ui, 'read')
    host.setMic(true)
    await clock.advance(200)
    host.setMic(false)
    await act($, ui)
    const before = host.played.length
    await clock.advance(900)
    expect([await toggleShows(ui), host.played.length, host.listed.includes('claim:yield')]).toEqual([held, before, false])
    if (held !== undefined) await press(ui, 'stop')
    await ui.unmount()
  })
}

test('a microphone that starts while a new speed is made keeps the place and the speed', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { synthMs: 300 })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1400)
  expect(host.played).toEqual([heard(S1), heard(S2)])

  // Nothing sounds while the sentence is made again, and the service refuses it once it is.
  await press(ui, 'faster')
  host.setMic(true)
  await clock.advance(1000)
  expect(host.played).toHaveLength(2)
  expect(await toggleShows(ui)).toBe('Resume')
  expect(await litColour(ui, S2)).toBe(YELLOW)

  await press(ui, 'read')
  await clock.advance(10)
  expect(host.played).toHaveLength(3)
  expect(host.played.at(-1)).toContain('Second one follows!')
  expect(host.played.at(-1)).not.toBe(heard(S2))
  expect(host.toasts).toEqual([])
  await press(ui, 'stop')
  await ui.unmount()
})

test('the advanced settings are folded away until asked for, in the menu and the panel', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'desktop' })
  await press(ui, 'settings')
  expect((await ui.find({ key: 'advanced:toggle' }))?.props.label).toBe('▸ Advanced')
  expect(await ui.find({ key: 'micPause:Pause' })).toBeUndefined()

  await press(ui, 'advanced:toggle')
  expect((await ui.find({ key: 'advanced:toggle' }))?.props.label).toBe('▾ Advanced')
  expect(await chosen(ui, 'micPause', ['Pause', 'Ignore'])).toBe('Pause')
  // Beside each, a few words on what it is about, whichever choice is in force; the README has the rest.
  const hints = async () => (await ui.findAll({ type: 'Text', text: /^(if an app listens|code, tables, links)$/ })).length
  expect(await hints()).toBe(2)
  await press(ui, 'micPause:Ignore')
  expect(await hints()).toBe(2)
  await press(ui, 'micPause:Pause')

  const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect(await chosen(panel, 'micPause', ['Pause', 'Ignore'])).toBe('Pause')
  await press(panel, 'advanced:toggle')
  expect(await panel.find({ key: 'micPause:Pause' })).toBeUndefined()
  expect(await ui.find({ key: 'micPause:Pause' })).toBeUndefined()
  await panel.unmount()
  await ui.unmount()
})

test('the settings are three groups that stand side by side where there is room; how a long reply shows is a terminal\'s alone', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  for (const surface of ['vscode', 'terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...reply(), surface })
    await press(ui, 'settings')
    await press(ui, 'advanced:toggle')
    // No width is compared: a row that wraps, of boxes all alike, which grow.
    const groups = await Promise.all(['reading', 'looks', 'advanced'].map(key => ui.find({ key: `group:${key}` })))
    if (surface === 'desktop') expect(groups).toEqual([undefined, undefined, undefined])
    else {
      expect((await ui.find({ key: 'groups' }))?.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' })
      for (const group of groups) expect(group?.props).toMatchObject({ width: groups[0]?.props.width, flexGrow: 1, flexShrink: 1 })
    }
    expect((await ui.find({ key: 'view:Window' })) !== undefined).toBe(surface === 'terminal')
    expect(await ui.find({ key: 'cues:Say' })).toBeDefined()
    await press(ui, 'advanced:toggle')
    await press(ui, 'settings')
    await ui.unmount()
  }
})

test('the Advanced banner has an arrow that turns as it opens: an icon in the editor and the desktop app, a character in a terminal', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  for (const surface of ['desktop', 'vscode', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...reply(), surface })
    const arrows = async () => [
      ...(await ui.findAll({ type: 'Svg' })).map(icon => String(icon.props.source)).flatMap(svg => ['chevron-right', 'chevron-down'].filter(name => svg === iconSvg(name as IconName, surface === 'vscode' ? { size: 10, viewBox: CHEVRON } : {}))),
      ...(await ui.findAll({ type: 'Text', text: /^[▸▾]$/ })).map(text => text.text),
    ]
    await press(ui, 'settings')
    expect(await arrows()).toEqual([surface !== 'terminal' ? 'chevron-right' : '▸'])
    await press(ui, 'advanced:toggle')
    expect(await arrows()).toEqual([surface !== 'terminal' ? 'chevron-down' : '▾'])
    expect(await ui.find({ key: 'micPause:Pause' })).toBeDefined()
    await press(ui, 'advanced:toggle')
    expect(await arrows()).toEqual([surface !== 'terminal' ? 'chevron-right' : '▸'])
    expect(await ui.find({ key: 'micPause:Pause' })).toBeUndefined()
    await press(ui, 'settings')
    await ui.unmount()
  }
})

test('in the editor no button lies over an icon or a colour, which it would hide under the mouse', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await press(ui, 'settings')
  const areas = ['previous', 'read', 'next', 'stop', 'settings', 'slower', 'faster', 'advanced:toggle', ...SWATCHES.map(word => `color:${word}`)]
  for (const key of areas) {
    expect(await ui.find({ key, type: 'Button' })).toBeUndefined()
    const area = await ui.find({ key, type: 'Markdown' })
    expect(area !== undefined && isClickArea(area)).toBe(true)
  }
  // Every other button says what it does in words of its own.
  for (const button of await ui.findAll({ type: 'Button' })) expect(button.text.trim() || String(button.props.label ?? '').trim()).not.toBe('')
  // One row high and cut off there: the underline of the link falls below.
  for (const word of SWATCHES) {
    const box = await ui.find({ key: `swatch:${word}` })
    expect([box?.props.height, box?.props.overflow, typeof box?.props.width]).toEqual([1, 'hidden', 'number'])
    // On one line the clear area is squeezed to the box's height, and the editor gives it a scrollbar.
    expect(box?.props.flexWrap !== 'nowrap' || box.props.alignItems === 'flex-start').toBe(true)
  }
  await press(ui, 'stop')
  await ui.unmount()
})

test('with the microphone ignored, picked while reading, the reading goes on; it is remembered', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.played).toEqual([heard(S1)])
  await press(ui, 'settings')
  await press(ui, 'advanced:toggle')
  await press(ui, 'micPause:Ignore')
  expect(await chosen(ui, 'micPause', ['Pause', 'Ignore'])).toBe('Ignore')
  // The sentence being said goes on: only what the voice does about the microphone changed.
  expect(host.played).toEqual([heard(S1)])
  expect(host.stops).toBe(0)

  host.setMic(true)
  await clock.advance(1000)
  expect(host.played).toEqual([heard(S1), heard(S2)])
  expect(await toggleShows(ui)).toBe('Pause')
  await press(ui, 'stop')
  host.setMic(false)

  // A later session starts with it as picked, and with the section folded again.
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  expect(await ui.find({ key: 'micPause:Ignore' })).toBeUndefined()
  await press(ui, 'restart')
  host.setMic(true)
  await clock.advance(1000)
  expect(host.played.at(-1)).toBe(heard(S2))

  // Picked back while the microphone is quiet, the next recording pauses it.
  host.setMic(false)
  await press(ui, 'settings')
  await press(ui, 'advanced:toggle')
  await press(ui, 'micPause:Pause')
  host.setMic(true)
  await clock.settle()
  expect(await toggleShows(ui)).toBe('Resume')
  await press(ui, 'stop')
  await ui.unmount()
})

test('picking what the microphone does never takes the voice back from another session', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { synthMs: 300 })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1400)
  await press(ui, 'settings')
  await press(ui, 'advanced:toggle')
  // Another session is heard while this one makes its sentence again, and has not learned of it yet.
  await press(ui, 'faster')
  host.takeOver()
  const claims = host.listed.length
  await press(ui, 'micPause:Ignore')
  await clock.advance(1000)
  expect(host.listed).toHaveLength(claims)
  expect(host.played).toHaveLength(2)
  expect(await toggleShows(ui)).toBe('Resume')
  expect(host.toasts).toEqual([])
  await press(ui, 'stop')
  await ui.unmount()
})

test('micPause off in /config: an answer is read automatically while a microphone records', { ...SLOW, options: { autoRead: true, chimeSound: 'off', micPause: false } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  host.setMic(true)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(10)
  expect(host.played).toEqual([heard(A1)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a message the person sends stops the reading, as speaking does', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)
  expect(host.played).toEqual([heard(S1), heard(S2)])

  await $.prompt.submit({ text: 'And what about the rest?', origin: { kind: 'composer' }, wait: false })
  await clock.settle()
  expect(await isStoppedPartWay(ui)).toBe(true)
  await clock.advance(5000)
  expect(host.played).toHaveLength(2)
  expect(host.listed.at(-1)).toBe('release')
  expect(host.toasts).toEqual([])
  await ui.unmount()
})

test('a message that is not the person\'s, as a background task\'s, leaves the reading be', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)

  await $.prompt.submit({ text: 'The build finished.', origin: { kind: 'task-notification' }, wait: false })
  await clock.advance(1000)
  expect(host.played).toEqual([heard(S1), heard(S2), heard(S3_SAID)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('the speed stepper restarts the sentence at the new speed, and it is remembered', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')

  // 1× → 1.1× → 1.2×: the sentence playing stops, and is said again at the speed reached.
  await press(ui, 'faster')
  await press(ui, 'faster')
  expect(await ui.find({ type: 'Text', text: '1.2×' })).toBeDefined()
  expect(host.stops).toBe(2)
  await clock.advance(300)
  expect(host.played.at(-1)).toBe(heard(S1, 1.2))
  expect(host.said).toContain('First sentence here. @1.2')
  expect(await litColour(ui, S1)).toBe(YELLOW)

  await press(ui, 'slower')
  expect(await ui.find({ type: 'Text', text: '1.1×' })).toBeDefined()

  // A reply read later, in a session started after, starts at the speed picked.
  await press(ui, 'stop')
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'read')
  expect(host.said[host.said.length - 3]).toBe('First sentence here. @1.1')
  await press(ui, 'stop')
  await ui.unmount()
})

test('clicks on the speed that follow each other cost one sentence, asked for 0.3 s after the last; none already made is waited for', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await press(ui, 'faster')
  expect([await ui.find({ type: 'Text', text: '1.1×' }), host.stops, await toggleShows(ui)]).toEqual([expect.anything(), 1, 'Loading'])
  await clock.advance(200)
  await press(ui, 'faster')
  await clock.advance(299)
  expect(host.played).toEqual([heard(S1)])
  await clock.advance(1)
  expect(host.played).toEqual([heard(S1), heard(S1, 1.2)])
  expect(host.said.filter(said => said.endsWith('@1.1'))).toEqual([])

  // Back to 1×, where this sentence was made before: by way of 1.1×, which costs nothing either.
  await press(ui, 'slower')
  await press(ui, 'slower')
  expect(host.played.at(-1)).toBe(heard(S1))
  expect(host.said.filter(said => said.endsWith('@1.1'))).toEqual([])
  await press(ui, 'stop')
  await ui.unmount()
})

test('the terminal steps through the speeds with − and +', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  await press(ui, 'read')
  expect(await ui.findAll({ type: 'Svg' })).toEqual([])
  expect((await ui.find({ key: 'next' }))?.props.label).toBe('next')
  expect(await ui.find({ type: 'Text', text: '1×' })).toBeDefined()

  await press(ui, 'faster')
  await press(ui, 'faster')
  expect(await ui.find({ type: 'Text', text: '1.2×' })).toBeDefined()
  await press(ui, 'slower')
  expect(await ui.find({ type: 'Text', text: '1.1×' })).toBeDefined()
  await press(ui, 'stop')
  await ui.unmount()
})

test('a speed kept from an earlier session applies, unless the configured speed changed', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { speed: { value: 1.5, configured: 1 } })
  const host = fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.said[0]).toBe('First sentence here. @1.5')
  await press(ui, 'stop')
  await ui.unmount()
})

test('a changed configured speed wins over the one kept', { ...SLOW, options: { speed: 1.2 } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { speed: { value: 1.5, configured: 1 } })
  const host = fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.said[0]).toBe('First sentence here. @1.2')
  await press(ui, 'stop')
  await ui.unmount()
})

test('a session start brings the installed voice up to date, then starts it', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: true })
  host.state.isUp = false
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await clock.settle()
  const steps = host.ran.map(([script, step]) => `${String(script).split('/').pop()} ${step}`)
  expect(steps).toEqual(['install.py --home', 'serve.py start'])
  expect(host.state.isUp).toBe(true)
})

test('only the reply being read shows the player', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const one = await $.ui.mount({ ...reply('msg-1'), surface: 'vscode' })
  const two = await $.ui.mount({ ...reply('msg-2', 'Another reply. It has two sentences.'), surface: 'vscode' })
  await press(one, 'read')
  expect(await one.find({ key: 'next' })).toBeDefined()
  expect(await two.find({ key: 'next' })).toBeUndefined()
  expect(await isIdle(two)).toBe(true)

  // Playing the other reply stops the first.
  await press(two, 'read')
  expect(await one.find({ key: 'next' })).toBeUndefined()
  expect(await litColour(two, 'Another reply.')).toBe(YELLOW)
  await press(two, 'stop')
  await one.unmount()
  await two.unmount()
})

test('with the voice not installed, the play button offers to install it, and reads once it is', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, {
    isInstalled: false,
    install: [
      { line: '{"step":"uv","text":"Fetching uv, which installs Python and its packages"}' },
      { line: 'something uv printed' },
      { line: '{"step":"model","text":"Downloading the voice model","percent":42,"done_mb":137,"total_mb":325}', ms: 1100 },
      { line: '{"step":"done","text":"The voice is installed"}', ms: 100 },
    ],
  })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.toasts).toEqual([])
  expect(await isIdle(ui)).toBe(true)
  expect(await ui.find({ type: 'Text', text: /needs the readalong voice, which runs on this computer/ })).toBeDefined()
  expect(host.played).toEqual([])

  await press(ui, 'install')
  const [command] = host.ran.filter(argv => argv[0] === 'sh')
  expect(command?.[1]).toMatch(/\/server\/bootstrap\.sh$/)
  expect(command?.slice(2, 5)).toEqual(['--progress', 'json', '--no-sentence'])
  expect(await ui.find({ type: 'Text', text: 'Installing the voice, step 1 of 4 (0:00)' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Fetching uv, which installs Python and its packages…' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Keep working meanwhile/ })).toBeDefined()
  await clock.advance(1100)
  expect(await ui.find({ type: 'Text', text: 'Downloading the voice model: 137 of 325 MB, 42%…' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Installing the voice, step 3 of 4 (0:01)' })).toBeDefined()

  // Installed, the reply it was offered under is read at once.
  await clock.advance(100)
  expect(host.toasts).toEqual(['The readalong voice is installed'])
  expect(await ui.find({ key: 'install' })).toBeUndefined()
  expect(host.played).toEqual([heard(S1)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('an install that stops says why, and can be tried again or put away', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, {
    isInstalled: false,
    install: [{ line: '{"step":"failed","error":"uv could not be fetched; install it yourself (https://docs.astral.sh/uv/), then run this again","code":"download-failed"}' }],
  })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await press(ui, 'install')
  expect(await ui.find({ type: 'Text', text: /^The voice could not be downloaded\. Check the connection/ })).toBeDefined()
  expect((await ui.find({ key: 'install' }))?.props.label).toBe('Try again')
  // Said in a toast too: a long install fails long after the press that began it.
  expect(host.toasts).toEqual(['The readalong voice was not installed. The voice could not be downloaded.'])
  await press(ui, 'dismiss')
  expect(await ui.find({ key: 'install' })).toBeUndefined()
  await ui.unmount()
})

test(
  "on Windows the voice is looked for in the plugin's data folder, and installed by PowerShell",
  SLOW,
  async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    const user = 'C:\\Users\\u'
    const host = fakeMachine(on, clock, { isInstalled: false, env: { OS: 'Windows_NT', USERPROFILE: user } })
    const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
    await press(ui, 'read')
    // On Linux the test engine makes a `C:\` path relative to the working folder; Windows reads it whole.
    expect(host.checked).toHaveLength(1)
    expect(host.checked[0]?.endsWith(`${user}\\.claude\\plugins\\data\\readalong-readalong\\server\\.venv\\Scripts\\python.exe`)).toBe(true)
    await press(ui, 'install')
    const command = host.ran.find(argv => argv[0] === 'powershell.exe')
    expect(command?.slice(0, 6)).toEqual(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'])
    expect(command?.[6]).toMatch(/bootstrap\.ps1$/)
    await press(ui, 'stop')
    await ui.unmount()
  },
)

test('with a speech server of your own, the service plays what it makes', { ...SLOW, options: { server: 'http://127.0.0.1:8880' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.upstreams[0]).toBe('http://127.0.0.1:8880')
  expect(host.played).toEqual([heard(S1)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('with a server of your own that is down, a box says so, and never its address', { ...SLOW, options: { startCommand: 'none', server: 'http://127.0.0.1:8880' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { upstreamDown: true })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(await ui.find({ type: 'Text', text: 'Your speech server does not answer. Start it, then press Try again.' })).toBeDefined()
  expect([host.toasts, await isIdle(ui)]).toEqual([[], true])
  await ui.unmount()
})

test('with the highlight off, the reply is drawn as with it on, only unmarked, the player under it', { ...SLOW, options: { highlight: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  // Drawn one way whatever the highlight, so turning it off or on moves nothing.
  expect(await ui.find({ type: 'Text', text: 'engine' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^First sentence here\. Second one follows!$/ })).toBeDefined()
  // Unmarked: the sentence is not a Text of its own.
  expect(await litColour(ui, S1)).toBeUndefined()
  expect(await ui.find({ key: 'next' })).toBeDefined()
  await press(ui, 'settings')
  await press(ui, 'highlight:Marker')
  expect(await litColour(ui, S1)).toBe(YELLOW)
  await press(ui, 'stop')
  await ui.unmount()
})

test('the player picked in /config is the one asked to play', { ...SLOW, options: { player: 'aplay' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.players).toEqual(['aplay'])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a player that fails stops the reading, and a box says so until one is heard', { ...SLOW, options: { player: 'paplay' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const broken: { failPlayer?: string } = { failPlayer: 'paplay' }
  const host = fakeMachine(on, clock, broken)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  const box = { type: 'Text', text: /^The sound could not be played\./ }
  expect(await ui.find(box)).toBeDefined()
  expect([host.toasts, await isIdle(ui)]).toEqual([[], true])
  // Tried again and failing again, it is there again; closed, it goes.
  await press(ui, 'trouble:mend')
  expect(await ui.find(box)).toBeDefined()
  await press(ui, 'trouble:close')
  expect(await ui.find(box)).toBeUndefined()
  // It also goes once a sentence is heard, however the reading was asked for.
  await press(ui, 'read')
  expect(await ui.find(box)).toBeDefined()
  delete broken.failPlayer
  await press(ui, 'read')
  await clock.advance(1500)
  await press(ui, 'stop')
  expect(await ui.find(box)).toBeUndefined()
  await ui.unmount()
})

const ANSWER = 'The answer is here. It has two sentences.'
const A1 = 'The answer is here.'

/** A main-loop turn that ended with `answer`, as the engine raises it. */
const answered = (answer: string) =>
  ({ answer, reason: 'answer', durationMs: 1000, isAborted: false, turnId: 'turn-1' }) as const

/** Which colour swatch is in force, in the editor: the one ringed in the text colour. */
async function chosenSwatch(ui: Drawing, words: string[]): Promise<string | undefined> {
  for (const word of words) if ((await ui.find({ key: `swatch:${word}` }))?.props.borderColor === 'text') return word
  return undefined
}

/** Which choice of a settings-menu row is in force: the one not drawn dim. */
async function chosen(ui: Drawing, row: string, words: string[]): Promise<string | undefined> {
  for (const word of words) {
    const button = await ui.find({ key: `${row}:${word}` })
    if (button !== undefined && button.props.dimColor !== true) return word
  }
  return undefined
}

test('the gear opens and closes the settings menu, under its own reply only', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  const other = await $.ui.mount({ ...reply('msg-2'), surface: 'vscode' })
  expect(await ui.find({ key: 'autoRead:Answers' })).toBeUndefined()

  await press(ui, 'settings')
  expect(await chosen(ui, 'autoRead', ['Answers', 'All', 'Off'])).toBe('Off')
  // The choice in force is labelled in Claude's orange.
  const off = await ui.findAll({ type: 'Text', text: 'Off' })
  expect(off.some(label => label.props.color === 'claude')).toBe(true)
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Off')
  expect(await chosen(ui, 'highlight', ['Marker', 'Underline', 'Off'])).toBe('Marker')
  expect(await chosenSwatch(ui, SWATCHES)).toBe('Yellow')
  expect(await chosen(ui, 'follow', ['Sentence', 'Word'])).toBe('Sentence')
  expect(await chosen(ui, 'voice', ['Heart', 'Emma', 'Michael'])).toBe('Heart')
  expect(await other.find({ key: 'autoRead:Answers' })).toBeUndefined()

  await press(ui, 'settings')
  expect(await ui.find({ key: 'autoRead:Answers' })).toBeUndefined()
  await other.unmount()
  await ui.unmount()
})

test('auto-read and the chime picked in the menu are remembered by a later session', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'autoRead:Answers')
  await press(ui, 'chime:Off')
  expect(await chosen(ui, 'autoRead', ['Answers', 'All', 'Off'])).toBe('Answers')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Off')

  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  // A new session starts with the menu closed and the picks kept.
  expect(await ui.find({ key: 'autoRead:Answers' })).toBeUndefined()
  await press(ui, 'settings')
  expect(await chosen(ui, 'autoRead', ['Answers', 'All', 'Off'])).toBe('Answers')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Off')
  await ui.unmount()
})

test('a highlight picked in the menu restyles the sentence being read at once', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(await litColour(ui, S1)).toBe(YELLOW)

  await press(ui, 'settings')
  await press(ui, 'color:Teal')
  expect(await litColour(ui, S1)).toBe('#43AA8B')
  await press(ui, 'highlight:Off')
  expect(await litColour(ui, S1)).toBeUndefined()
  await press(ui, 'stop')
  await ui.unmount()
})

test('following words, each word is lit as it is said, and the next sentence from its first', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock, { wordMs: 300 })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'follow:Word')
  await press(ui, 'read')
  expect(await litColour(ui, 'First')).toBe(YELLOW)
  expect(await litColour(ui, S1)).toBeUndefined()

  await clock.advance(300)
  expect(await litColour(ui, 'sentence')).toBe(YELLOW)
  expect(await litColour(ui, 'First')).toBeUndefined()
  // The full stop is not lit with its word.
  await clock.advance(300)
  expect(await litColour(ui, 'here')).toBe(YELLOW)

  // Each sentence plays for a second here; the next starts from its first word.
  await clock.advance(400)
  expect(await litColour(ui, 'Second')).toBe(YELLOW)
  // Back to sentences mid-sentence: the whole one is lit at once.
  await press(ui, 'follow:Sentence')
  expect(await litColour(ui, S2)).toBe(YELLOW)
  await press(ui, 'stop')
  await ui.unmount()
})

test('following words, a pause lights the first word of the sentence, where play starts again', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock, { wordMs: 300 })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'follow:Word')
  await press(ui, 'read')
  await clock.advance(600)
  expect(await litColour(ui, 'here')).toBe(YELLOW)

  await press(ui, 'read')
  expect(await toggleShows(ui)).toBe('Resume')
  expect(await litColour(ui, 'First')).toBe(YELLOW)
  await clock.advance(2000)
  expect(await litColour(ui, 'First')).toBe(YELLOW)
  await press(ui, 'stop')
  await ui.unmount()
})

test('a reading paused while the service stopped on its idle timer resumes, its sentence made again', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(200)
  await press(ui, 'read')
  expect(await toggleShows(ui)).toBe('Resume')

  host.idleStop()
  await press(ui, 'read')
  await clock.advance(500)
  expect(host.toasts).toEqual([])
  expect(host.played).toEqual([heard(S1), heard(S1)])
  expect(host.said.filter(said => said === `${S1} @1`).length).toBe(2)
  await clock.advance(1000)
  expect(host.played).toEqual([heard(S1), heard(S1), heard(S2)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a voice that stops in the middle of a reading is started again, and the reading goes on from that sentence; once for each', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  const starts = () => host.ran.filter(ran => ran[1] === 'start').length
  await press(ui, 'read')
  await clock.advance(1500)
  host.idleStop()
  await clock.settle()
  expect([starts(), host.played]).toEqual([1, [heard(S1), heard(S2), heard(S2)]])
  // It takes the voice from no one: another session may have been given it meanwhile.
  expect(host.listed).toEqual(['claim:take', 'claim:yield'])
  await clock.advance(1000)
  expect([host.played.at(-1), host.toasts]).toEqual([heard(S3_SAID), []])
  // The next sentence has a start of its own, and one only.
  host.idleStop()
  await clock.settle()
  expect([starts(), host.played.at(-1)]).toEqual([2, heard(S3_SAID)])
  host.idleStop()
  await clock.settle()
  expect([starts(), await ui.find({ type: 'Text', text: /^The voice does not answer\./ })]).toEqual([2, expect.anything()])
  await ui.unmount()
})

test('a voice that stops while a sentence is made is started again, and makes it', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { synthMs: 300 })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(100)
  host.idleStop()
  await clock.advance(600)
  expect([host.ran.filter(ran => ran[1] === 'start').length, host.played, host.toasts]).toEqual([1, [heard(S1)], []])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a voice started again for a reading gives way: a microphone that records by then holds it still', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { startMs: 3000 })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  host.idleStop()
  await clock.advance(1000)
  host.setMic(true)
  await clock.advance(5000)
  expect([await toggleShows(ui), host.played]).toEqual(['Resume', [heard(S1)]])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a voice stopped from /readalong, or removed, is not started again by the reading it cut off', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  const starts = () => host.ran.filter(ran => ran[1] === 'start').length
  await press(ui, 'read')
  await $.command.run({ command: 'readalong', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await clock.settle()
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await press(panel, 'panel:quit')
  await clock.advance(5000)
  expect([starts(), await toggleShows(ui), host.played]).toEqual([0, 'Resume', [heard(S1)]])
  // Play is the next press, which starts it.
  await press(ui, 'read')
  expect([starts(), host.played]).toEqual([1, [heard(S1), heard(S1)]])

  await clock.advance(60_000)
  await press(ui, 'read')
  host.state.isInstalled = false
  host.idleStop()
  await clock.settle()
  expect([starts(), (await ui.find({ key: 'install' }))?.props.label]).toEqual([1, 'Install the voice'])
  for (const drawn of [panel, ui]) await drawn.unmount()
})

test('one sentence that cannot be made is passed over, and asked for again by a step back; two in a row end the reading', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  const box = { type: 'Text', text: /^The voice could not say this sentence\./ }
  host.cannotSay.add(S2)
  await press(ui, 'read')
  await clock.advance(1000)
  expect([host.played, await ui.find(box), host.toasts]).toEqual([[heard(S1), heard(S3_SAID)], undefined, []])
  host.cannotSay.clear()
  await press(ui, 'previous')
  expect(host.played.at(-1)).toBe(heard(S2))
  await press(ui, 'stop')

  const before = host.played.length
  for (const said of [S1, S2]) host.cannotSay.add(said)
  await press(ui, 'restart')
  await clock.advance(1000)
  expect([host.played.length, await ui.find(box)]).toEqual([before, expect.anything()])
  await ui.unmount()
})

for (const [what, text, ahead] of [
  ['short sentences are made about 20 seconds ahead, as many as that takes', Array.from({ length: 30 }, (_, i) => `Step number ${i + 10} is done.`).join(' '), 14],
  ['long ones are made two ahead', Array.from({ length: 8 }, (_, i) => `Sentence ${i} ${'goes on and on '.repeat(9)}to its end.`).join(' '), 2],
] as const) {
  test(`so a busy computer does not silence the voice, ${what}`, SLOW, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    const host = fakeMachine(on, clock)
    const ui = await $.ui.mount({ ...reply('msg-1', text), surface: 'vscode' })
    await press(ui, 'read')
    await clock.settle()
    expect([host.played.length, host.said.length]).toEqual([1, 1 + ahead])
    await clock.advance(1000)
    expect([host.played.length, host.said.length]).toEqual([2, 2 + ahead])
    await press(ui, 'stop')
    await ui.unmount()
  })
}

test('following words with a voice that times none, the sentence is lit, and a toast says why', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { synthMs: 400 })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'follow:Word')
  await press(ui, 'read')
  // While the first sentence is made it is not yet known whether words are timed: the sentence.
  expect(await toggleShows(ui)).toBe('Loading')
  expect(await litColour(ui, S1)).toBe(YELLOW)
  await clock.advance(400)
  expect(await litColour(ui, S1)).toBe(YELLOW)
  expect(host.toasts).toEqual(['Highlighting by sentence: the readalong voice gave no word timings'])
  await clock.advance(1500)
  expect(await litColour(ui, S2)).toBe(YELLOW)
  // Said once, not for every sentence.
  expect(host.toasts).toHaveLength(1)
  await press(ui, 'stop')
  await ui.unmount()
})

/**
 * Whether the innermost Text that shows exactly `text` is drawn dim: undefined when no Text shows
 * it, false when one does undimmed.
 */
async function isDimText(ui: Drawing, text: string): Promise<boolean | undefined> {
  const props = await styleOfText(ui, text)
  return props === undefined ? undefined : props.dimColor === true
}

/** Whether any Text that shows `text`, alone or among other words, is drawn dim. */
async function isDimAnywhere(ui: Drawing, text: string): Promise<boolean> {
  const found = await ui.findAll({ type: 'Text', text: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
  return found.some(one => one.props.dimColor === true)
}

/** Whether each Markdown of the reading view is dim, in order: the text before the paragraph read, then after it. */
async function markdownDim(ui: Drawing): Promise<boolean[]> {
  return (await ui.findAll({ type: 'Markdown' })).filter(found => !isClickArea(found)).map(found => found.props.dimColor === true)
}

/** Picks Dim under Unread in the gear menu, and closes it. */
async function pickDim(ui: Pressable): Promise<void> {
  for (const key of ['settings', 'unread:Dim', 'settings']) await press(ui, key)
}

test('with Unread on Dim, the text not read yet is dim while a reply is read, and what is read stands out', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await pickDim(ui)
  await press(ui, 'read')
  // The first sentence is lit, the rest of its paragraph and every block after it dim.
  expect(await litColour(ui, S1)).toBe(YELLOW)
  expect(await isDimText(ui, S1)).toBe(false)
  expect(await isDimText(ui, ` ${S2}`)).toBe(true)
  expect(await markdownDim(ui)).toEqual([false])

  // On the next sentence, the one read is plain again, and nothing of its paragraph is ahead.
  await clock.advance(1000)
  expect(await litColour(ui, S2)).toBe(YELLOW)
  expect(await isDimText(ui, S2)).toBe(false)
  expect(await ui.find({ type: 'Text', text: /First sentence here\./ })).toBeDefined()
  expect(await isDimAnywhere(ui, S1)).toBe(false)

  // On the list item, the paragraph above is drawn plain; the code under it, never read, dim.
  await clock.advance(1000)
  expect(await litColour(ui, S3)).toBe(YELLOW)
  expect(await isDimAnywhere(ui, S2)).toBe(false)
  expect(await markdownDim(ui)).toEqual([false])

  // Going back makes what was ahead dim again: dim follows the place, not what was heard.
  await press(ui, 'previous')
  await press(ui, 'previous')
  expect(await isDimText(ui, ` ${S2}`)).toBe(true)
  expect(await markdownDim(ui)).toEqual([false])

  // Once the reading ends, the reply is the engine's own again, nothing dim.
  await press(ui, 'stop')
  expect(await isIdle(ui)).toBe(true)
  expect(await markdownDim(ui)).toEqual([])
  await ui.unmount()
})

test('the terminal dims the text not read yet too', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  await pickDim(ui)
  await press(ui, 'read')
  expect(await litColour(ui, S1)).toBe(YELLOW)
  expect(await isDimText(ui, ` ${S2}`)).toBe(true)
  expect(await markdownDim(ui)).toEqual([false])
  await press(ui, 'stop')
  await ui.unmount()
})

test('with Unread set to Plain in the menu, nothing is dim, at once and in a later session', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await pickDim(ui)
  await press(ui, 'read')
  await press(ui, 'settings')
  expect(await chosen(ui, 'unread', ['Dim', 'Plain'])).toBe('Dim')
  await press(ui, 'unread:Plain')
  expect(await isDimAnywhere(ui, S2)).toBe(false)
  expect(await markdownDim(ui)).toEqual([false])
  // The lit sentence keeps its mark: Plain changes only the text ahead.
  expect(await litColour(ui, S1)).toBe(YELLOW)

  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'settings')
  expect(await chosen(ui, 'unread', ['Dim', 'Plain'])).toBe('Plain')
  await ui.unmount()
})

test('unread plain from /config leaves the reply undimmed, with the highlight off too', { ...SLOW, options: { unread: 'plain', highlight: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(await litColour(ui, S1)).toBeUndefined()
  expect(await isDimAnywhere(ui, S2)).toBe(false)
  expect(await markdownDim(ui)).toEqual([false])
  await press(ui, 'stop')
  await ui.unmount()
})

test('following words, the words after the one being said are dim, and those said are not', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock, { wordMs: 300 })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await pickDim(ui)
  await press(ui, 'settings')
  await press(ui, 'follow:Word')
  await press(ui, 'read')
  expect(await litColour(ui, 'First')).toBe(YELLOW)
  expect(await isDimText(ui, ` sentence here. ${S2}`)).toBe(true)

  await clock.advance(300)
  expect(await litColour(ui, 'sentence')).toBe(YELLOW)
  expect(await isDimText(ui, 'sentence')).toBe(false)
  expect(await isDimText(ui, ` here. ${S2}`)).toBe(true)
  await press(ui, 'stop')
  await ui.unmount()
})

test('with the highlight off, the text ahead is still dim, so the place shows unmarked', { ...SLOW, options: { highlight: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(await litColour(ui, S1)).toBeUndefined()
  expect(await isDimText(ui, ` ${S2}`)).toBe(true)
  expect(await markdownDim(ui)).toEqual([false])
  await press(ui, 'stop')
  await ui.unmount()
})

test('following words is remembered by a later session', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'follow:Word')
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'settings')
  expect(await chosen(ui, 'follow', ['Sentence', 'Word'])).toBe('Word')
  await ui.unmount()
})

test('a voice picked with nothing being read says hello in it, and no reply shows a player', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'voice:Emma')
  const emma = 'My name is Emma and I will read for you.'
  expect(host.said).toEqual([`${emma} @1`])
  expect(host.voices).toEqual(['bf_emma'])
  expect(host.played).toEqual([heard(emma, 1, 'bf_emma')])
  expect(await chosen(ui, 'voice', ['Heart', 'Emma', 'Michael'])).toBe('Emma')
  expect(await ui.find({ key: 'next' })).toBeUndefined()

  // Another pick before the first is done: that one stops, the new one says hello.
  await press(ui, 'voice:Michael')
  expect(host.said).toEqual([`${emma} @1`, 'My name is Michael and I will read for you. @1'])
  expect(host.voices).toEqual(['bf_emma', 'am_michael'])
  await clock.advance(1000)

  // A reading started afterwards is in the voice picked.
  await press(ui, 'read')
  expect(host.voices.slice(2)).toEqual(['am_michael', 'am_michael', 'am_michael'])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a voice picked while reading says the current sentence again in it, and goes on in it', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)
  expect(host.played).toEqual([heard(S1), heard(S2)])

  await press(ui, 'settings')
  await press(ui, 'voice:Emma')
  // No hello in the middle of a reading: the sentence playing stops, and is heard in the new voice.
  expect(host.said).not.toContain('My name is Emma and I will read for you. @1')
  expect(host.stops).toBe(1)
  expect(await litColour(ui, S2)).toBe(YELLOW)
  expect(host.played.at(-1)).toBe(heard(S2, 1, 'bf_emma'))
  await clock.advance(1000)
  expect(host.played.at(-1)).toBe(heard(S3_SAID, 1, 'bf_emma'))
  await press(ui, 'stop')
  await ui.unmount()
})

test('a voice picked in the menu is remembered by a later session', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'voice:Michael')
  await clock.advance(1000)
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'settings')
  expect(await chosen(ui, 'voice', ['Heart', 'Emma', 'Michael'])).toBe('Michael')
  await press(ui, 'read')
  expect(host.voices.at(-1)).toBe('am_michael')
  await press(ui, 'stop')
  await ui.unmount()
})

/** The props of the innermost Text that shows exactly `text`. */
async function styleOfText(ui: Drawing, text: string): Promise<Record<string, unknown> | undefined> {
  const exact = new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
  const found = await ui.findAll({ type: 'Text', text: exact })
  return found[found.length - 1]?.props
}

test('the colour picked applies to the underline too', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await press(ui, 'settings')
  await press(ui, 'highlight:Underline')
  await press(ui, 'color:Blue')
  const line = async () => (await ui.findAll({ type: 'Text', text: S1 })).filter(found => found.props.underline === true).map(found => found.props)
  const [lit] = await line()
  expect(lit?.color).toBe('#277DA1')
  expect(lit?.backgroundColor).toBeUndefined()

  await press(ui, 'color:Orange')
  expect((await line())[0]?.color).toBe('#F8961E')
  await press(ui, 'stop')
  await ui.unmount()
})

test('in the editor each name and each of its choices sit in boxes of one height, at the middle: level whatever a button measures', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'advanced:toggle')
  const LEVEL = { flexDirection: 'column', justifyContent: 'center', minHeight: 1.5, flexShrink: 0 }
  const rows: Record<string, string[]> = {
    autoRead: ['Answers', 'All', 'Off'],
    chime: CHIMES,
    voice: ['Heart', 'Emma', 'Michael'],
    highlight: ['Marker', 'Underline', 'Off'],
    color: SWATCHES,
    follow: ['Sentence', 'Word'],
    unread: ['Dim', 'Plain'],
    alert: ['On', 'Off'],
    micPause: ['Pause', 'Ignore'],
    cues: ['Say', 'Silent'],
  }
  for (const [key, words] of Object.entries(rows)) {
    for (const word of words) expect((await ui.find({ key: `level:${key}:${word}` }))?.props).toMatchObject(LEVEL)
  }
  // The names: as many boxes of that height, ten columns wide, as there are rows.
  const names = (await ui.findAll({ type: 'Box' })).filter(box => box.props.width === 10 && box.props.minHeight === LEVEL.minHeight)
  expect(names.map(name => name.text)).toEqual(['Auto-read', 'Chime', 'Voice', 'Highlight', 'Colour', 'Follow', 'Unread', 'Alert', 'Microphone', 'Skipped', 'Own colour'])
  for (const name of names) expect(name.props).toMatchObject(LEVEL)
  await press(ui, 'settings')
  await ui.unmount()
})

test('each colour is a swatch of its colour alone, the one in force ringed and dotted', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await press(ui, 'settings')

  // Each swatch is its colour alone: the background of a rounded box, with a clear area to click.
  const box = await ui.find({ key: 'swatch:Blue' })
  expect(box?.props.backgroundColor).toBe('#277DA1')
  expect(box?.props.borderStyle).toBe('round')
  expect(box?.props.borderColor).toBe('#277DA1')
  expect(await ui.findAll({ type: 'Text', text: /^Blue$/ })).toEqual([])
  expect(await chosenSwatch(ui, SWATCHES)).toBe('Yellow')
  // A dot in every swatch, in its own colour but for the one in force, where it is readable.
  const dots = async () => (await ui.findAll({ type: 'Text', text: /^●$/ })).map(dot => dot.props.color)
  expect(await dots()).toEqual(['#F94144', '#F8961E', '#1B1B1B', '#90BE6D', '#43AA8B', '#277DA1'])

  // A dark swatch: the sentence marked in it with white text, the dot moved onto it.
  await press(ui, 'color:Blue')
  expect(await litColour(ui, S1)).toBe('#277DA1')
  expect((await styleOfText(ui, S1))?.color).toBe('#FFFFFF')
  expect(await chosenSwatch(ui, SWATCHES)).toBe('Blue')
  expect(await dots()).toEqual(['#F94144', '#F8961E', '#F9C74F', '#90BE6D', '#43AA8B', '#FFFFFF'])
  await press(ui, 'stop')
  await ui.unmount()
})

test('with the highlight off, a colour picked turns the marker on', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await press(ui, 'settings')
  await press(ui, 'highlight:Off')
  expect(await litColour(ui, S1)).toBeUndefined()
  await press(ui, 'color:Green')
  expect(await chosen(ui, 'highlight', ['Marker', 'Underline', 'Off'])).toBe('Marker')
  expect(await litColour(ui, S1)).toBe('#90BE6D')
  await press(ui, 'stop')
  await ui.unmount()
})

test('a custom #RGB colour from /config marks the sentence, offered as one more swatch', { ...SLOW, options: { highlightColor: 'custom', customColor: 'f0c' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(await litColour(ui, S1)).toBe('#FF00CC')
  await press(ui, 'settings')
  expect(await chosenSwatch(ui, [...SWATCHES, '#FF00CC'])).toBe('#FF00CC')
  // Another swatch picked, the configured colour stays on offer to go back to.
  await press(ui, 'color:Red')
  expect(await litColour(ui, S1)).toBe('#F94144')
  await press(ui, 'stop')
  await ui.unmount()
})

test('a colour from /config by name marks the sentence in its swatch', { ...SLOW, options: { highlightColor: 'teal' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(await litColour(ui, S1)).toBe('#43AA8B')
  await press(ui, 'settings')
  expect(await chosenSwatch(ui, SWATCHES)).toBe('Teal')
  expect(await ui.find({ key: 'color:#43AA8B' })).toBeUndefined()
  await press(ui, 'stop')
  await ui.unmount()
})

test('auto-read turned on in the menu reads the next answer, without the chime turned off there', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'autoRead:Answers')
  await press(ui, 'chime:Off')
  await $.turn.complete(answered(ANSWER))
  await clock.settle()
  expect(host.played).toEqual([heard(A1)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('with auto-read on, a finished answer is read from the block it is drawn in', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  // Drawing a reply starts nothing by itself, nor does a subagent's answer.
  expect(await isIdle(ui)).toBe(true)
  await $.turn.complete({ ...answered(ANSWER), agentId: 'agent-1' })
  expect(host.said).toEqual([])

  await $.turn.complete(answered(ANSWER))
  // The reading runs on after the turn's hook returns: let it get as far as it can.
  await clock.settle()
  // A soft chime first, while the first sentence is made; then the answer.
  expect(host.listed).toEqual(['claim:yield'])
  expect(host.played).toEqual(['rise'])
  expect(host.said[0]).toBe('The answer is here. @1')
  expect(await litColour(ui, A1)).toBe(YELLOW)
  await clock.advance(1000)
  expect(host.played[1]).toBe(heard(A1))

  // Once read through, nothing starts it again.
  await clock.advance(2000)
  expect(await isIdle(ui)).toBe(true)
  await clock.advance(2000)
  expect(host.played).toHaveLength(3)
  await ui.unmount()
})

test('with the chime turned off, auto-read starts with the answer itself', { ...SLOW, options: { autoRead: true, chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.settle()
  expect(host.played).toEqual([heard(A1)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('while another session is heard, an answer read automatically gives way: only its chime sounds', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { otherHeard: true })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  // Until the voice is asked for again, to tell of it (alert.test.tsx).
  await clock.advance(4900)
  expect(host.listed).toEqual(['claim:yield'])
  expect(host.played).toEqual(['rise (over)'])
  expect(host.said).toEqual([])
  expect(host.toasts).toEqual(['This answer is ready, and not read: another session is being read aloud'])
  expect(await isIdle(ui)).toBe(true)
  await ui.unmount()
})

test('while a microphone records, an answer read automatically is not read, and no chime sounds', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  host.setMic(true)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  // Until the voice is asked for again, to tell of it (alert.test.tsx).
  await clock.advance(4900)
  expect(host.listed).toEqual(['claim:yield'])
  expect(host.played).toEqual([])
  expect(host.said).toEqual([])
  expect(await isIdle(ui)).toBe(true)
  await ui.unmount()
})

for (const [autoRead, chimeSound] of [[true, 'rise'], [false, 'ripple']] as const) {
  test(`the line Claude Code writes for a turn with no words is no answer, with auto-read ${autoRead ? 'on' : 'off'}: not read, no chime, never the last answer`, { ...SLOW, options: { autoRead, chimeSound } }, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    const host = fakeMachine(on, clock)
    on('turn.complete', (_, e) => ({ text: e.answer }))
    await $.turn.complete(answered(ANSWER))
    await clock.advance(5000)
    const before = [...host.played]
    await $.turn.complete(answered('No response requested.'))
    await clock.advance(5000)
    expect(host.played).toEqual(before)
    const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
    await press(panel, 'panel:read')
    await clock.settle()
    expect(host.played.slice(before.length)).toEqual([heard(A1)])
    await panel.unmount()
  })
}

test('while another session is heard, with the chime off, an answer read automatically makes no sound', { ...SLOW, options: { autoRead: true, chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { otherHeard: true })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(5000)
  expect(host.played).toEqual([])
  expect(host.said).toEqual([])
  expect(await isIdle(ui)).toBe(true)
  await ui.unmount()
})

test('the play button reads even while another session is heard', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { otherHeard: true })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.listed).toEqual(['claim:take'])
  expect(host.played).toEqual([heard(S1)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a chime picked is heard at once, and is the one played before the next answer', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'chime:Chord')
  await clock.settle()
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Chord')
  await press(ui, 'chime:Ripple')
  await clock.settle()
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Ripple')
  // Pressed again, it is heard again; off makes no sound.
  await press(ui, 'chime:Ripple')
  await press(ui, 'chime:Off')
  await press(ui, 'chime:Ripple')
  await clock.settle()
  expect(host.played).toEqual(['chord (over)', 'ripple (over)', 'ripple (over)', 'ripple (over)'])
  // It takes no one's turn: the voice is never claimed for it.
  expect(host.listed).toEqual([])

  host.played.length = 0
  await $.turn.complete(answered(ANSWER))
  await clock.settle()
  expect(host.played).toEqual(['ripple'])
  await clock.advance(1000)
  expect(host.played).toEqual(['ripple', heard(A1)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a chime picked while a reply is read sounds over it, and the reading goes on', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await press(ui, 'settings')
  await press(ui, 'chime:Chord')
  await clock.settle()
  expect(host.played).toEqual([heard(S1), 'chord (over)'])
  expect(host.stops).toBe(0)
  await clock.advance(1000)
  expect(host.played).toEqual([heard(S1), 'chord (over)', heard(S2)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('of chimes picked while the voice starts, the last alone is heard; none where it is not installed', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false, startMs: 2000 })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'settings')
  const pressed = [press(ui, 'chime:Chord'), press(ui, 'chime:Ripple')]
  await clock.advance(3000)
  await Promise.all(pressed)
  await clock.settle()
  expect(host.played).toEqual(['ripple (over)'])

  host.idleStop()
  host.state.isInstalled = false
  await press(ui, 'chime:Chord')
  await clock.settle()
  expect(host.played).toEqual(['ripple (over)'])
  expect(host.toasts).toEqual([])
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Chord')
  // Why nothing was heard shows under the menu it was picked in.
  expect(await ui.find({ key: 'install' })).toBeDefined()
  await ui.unmount()
})

for (const surface of ['vscode', 'terminal'] as const) {
  test(`the chimes and Off are one row, in the menu and the panel (${surface})`, SLOW, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    fakeMachine(on, clock)
    const menu = await $.ui.mount({ ...reply(), surface })
    await press(menu, 'settings')
    const panel = await $.ui.mount({ ...PANEL, surface })
    for (const ui of [menu, panel]) {
      expect(await chosen(ui, 'chime', CHIMES)).toBe('Off')
      expect((await ui.find({ key: 'row:chime' }))?.text).toMatch(/Chime.*Rise.*Ripple.*Chord.*Off/s)
    }
    await press(panel, 'chime:Chord')
    // Picked in one, it shows in the other.
    expect(await chosen(menu, 'chime', CHIMES)).toBe('Chord')
    await panel.unmount()
    await menu.unmount()
  })
}

test('a chime turned off in /config before there were three stays off, until one is picked', { ...SLOW, options: { autoRead: true, chime: false } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'settings')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Off')
  await $.turn.complete(answered(ANSWER))
  await clock.settle()
  expect(host.played).toEqual([heard(A1)])
  await press(ui, 'stop')

  await press(ui, 'chime:Rise')
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'settings')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Rise')
  await ui.unmount()
})

test('a chime turned off in the menu before there were three stays off, unless one is set in /config', { ...SLOW, options: { autoRead: true, chimeSound: 'rise' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { chime: { value: false, configured: true } })
  fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'settings')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Off')
  await ui.unmount()
})

test('a chime set in /config is used over one turned off before there were three', { ...SLOW, options: { chimeSound: 'chord', chime: false } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { chime: { value: false, configured: true } })
  fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'settings')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Chord')
  await ui.unmount()
})

test('auto-read and the chime turned off in the menu apply to the next answer', { ...SLOW, options: { autoRead: true, chimeSound: 'rise' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'chime:Off')
  await $.turn.complete(answered(ANSWER))
  await clock.settle()
  expect(host.played).toEqual([heard(A1)])
  await press(ui, 'stop')
  await press(ui, 'autoRead:Off')
  host.played.length = 0
  host.said.length = 0
  await $.turn.complete(answered(ANSWER))
  await clock.settle()
  expect(host.said).toEqual([])
  await ui.unmount()
})

test('with auto-read and the chime both off, a finished answer makes no sound', { ...SLOW, options: { autoRead: false, chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(5000)
  expect([host.said, host.played, host.listed]).toEqual([[], [], []])
  expect(await isIdle(ui)).toBe(true)
  await ui.unmount()
})

test('auto-read and the chime are two switches: each of the four ways they stand, picked in the menu', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await press(ui, 'settings')
  const A2 = 'It has two sentences.'
  for (const [autoRead, chime, sounds] of [
    ['Off', 'Off', []],
    ['Off', 'Chord', ['chord (over)']],
    ['Answers', 'Off', [heard(A1), heard(A2)]],
    ['Answers', 'Chord', ['chord', heard(A1), heard(A2)]],
    ['Off', 'Chord', ['chord (over)']],
  ] as const) {
    await press(ui, `autoRead:${autoRead}`)
    await press(ui, `chime:${chime}`)
    // One changes nothing of the other.
    expect([await chosen(ui, 'autoRead', ['Answers', 'All', 'Off']), await chosen(ui, 'chime', CHIMES)]).toEqual([autoRead, chime])
    await clock.advance(1000)
    host.played.length = 0
    // A subagent's answer is not Claude's to the person.
    await $.turn.complete({ ...answered(ANSWER), agentId: 'agent-1' })
    await $.turn.complete(answered(ANSWER))
    await clock.advance(5000)
    expect([autoRead, chime, host.played, host.toasts]).toEqual([autoRead, chime, [...sounds], []])
  }
  await ui.unmount()
})

test('with auto-read off, the chime sounds over a reading, here or in another session, and leaves it be', { ...SLOW, options: { chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await $.turn.complete(answered(ANSWER))
  await clock.advance(5000)
  expect(host.played).toEqual([heard(S1), 'ripple (over)', heard(S2), heard(S3_SAID)])
  host.takeOver()
  await $.turn.complete(answered(ANSWER))
  await clock.advance(5000)
  expect(host.played.slice(4)).toEqual(['ripple (over)'])
  await ui.unmount()
})

test('with auto-read off, an answer being read already, played by hand, is not chimed', { ...SLOW, options: { chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await $.turn.complete(answered(TEXT))
  await clock.advance(5000)
  expect(host.played).toEqual([heard(S1), heard(S2), heard(S3_SAID)])
  await ui.unmount()
})

for (const [micPause, sounds] of [[true, []], [false, ['ripple (over)']]] as const) {
  test(`with auto-read off, while a microphone records, the chime is ${micPause ? 'silent' : 'heard if the microphone is ignored'}`, { ...SLOW, options: { micPause, chimeSound: 'ripple' } }, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    const host = fakeMachine(on, clock)
    host.setMic(true)
    on('turn.complete', (_, e) => ({ text: e.answer }))
    await $.turn.complete(answered(ANSWER))
    await clock.advance(5000)
    expect(host.played).toEqual([...sounds])
  })
}

test('with the voice not installed and auto-read off, a chime that cannot ring offers the install, once in the session', { ...SLOW, options: { chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isInstalled: false })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(5000)
  expect([host.played, host.toasts]).toEqual([[], []])
  expect((await ui.find({ key: 'install' }))?.props.label).toBe('Install the voice')
  await press(ui, 'dismiss')
  await $.turn.complete(answered(ANSWER))
  await clock.advance(5000)
  expect(await isIdle(ui)).toBe(true)
  await ui.unmount()
})

const FRENCH = "J'ai modifié la boucle pour qu'elle attende le clip avant de jouer le suivant. Les tests passent et le lecteur est plus stable avec cette version."

const SPANISH = 'He cambiado el bucle para que espere el clip antes de reproducir el siguiente. Las pruebas pasan y el lector es más estable con esta versión.'

test('a French reply is read in the French voice, as French', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply('msg-fr', FRENCH), surface: 'vscode' })
  await press(ui, 'read')
  expect(await ui.find({ key: 'notice:read' })).toBeUndefined()
  expect(host.said[0]).toMatch(/^J'ai modifié/)
  expect(host.voices).toEqual(['ff_siwis', 'ff_siwis'])
  expect(host.langs).toEqual(['fr', 'fr'])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a reply that changes language is read sentence by sentence in the voice of each', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const mixed = `Here is the note you asked for, and it is in French.\n\n${FRENCH}\n\nThat is all that was changed in this file.`
  const ui = await $.ui.mount({ ...reply('msg-mixed', mixed), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)
  await clock.advance(1000)
  await clock.advance(1000)
  expect(host.voices).toEqual(['af_heart', 'ff_siwis', 'ff_siwis', 'af_heart'])
  expect(host.langs).toEqual(['en', 'fr', 'fr', 'en'])
  await press(ui, 'stop')
  await ui.unmount()
})

const JAPANESE = 'ループを変更して、次のクリップを再生する前に待つようにしました。テストは通ります。'

test('a Spanish reply is read in a Spanish voice of the kind picked for English', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply('msg-es', SPANISH), surface: 'vscode' })
  await press(ui, 'read')
  expect(await ui.find({ key: 'notice:close' })).toBeUndefined()
  expect(host.said[0]).toMatch(/^He cambiado/)
  expect(host.voices).toEqual(['ef_dora', 'ef_dora'])
  expect(host.langs).toEqual(['es', 'es'])
  await press(ui, 'stop')
  // Michael picked: a man's voice for Spanish too.
  await press(ui, 'settings')
  await press(ui, 'voice:Michael')
  await clock.advance(1000)
  const before = host.voices.length
  await press(ui, 'read')
  expect(host.voices.slice(before)).toEqual(['em_alex', 'em_alex'])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a German reply, which Kokoro has no voice for, is read by the voice picked with German sounds', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const german = 'Ich habe die Schleife geändert, damit sie auf den Clip wartet. Die Tests sind jetzt grün und der Player ist mit dieser Version auch stabiler.'
  const ui = await $.ui.mount({ ...reply('msg-de', german), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.voices).toEqual(['af_heart', 'af_heart'])
  expect(host.langs).toEqual(['de', 'de'])
  await press(ui, 'stop')
  await ui.unmount()
})

test('an equation and a code name in a French sentence are named as English words', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const text = "Si $x^2 = 4$, alors la fonction `settingsNow` renvoie la valeur que nous avons choisie pour le lecteur."
  const ui = await $.ui.mount({ ...reply('msg-eq', text), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.said[0]).toBe('Si x squared equals 4, alors la fonction settingsNow renvoie la valeur que nous avons choisie pour le lecteur. @1')
  expect(host.langs[0]).toBe('fr')
  expect(host.english[0]).toEqual([[1, 5], [8, 9]])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a reply in a language with no voice is not read, and says why', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply('msg-ja', JAPANESE), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.said).toEqual([])
  expect((await ui.find({ type: 'Text', text: /looks Japanese/ }))?.text).toContain('no voice for it yet')
  // Nothing of it can be read: no button offers to.
  expect(await ui.find({ key: 'notice:read' })).toBeUndefined()
  await press(ui, 'notice:close')
  expect(await ui.find({ type: 'Text', text: /looks Japanese/ })).toBeUndefined()
  await ui.unmount()
})

test('a reply mostly in a language with no voice offers to read the rest, and leaves the other sentences out', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply('msg-ja', `${JAPANESE}\n\nThat is the Japanese note you asked for.`), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.said).toEqual([])
  await press(ui, 'notice:read')
  expect(host.said).toEqual(['That is the Japanese note you asked for. @1'])
  await press(ui, 'stop')
  await ui.unmount()
})

test('with auto-read on, an answer in a language with no voice is not read: its chime is heard, and a toast says why', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-ja', JAPANESE), surface: 'vscode' })
  await $.turn.complete(answered(JAPANESE))
  await clock.settle()
  expect(host.said).toEqual([])
  expect(host.played).toEqual(['rise (over)'])
  expect(host.toasts.some(text => /looks Japanese/.test(text))).toBe(true)
  await ui.unmount()
  // So is that of one that is only code: it is ready all the same.
  await $.turn.complete(answered('```\nls -la\n```'))
  await clock.settle()
  expect([host.said, host.played]).toEqual([[], ['rise (over)', 'rise (over)']])
})

test('a speech server of your own reads in the voice named: a French reply asks first', { ...SLOW, options: { server: 'http://127.0.0.1:8880' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply('msg-fr', FRENCH), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.said).toEqual([])
  expect((await ui.find({ type: 'Text', text: /looks French/ }))?.text).toContain('the voice you named')
  await press(ui, 'notice:read')
  expect(host.voices[0]).toBe('af_heart')
  expect(host.langs[0]).toBe('')
  await press(ui, 'stop')
  await ui.unmount()
})

const PANEL = {
  plugin: 'readalong',
  component: 'Pane',
  requestId: 'readalong',
  props: { title: 'readalong', isFocused: true, bodyColumns: 100, placement: 'inline', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('/readalong reads the last answer by keyboard, and shows the sentence being read', { ...SLOW, options: { chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const shown = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'terminal' })
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  // The reply on screen is the last answer until one finishes in this session, as in a resumed one.
  expect(await panel.find({ key: 'panel:read' })).toBeDefined()

  await $.turn.complete(answered(ANSWER))
  await press(panel, 'panel:read')
  expect(host.played).toEqual([heard(A1)])
  expect(await panel.find({ type: 'Text', text: A1 })).toBeDefined()
  // The reply it came from is lit, as with its own play button.
  expect(await litColour(shown, A1)).toBe(YELLOW)

  await press(panel, 'panel:stop')
  expect(await panel.find({ key: 'panel:read' })).toBeDefined()
  await panel.unmount()
  await shown.unmount()
})

test('/readalong shows the sentence as the reply has it, not as it is spelled for the voice', { ...SLOW, options: { chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await $.turn.complete(answered('Use the `tests/run.ts` file with kubectl.'))
  await press(panel, 'panel:read')
  expect(host.played).toEqual([heard('Uze the run dot ts file with cube-control.')])
  expect(await panel.find({ type: 'Text', text: 'Use the tests/run.ts file with kubectl.' })).toBeDefined()
  await panel.unmount()
})

test('/readalong offers the voices by name, and takes a colour by its hex code', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  expect(await panel.find({ key: 'voice:Emma' })).toBeDefined()

  // The code is for the few: under Advanced.
  expect(await panel.find({ key: 'custom-color' })).toBeUndefined()
  await press(panel, 'advanced:toggle')
  await panel.input({ key: 'custom-color', text: '#ffb3c7' })
  expect(await panel.find({ key: 'color:#FFB3C7' })).toBeDefined()
  expect(await chosen(panel, 'color', [...SWATCHES, '#FFB3C7'])).toBe('#FFB3C7')

  await panel.input({ key: 'custom-color', text: 'pink' })
  expect(host.toasts.some(text => /"pink" is not a colour/.test(text))).toBe(true)
  await panel.unmount()
})

test('the gear menu takes a colour by its code too; in a terminal, where a field under a reply has no keys, its button opens the panel on the field', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const opened: string[] = []
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'settings')
  await press(ui, 'advanced:toggle')
  await ui.input({ key: 'custom-color', text: '#ffb3c7' })
  expect(await chosenSwatch(ui, [...SWATCHES, '#FFB3C7'])).toBe('#FFB3C7')
  await ui.input({ key: 'custom-color', text: 'pink' })
  expect(host.toasts.some(text => /"pink" is not a colour/.test(text))).toBe(true)
  await ui.unmount()

  const shown = await $.ui.mount({ ...reply(), surface: 'terminal' })
  expect(await shown.find({ key: 'custom-color' })).toBeUndefined()
  await press(shown, 'custom:open')
  expect(opened).toEqual(['readalong'])
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  expect((await panel.find({ key: 'custom-color' }))?.props).toMatchObject({ autoFocus: true, placeholder: 'Click, then #FFB3C7' })
  // Opened by its command, the panel starts at its top.
  await $.command.run({ command: 'readalong', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 100 } })
  await clock.settle()
  expect((await panel.find({ key: 'custom-color' }))?.props.autoFocus).toBeUndefined()
  await panel.unmount()
  await shown.unmount()
})

test('/readalong typed while Claude works opens then, not once the turn has ended', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const registered: unknown[] = []
  on('command.register', (_, e) => {
    registered.push(e)
    return { value: { command: e.name } }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(registered).toEqual([expect.objectContaining({ name: 'readalong', immediate: true })])
})

test('/readalong says what the voice is doing, and stops it on request', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.command.run({ command: 'readalong', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await clock.settle()
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  expect(await panel.find({ type: 'Text', text: /^Voice running for .*, used by / })).toBeDefined()

  await press(panel, 'panel:quit')
  expect(host.ran.some(argv => argv.includes('stop'))).toBe(true)
  await panel.unmount()
})

test('in a terminal, nothing is drawn above the prompt; the player names its shortcut', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const shown = await $.ui.mount({ ...reply(), surface: 'terminal' })
  const band = await $.ui.mount({
    plugin: 'readalong',
    component: 'AbovePrompt',
    requestId: 'above-prompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
    surface: 'terminal',
  })
  await press(shown, 'read')
  // The reply itself is where the reading is shown, as in the editor: nothing under it repeats it.
  expect(await band.find({ type: 'Text', text: 'engine' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: S1 })).toBeUndefined()
  expect(await shown.find({ type: 'Text', text: 'ctrl+space to pause' })).toBeDefined()
  await press(shown, 'read')
  expect(await shown.find({ type: 'Text', text: 'ctrl+space to play' })).toBeDefined()
  await press(shown, 'stop')
  await band.unmount()
  await shown.unmount()
})

test('the editor, which hands a plugin no keys, shows no shortcut', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(await ui.find({ type: 'Text', text: /ctrl/ })).toBeUndefined()
  await press(ui, 'stop')
  await ui.unmount()
})

test('in the terminal of VS Code, which keeps ctrl+space, the player names the other shortcut', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock, { env: { HOME, TERM_PROGRAM: 'vscode' } })
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  await press(ui, 'read')
  expect(await ui.find({ type: 'Text', text: 'ctrl+x l to pause' })).toBeDefined()
  await press(ui, 'stop')
  await ui.unmount()
})

test('/readalong says whether clicks reach it: not in the classic layout, which names the switch', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const KEYS = /^Tab or the arrows move/
  const CLICKS = /^Click a button, or use the keys/
  const SWITCH = /Type \/tui fullscreen to switch/

  const classic = await $.ui.mount({ ...PANEL, surface: 'terminal', viewport: { columns: 100, rows: 40, isFullscreen: false } })
  expect(await classic.find({ type: 'Text', text: KEYS })).toBeDefined()
  expect(await classic.find({ type: 'Text', text: SWITCH })).toBeDefined()
  await classic.unmount()

  const fullscreen = await $.ui.mount({
    ...PANEL,
    props: { ...PANEL.props, placement: 'dock' },
    surface: 'terminal',
    viewport: { columns: 200, rows: 40, isFullscreen: true },
  })
  expect(await fullscreen.find({ type: 'Text', text: CLICKS })).toBeDefined()
  expect(await fullscreen.find({ type: 'Text', text: SWITCH })).toBeUndefined()
  await fullscreen.unmount()

  // The editor always takes clicks, and its buttons look like buttons: nothing says so.
  const editor = await $.ui.mount({ ...PANEL, surface: 'vscode' })
  expect(await editor.find({ type: 'Text', text: CLICKS })).toBeUndefined()
  expect(await editor.find({ type: 'Text', text: SWITCH })).toBeUndefined()
  await editor.unmount()
})

test('/readalong asks for room for the classic layout\'s extra lines', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const asked: number[] = []
  on('ui.open', (_, e) => {
    asked.push(e.rows ?? 0)
    return { value: { isPlaced: true } }
  })
  await $.command.run({ command: 'readalong', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 200 } })
  await $.command.run({ command: 'readalong', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 200 } })
  await clock.settle()
  expect(asked).toEqual([24, 27])
})

test('when a reading ends by itself, the panel lets it go', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const shown = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'terminal' })
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await $.turn.complete(answered(ANSWER))
  await press(panel, 'panel:read')
  expect(await panel.find({ key: 'panel:stop' })).toBeDefined()
  await clock.advance(1000)
  await clock.advance(1000)
  await clock.settle()
  expect(await panel.find({ key: 'panel:read' })).toBeDefined()
  expect(await panel.find({ key: 'panel:stop' })).toBeUndefined()
  await panel.unmount()
  await shown.unmount()
})

test('a message the person sends closes the panel, but /readalong itself leaves the reading be', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const closed: string[] = []
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('ui.close', (_, e) => {
    closed.push(e.id)
    return { value: undefined }
  })
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  await press(ui, 'read')
  await $.prompt.submit({ text: '/readalong', origin: { kind: 'composer' }, wait: false })
  await clock.settle()
  expect(closed).toEqual([])
  expect(host.listed).toEqual(['claim:take'])

  await $.prompt.submit({ text: 'Thanks, next question.', origin: { kind: 'composer' }, wait: false })
  await clock.settle()
  expect(closed).toEqual(['readalong'])
  expect(await ui.find({ key: 'next' })).toBeUndefined()
  await ui.unmount()
})

test('a lone letter goes to Claude in a terminal too, whatever was picked when it worked the player; the shortcut is told once', { ...SLOW, options: { chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  // As kept up to 0.3.0 by someone who had turned the letters off, then on again.
  mock.store(on, { letters: { value: true, configured: true } })
  const host = fakeMachine(on, clock)
  const sent = takesMessages(on)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const shown = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'terminal' })
  const send = async (text: string) => {
    expect((await $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false })).drop).toBeUndefined()
    await clock.settle()
  }
  // Never one of the player's where nothing was read: nothing to tell.
  await send('p')
  expect(host.toasts).toEqual([])

  await $.turn.complete(answered(ANSWER))
  await press(shown, 'read')
  await send('b')
  expect(host.toasts).toEqual(['Use ctrl+space: letters go to Claude'])
  // It ends the reading, as any message does.
  expect(host.listed.at(-1)).toBe('release')
  await send('r')
  expect(sent).toEqual(['p', 'b', 'r'])
  expect(host.played).toEqual([heard(A1)])
  expect(host.toasts).toHaveLength(1)
  await shown.unmount()
})

test('where no terminal draws the session, a lone letter is a message like any other', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { surfaces: ['vscode'] })
  const sent: string[] = []
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const shown = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  expect((await $.prompt.submit({ text: 'r', origin: { kind: 'composer' }, wait: false })).drop).toBeUndefined()
  await clock.settle()
  expect(host.played).toEqual([])

  // It ends the reading, as any message of the person's does, rather than going on a sentence.
  await press(shown, 'read')
  expect(host.played).toEqual([heard(A1)])
  expect((await $.prompt.submit({ text: 'n', origin: { kind: 'composer' }, wait: false })).drop).toBeUndefined()
  await clock.settle()
  expect(sent).toEqual(['r', 'n'])
  expect(host.played).toEqual([heard(A1)])
  expect(host.listed.at(-1)).toBe('release')
  await shown.unmount()
})

// The reading window: a reply too tall to read without scrolling is read in a window of fixed
// height that moves on with the reading.

/** Paragraph `n` of a long reply: one sentence. */
const para = (n: number) => `Paragraph ${n} has one sentence of text in it.`
const TALL = Array.from({ length: 12 }, (_, i) => para(i + 1)).join('\n\n')
const WIDE = { columns: 80, rows: 40 }

/** The window's box of text, when the reply is drawn in one: eight lines, what overflows cut away. */
async function windowBox(ui: Drawing) {
  return (await ui.findAll({ type: 'Box' })).find(found => found.props.height === 8 && found.props.overflow === 'hidden')
}

/** The arrows the window shows, top to bottom: `▲` for text hidden above it, `▼` for text left below. */
async function arrows(ui: Drawing): Promise<string> {
  return (await ui.findAll({ type: 'Text', text: /^[▲▼]$/ })).map(found => found.text).join('')
}

/** Whether any Markdown or Text drawn shows `text`. */
async function shows(ui: Drawing, text: string): Promise<boolean> {
  const markdown = (await ui.findAll({ type: 'Markdown' })).some(found => String(found.props.text).includes(text))
  return markdown || (await ui.find({ type: 'Text', text: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })) !== undefined
}

test('a long reply is read in a window of ten lines that moves on with the reading', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply('msg-1', TALL), surface: 'vscode', viewport: WIDE })
  await press(ui, 'read')
  expect(await windowBox(ui)).toBeDefined()
  expect(await litColour(ui, para(1))).toBe(YELLOW)
  // At the top of the reply, an arrow below says there is more below, and none says anything is above.
  expect(await arrows(ui)).toBe('▼')

  // Seven sentences on, the first paragraphs have left at the top: arrows above and below.
  for (let i = 0; i < 7; i += 1) await press(ui, 'next')
  expect(await litColour(ui, para(8))).toBe(YELLOW)
  expect(await arrows(ui)).toBe('▲▼')
  expect(await shows(ui, para(1))).toBe(false)
  // What follows is still there, below, dim.
  expect(await shows(ui, para(9))).toBe(true)

  // At the last paragraph the window shows the reply's end: the arrow above alone.
  for (let i = 0; i < 4; i += 1) await press(ui, 'next')
  expect(await litColour(ui, para(12))).toBe(YELLOW)
  expect(await arrows(ui)).toBe('▲')

  // Going back brings the first paragraphs back, by the same rule.
  for (let i = 0; i < 11; i += 1) await press(ui, 'previous')
  expect(await arrows(ui)).toBe('▼')
  expect(await shows(ui, para(1))).toBe(true)

  // Stopped, the reply is the engine's own again, whole.
  await press(ui, 'stop')
  expect(await isIdle(ui)).toBe(true)
  expect(await windowBox(ui)).toBeUndefined()
  await ui.unmount()
})

test('the player switches a long reply to the whole reply and back, keeping the place, and remembers it', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const ui = await $.ui.mount({ ...reply('msg-1', TALL), surface: 'vscode', viewport: WIDE })
  await press(ui, 'read')
  for (let i = 0; i < 7; i += 1) await press(ui, 'next')
  expect(await icons(ui)).toContain('Show the whole reply')

  await press(ui, 'view')
  expect(await windowBox(ui)).toBeUndefined()
  expect(await shows(ui, para(1))).toBe(true)
  expect(await litColour(ui, para(8))).toBe(YELLOW)
  expect(await icons(ui)).toContain('Show the reading window')
  // The reading went on where it was: nothing was said again.
  expect(host.played.filter(said => said.startsWith('Paragraph 8'))).toHaveLength(1)

  await press(ui, 'view')
  expect(await windowBox(ui)).toBeDefined()
  await press(ui, 'view')
  await press(ui, 'stop')

  // A later session reads long replies whole, as last switched.
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'read')
  expect(await windowBox(ui)).toBeUndefined()
  expect(await icons(ui)).toContain('Show the reading window')
  // The switch is the player's alone: the gear menu has no row for it.
  await press(ui, 'settings')
  expect(await ui.find({ key: 'view:Window' })).toBeUndefined()
  expect(await ui.find({ key: 'view:Whole' })).toBeUndefined()
  await press(ui, 'settings')
  await press(ui, 'stop')
  await ui.unmount()
})

test('a reply short enough to read without scrolling is drawn whole, with no switch', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode', viewport: WIDE })
  await press(ui, 'read')
  expect(await windowBox(ui)).toBeUndefined()
  expect(await ui.find({ key: 'view' })).toBeUndefined()
  await press(ui, 'stop')
  await ui.unmount()
})

test('in a terminal, the window has the same rule, a word to switch it, and a setting for the keyboard', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const ui = await $.ui.mount({ ...reply('msg-1', TALL), surface: 'terminal', viewport: WIDE })
  await press(ui, 'read')
  expect(await windowBox(ui)).toBeDefined()
  expect((await ui.find({ key: 'view' }))?.props.label).toBe('whole')

  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await press(panel, 'advanced:toggle')
  expect(await chosen(panel, 'view', ['Window', 'Whole'])).toBe('Window')
  await press(panel, 'view:Whole')
  await press(panel, 'advanced:toggle')
  await panel.unmount()
  expect(await windowBox(ui)).toBeUndefined()
  expect((await ui.find({ key: 'view' }))?.props.label).toBe('window')
  await press(ui, 'stop')
  await ui.unmount()
})

// When the voice starts, and what a finished answer does whatever the order things happen in.

const LONG = 'This answer is long enough that its first hundred and sixty characters are already drawn while the model is still writing the rest of it. Then it goes on for a while longer. And it ends here.'
const B1 = 'A second answer.'
const SECOND = `${B1} Short too.`

test('an answer that ends before its block is drawn is read at once, and its block shows the player once drawn', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  await $.turn.complete(answered(ANSWER))
  await clock.advance(100)
  expect(host.played).toEqual(['rise'])
  // The editor draws the answer now: its block takes the reading over, lit and with its player.
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await clock.advance(1000)
  expect(host.played).toEqual(['rise', heard(A1)])
  expect(await litColour(ui, A1)).toBe(YELLOW)
  expect(await toggleShows(ui)).toBe('Pause')
  // Its controls work the reading: pause, then resume.
  await press(ui, 'read')
  expect(await toggleShows(ui)).toBe('Resume')
  await press(ui, 'read')
  expect(await toggleShows(ui)).toBe('Pause')
  await press(ui, 'stop')
  expect(await isIdle(ui)).toBe(true)
  await ui.unmount()
})

test('a short answer last drawn mid-sentence is read when the turn ends', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', 'The answer is here. It has'), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(1000)
  expect(host.played).toEqual(['rise', heard(A1)])
  await ui.unmount()
})

test('a long answer drawn while it was written is read in its block', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', LONG.slice(0, 170)), surface: 'vscode' })
  await $.turn.complete(answered(LONG))
  await clock.advance(1000)
  expect(host.played[0]).toBe('rise')
  expect(host.said).toHaveLength(3)
  expect(await toggleShows(ui)).toBe('Pause')
  await press(ui, 'stop')
  await ui.unmount()
})

test('an answer that ends while the voice is stopped starts it, shows it loading, then chimes and reads', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false, startMs: 3000 })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(1500)
  expect(await toggleShows(ui)).toBe('Loading')
  expect(await ui.find({ type: 'Text', text: 'Starting the voice…' })).toBeDefined()
  expect(host.played).toEqual([])
  await clock.advance(1600)
  expect(host.ran.filter(([, step]) => step === 'start')).toHaveLength(1)
  expect(host.played).toEqual(['rise'])
  await clock.advance(1000)
  expect(host.played).toEqual(['rise', heard(A1)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('with the voice not installed, an answer read automatically offers the install under it', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isInstalled: false })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(2000)
  expect(host.toasts).toEqual([])
  expect(host.played).toEqual([])
  expect(await ui.find({ type: 'Text', text: /needs the readalong voice, which runs on this computer/ })).toBeDefined()
  await ui.unmount()
})

test('a message sent while the voice starts for an answer means it is not read', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false, startMs: 3000 })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(1000)
  await $.prompt.submit({ text: 'Actually, do something else.', origin: { kind: 'composer' }, wait: false })
  await clock.advance(5000)
  expect(host.played).toEqual([])
  expect(host.listed).toEqual([])
  expect(await isIdle(ui)).toBe(true)
  await ui.unmount()
})

test('of two answers that end while the voice starts, the later is read', { ...SLOW, options: { autoRead: true, chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false, startMs: 3000 })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const one = await $.ui.mount({ ...reply('msg-1', ANSWER), surface: 'vscode' })
  const two = await $.ui.mount({ ...reply('msg-2', SECOND), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(500)
  await $.turn.complete({ ...answered(SECOND), turnId: 'turn-2' })
  await clock.advance(4000)
  // The second answer, whole; nothing of the first.
  expect(host.played).toEqual([heard(B1), heard('Short too.')])
  // One start for both.
  expect(host.ran.filter(([, step]) => step === 'start')).toHaveLength(1)
  expect(await isIdle(one)).toBe(true)
  expect(await toggleShows(two)).toBe('Pause')
  await press(two, 'stop')
  await one.unmount()
  await two.unmount()
})

test('of two replies played while the voice starts, the one pressed last is read', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false, startMs: 3000 })
  const one = await $.ui.mount({ ...reply('msg-1', ANSWER), surface: 'vscode' })
  const two = await $.ui.mount({ ...reply('msg-2', SECOND), surface: 'vscode' })
  void press(one, 'read')
  await clock.advance(500)
  void press(two, 'read')
  await clock.advance(3000)
  expect(host.played).toEqual([heard(B1)])
  expect(await isIdle(one)).toBe(true)
  await press(two, 'stop')
  await clock.advance(3000)
  expect(host.played).toEqual([heard(B1)])
  expect(host.ran.filter(([, step]) => step === 'start')).toHaveLength(1)
  await one.unmount()
  await two.unmount()
})

test('an answer paused while the voice starts holds still, and resumes without its chime', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false, startMs: 3000 })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(1000)
  await press(ui, 'read')
  expect(await toggleShows(ui)).toBe('Resume')
  await clock.advance(5000)
  expect(host.played).toEqual([])
  expect(host.listed.filter(step => step.startsWith('claim'))).toEqual([])
  await press(ui, 'read')
  await clock.advance(100)
  expect(host.played).toEqual([heard(A1)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('the first answer of a session is read while the session-start update still runs', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false, updateMs: 20_000 })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await clock.advance(1000)
  await $.turn.complete(answered(ANSWER))
  await clock.advance(1500)
  expect(host.played).toEqual(['rise', heard(A1)])
  await press(ui, 'stop')
  await clock.advance(25_000)
  await ui.unmount()
})

test('a microphone that starts during the chime pauses the answer, which resumes without a second chime', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(10)
  expect(host.played).toEqual(['rise'])

  host.setMic(true)
  await clock.settle()
  expect(await toggleShows(ui)).toBe('Resume')
  await clock.advance(5000)
  expect(host.played).toEqual(['rise'])
  expect(host.toasts).toEqual([])

  host.setMic(false)
  await press(ui, 'read')
  await clock.advance(10)
  expect(host.played).toEqual(['rise', heard(A1)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a slow first sentence: the chime is heard while it is made', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { synthMs: 2500 })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.complete(answered(ANSWER))
  await clock.advance(200)
  expect(host.played).toEqual(['rise'])
  await clock.advance(3000)
  expect(host.played).toEqual(['rise', heard(A1)])
  await press(ui, 'stop')
  await ui.unmount()
})

const turnStarted = { text: 'Look at the tests.', turnId: 'turn-1' } as const

test('with auto-read on, the voice is started when a turn begins, so its answer is heard at once', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false, startMs: 3000 })
  on('turn.start', () => ({ turnId: 'turn-1' }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', ANSWER), surface: 'vscode' })
  await $.turn.start(turnStarted)
  await clock.advance(5000)
  expect(host.state.isUp).toBe(true)
  await $.turn.complete(answered(ANSWER))
  await clock.advance(10)
  expect(host.played).toEqual(['rise'])
  // A subagent's turn starts nothing; the voice up, a turn starts nothing either.
  expect(host.ran.filter(([, step]) => step === 'start')).toHaveLength(1)
  await press(ui, 'stop')
  await ui.unmount()
})

test('with auto-read off and the chime on, a turn that begins starts a stopped voice; a message sent before it is up means no chime', { ...SLOW, options: { chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false, startMs: 3000 })
  takesMessages(on)
  on('turn.start', () => ({ turnId: 'turn-1' }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  await $.turn.start(turnStarted)
  await clock.advance(1000)
  await $.turn.complete(answered(ANSWER))
  await $.prompt.submit({ text: 'And now this', origin: { kind: 'composer' }, wait: false })
  await clock.advance(5000)
  expect([host.state.isUp, host.played]).toEqual([true, []])
  await $.turn.complete(answered(ANSWER))
  await clock.advance(10)
  expect(host.played).toEqual(['ripple (over)'])
})

test('with auto-read and the chime off, a turn beginning leaves a stopped voice stopped', { ...SLOW, options: { chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isUp: false })
  on('turn.start', () => ({ turnId: 'turn-1' }))
  await $.turn.start(turnStarted)
  await clock.advance(5000)
  expect(host.state.isUp).toBe(false)
  expect(host.ran).toEqual([])
})

/** Takes every message the person sends, as Claude would, and keeps them. */
function takesMessages(on: On): string[] {
  const sent: string[] = []
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  return sent
}

test('a reading that ended part-way is read on from there, or from the start', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  takesMessages(on)
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)
  await $.prompt.submit({ text: 'And the rest?', origin: { kind: 'composer' }, wait: false })
  await clock.settle()
  expect(await isStoppedPartWay(ui)).toBe(true)
  await press(ui, 'read')
  expect(host.played.at(-1)).toBe(heard(S2))
  expect(await litColour(ui, S2)).toBe(YELLOW)

  await press(ui, 'stop')
  await press(ui, 'restart')
  expect(host.played.at(-1)).toBe(heard(S1))
  // Read to its end, or stepped past it, there is nowhere to go on from.
  await clock.advance(3000)
  expect(await isIdle(ui)).toBe(true)
  await press(ui, 'read')
  for (const _ of [1, 2, 3]) await press(ui, 'next')
  expect(await isIdle(ui)).toBe(true)
  await ui.unmount()
})

test('the panel reads the last answer on from where it stopped, and says from where', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await press(panel, 'panel:read')
  await clock.advance(1000)
  await press(panel, 'panel:stop')
  expect((await panel.find({ key: 'panel:read' }))?.props.label).toBe('Read on from sentence 2')
  expect(await panel.find({ key: 'panel:restart' })).toBeDefined()
  await press(panel, 'panel:read')
  expect(host.played).toEqual([heard(S1), heard(S2), heard(S2)])
  await press(panel, 'panel:stop')
  await panel.unmount()
  await ui.unmount()
})

test('a newer answer leaves the reading under way: its chime alone is heard, and a toast says it is ready', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  takesMessages(on)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await $.turn.complete(answered(ANSWER))
  await clock.settle()
  expect(host.toasts).toEqual(['Another answer is ready: play it when this one ends'])
  await clock.advance(1000)
  expect(host.played).toEqual([heard(S1), 'rise (over)', heard(S2)])

  // Paused, it is not being listened to: a newer answer is read, and it keeps its place.
  await press(ui, 'read')
  await $.turn.complete(answered(ANSWER))
  await clock.advance(1000)
  expect(host.played.slice(3)).toEqual(['rise', heard(A1)])
  expect(await isStoppedPartWay(ui)).toBe(true)
  await ui.unmount()
})

test('/clear, /resume and /branch keep the settings picked, and end the reading', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { speed: { value: 2, configured: 1 }, voice: { value: 'bf_emma', configured: 'af_heart' }, cues: { value: false, configured: true } })
  const host = fakeMachine(on, clock)
  on('classic.SessionStart', () => ({}))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  expect(host.played.at(-1)).toBe(heard(S1))
  await $.classic.SessionStart({ source: 'clear' })
  expect(await isIdle(ui)).toBe(true)
  await press(ui, 'read')
  expect(host.played.at(-1)).toBe(heard(S1, 2, 'bf_emma'))
  // Skipped parts passed over in silence, as picked.
  expect(host.said.at(-1)).toBe('A list item. @2')
  await press(ui, 'stop')
  await ui.unmount()
})

test('the panel installs the voice, by its key, and says how it goes', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, {
    isInstalled: false,
    install: [
      { line: '{"step":"model","text":"Downloading the voice model","percent":50,"done_mb":155,"total_mb":310}' },
      { line: '{"step":"done","text":"The voice is installed"}', ms: 3000 },
    ],
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('classic.SessionStart', () => ({}))
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  await $.command.run({ command: 'readalong', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await clock.settle()
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  expect((await panel.find({ key: 'panel:install' }))?.props).toMatchObject({ hotkey: 'i', label: 'Install the voice' })
  expect(await panel.find({ type: 'Text', text: /downloads about 400 MB, once/ })).toBeDefined()

  await press(panel, 'panel:install')
  await clock.advance(1000)
  expect(await panel.find({ type: 'Text', text: 'Downloading the voice model: 155 of 310 MB, 50%…' })).toBeDefined()
  // /clear empties the session's state; the install goes on, and is still shown.
  await $.classic.SessionStart({ source: 'clear' })
  expect(await panel.find({ type: 'Text', text: /^Installing the voice, step 3 of 4/ })).toBeDefined()
  await clock.advance(3000)
  expect(host.toasts).toEqual(['The readalong voice is installed'])
  expect(await panel.find({ key: 'panel:install' })).toBeUndefined()
  // Nothing was asked to be read.
  expect(host.played).toEqual([])
  await panel.unmount()
  await ui.unmount()
})

test('an answer asked for before the voice was installed is read once the panel has installed it', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isInstalled: false })
  takesMessages(on)
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await press(panel, 'panel:read')
  await clock.settle()
  // Under the reply, where neither a key nor a click may reach, the offer says where they do.
  expect(await ui.find({ type: 'Text', text: 'or, by keyboard: /readalong, then i' })).toBeDefined()
  await press(panel, 'panel:install')
  await clock.settle()
  expect(host.played).toEqual([heard(S1)])
  await press(ui, 'stop')
  await panel.unmount()
  await ui.unmount()
})

test('every control and every choice has a name a screen reader can say', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock)
  const desktop = await $.ui.mount({ ...reply(), surface: 'desktop' })
  expect((await desktop.find({ key: 'read', type: 'Button' }))?.props.label).toBe('Read aloud')
  await press(desktop, 'settings')
  expect((await desktop.find({ key: 'chime:Off', type: 'Button' }))?.props.label).toBe('Off, selected')
  expect((await desktop.find({ key: 'chime:Rise', type: 'Button' }))?.props.label).toBe('Rise')
  await desktop.unmount()
  // In the editor a control is a link: its name is in it, on a line under the one that shows.
  const editor = await $.ui.mount({ ...reply('msg-2'), surface: 'vscode' })
  expect((await editor.find({ key: 'read', type: 'Markdown' }))?.props.text).toMatch(/^\[\\\nRead\u00a0aloud\u00a0{60}\]\(file:/)
  await editor.unmount()
})

test('after /clear, /resume and /branch the session goes on telling the voice it is open', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('classic.SessionStart', () => ({}))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(31_000)
  // What Claude Code raises for each: the session's end, then this start alone.
  for (const source of ['clear', 'resume', 'fork'] as const) {
    host.opened.length = 0
    await $.session.end({ reason: 'clear', sessionId: 'a', resume: { id: 'a' } })
    await $.classic.SessionStart({ source })
    await clock.settle()
    expect(host.opened).toEqual([false, true])
    await clock.advance(61_000)
    expect(host.opened.slice(2)).toEqual([true, true])
  }
})

test('the panel installs the voice and reads an answer drawn after its turn ended', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isInstalled: false })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  await $.turn.complete(answered(TEXT))
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  await press(ui, 'read')
  await clock.settle()
  expect(await ui.find({ key: 'install' })).toBeDefined()
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await press(panel, 'panel:install')
  await clock.settle()
  expect(host.played).toEqual([heard(S1)])
  await panel.unmount()
  await ui.unmount()
})

test('an older reply does not promise to be read when the panel installs the voice', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isInstalled: false, install: [{ line: '{"step":"packages","text":"x"}' }, { line: '{"step":"done"}', ms: 3000 }] })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  const ui2 = await $.ui.mount({ ...reply('msg-2', ANSWER), surface: 'terminal' })
  await $.turn.complete(answered(ANSWER))
  await press(ui, 'read')
  await clock.settle()
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await press(panel, 'panel:install')
  await clock.advance(1000)
  expect(await ui.find({ type: 'Text', text: 'Keep working meanwhile.' })).toBeDefined()
  await clock.advance(5000)
  expect(host.toasts).toEqual(['The readalong voice is installed'])
  expect(host.played).toEqual([])
  await panel.unmount()
  await ui.unmount()
  await ui2.unmount()
})

test('a voice installed from a reply is not offered again by the panel', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  fakeMachine(on, clock, { isInstalled: false })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  await $.command.run({ command: 'readalong', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 200 } })
  await clock.settle()
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await press(ui, 'read')
  await clock.settle()
  await press(ui, 'install')
  await clock.settle()
  await clock.advance(5000)
  expect(await panel.find({ key: 'panel:install' })).toBeUndefined()
  await panel.unmount()
  await ui.unmount()
})

test('paused and resumed while a sentence is made, next still cuts off the one playing', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { synthMs: 500 })
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(100)
  await press(ui, 'read')
  await press(ui, 'read')
  await clock.advance(1100)
  expect(host.played).toEqual([heard(S1)])
  const stops = host.stops
  await press(ui, 'next')
  await clock.settle()
  expect([host.stops, host.played.at(-1)]).toEqual([stops + 1, heard(S2)])
  await press(ui, 'stop')
  await ui.unmount()
})

test('a reply cleared away is not read when its install ends', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock, { isInstalled: false, install: [{ line: '{"step":"packages","text":"x"}' }, { line: '{"step":"done"}', ms: 3000 }] })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('classic.SessionStart', () => ({}))
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  await press(ui, 'read')
  await clock.settle()
  await press(ui, 'install')
  await clock.advance(500)
  await $.session.end({ reason: 'clear', sessionId: 'a', resume: { id: 'a' } })
  await ui.unmount()
  await $.classic.SessionStart({ source: 'clear' })
  await clock.advance(5000)
  expect(host.played).toEqual([])
})

/** An answer whose first 160 characters, which tell it from another, are drawn well before its end. */
const WRITTEN_LONG =
  'This answer is long enough that its first hundred and sixty characters are already drawn while the model is still writing the rest of it. Then it goes on for a while longer. And it ends here.'

test('an answer played while it was still being written is read to its end', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply('msg-9', WRITTEN_LONG.slice(0, 170)), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)
  await $.turn.complete(answered(WRITTEN_LONG))
  await clock.advance(5000)
  expect(host.toasts).toEqual([])
  // Cut short in its second sentence, which is said again whole, and no chime.
  expect(host.played.slice(-2)).toEqual([heard('Then it goes on for a while longer.'), heard('And it ends here.')])
  expect(host.played.some(played => played.startsWith('rise'))).toBe(false)
  await ui.unmount()
})

test('an answer played once it was all drawn goes on when its turn ends', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const host = fakeMachine(on, clock)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount({ ...reply(), surface: 'vscode' })
  await press(ui, 'read')
  await clock.advance(1000)
  await $.turn.complete(answered(TEXT))
  await clock.advance(5000)
  expect([host.toasts, host.played]).toEqual([[], [heard(S1), heard(S2), heard(S3_SAID)]])
  await ui.unmount()
})

test('where nothing can be heard the install stops, says why, and goes on when asked to', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const install = [{ line: '{"step":"failed","error":"this computer has no sound output","code":"no-output"}' }]
  const host = fakeMachine(on, clock, { isInstalled: false, install })
  const ui = await $.ui.mount({ ...reply(), surface: 'terminal' })
  await press(ui, 'read')
  await clock.settle()
  await press(ui, 'install')
  await clock.settle()
  expect(await ui.find({ type: 'Text', text: /^This computer has no sound output\./ })).toBeDefined()
  expect((await ui.find({ key: 'install' }))?.props.label).toBe('Install anyway')
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  expect((await panel.find({ key: 'panel:install' }))?.props.label).toBe('Install anyway')
  await panel.unmount()

  install.splice(0, 1, { line: '{"step":"done","text":"The voice is installed"}' })
  await press(ui, 'install')
  await clock.settle()
  const commands = host.ran.filter(argv => argv.includes('--progress'))
  expect(commands.map(argv => argv.find(word => word.startsWith('--no-s')))).toEqual(['--no-sentence', '--no-sound'])
  expect(host.played).toEqual([heard(S1)])
  await press(ui, 'stop')
  await ui.unmount()
})
