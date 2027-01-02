import { expect, mock, test } from 'claude-code/testing'
import type { MockClock } from 'claude-code/testing'
import type { RenderSurface } from 'claude-code'

import { parse, wordsOf } from '../hooks/text'
import { isTallerThanWindow, lineAt, linesOfReply, movesOf, TEXT_LINES, windowOf } from '../hooks/window'

// What tired and weak eyes, a narrow panel with large text, and a screen reader need of a reading.

const SLOW = { timeoutMs: 30_000 }
const HEX = { yellow: '#F9C74F', blue: '#277DA1' }
const CHIMES = ['Rise', 'Ripple', 'Chord', 'Off']
const UNREAD = ['Dim', 'Plain']

type On = Parameters<typeof mock.clock>[0]
type Found = { key?: string; props: Record<string, unknown>; text: string; children: unknown[] }
type Drawing = {
  find: (q: { type?: string; key?: string; text?: string | RegExp }) => Promise<Found | undefined>
  findAll: (q: { type?: string; key?: string; text?: string | RegExp }) => Promise<Found[]>
}
type Pressable = Drawing & { press: (target: { key: string; link?: { href: string } }) => Promise<unknown> }

/** Stands for the voice: each sentence takes `makeMs` to make and lasts `ms`, its words `wordMs` apart, or not timed. `played` is what was heard. */
function voice(on: On, clock: MockClock, { ms = 1000, wordMs, makeMs = 0 }: { ms?: number; wordMs?: number; makeMs?: number } = {}): string[] {
  const played: string[] = []
  const ends = new Map<string, { at: number; isStopped: boolean; wake: () => void; ended: Promise<void> }>()
  const json = (data: unknown) => ({ value: { status: 200, ok: true, headers: {}, text: JSON.stringify(data) } })
  mock.env(on, { HOME: '/home/u' })
  on('session.surfaces', () => ({ value: ['vscode' as const] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.state', ($, e) => ({ status: e.status }))
  on('session.root', () => ({ value: '/home/u/code/app' }))
  on('classic.PermissionRequest', () => ({}))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('fs.exists', () => ({ value: true }))
  on('fs.read', () => ({ value: 'the-token' }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '{"state": "current"}\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('http.fetch', async ($, e) => {
    const route = e.url.replace(/^https?:\/\/[^/]+/, '')
    const body = JSON.parse(typeof e.init?.body === 'string' ? e.init.body : '{}') as Record<string, unknown>
    if (route === '/health') return json({ status: 'healthy', service: 'readalong', protocol: 6, model: true, sessions: 1 })
    if (route === '/v1/clips' && makeMs > 0) await clock.sleep(makeMs)
    if (route === '/v1/clips') return json({ clip: body.input, ms, words: wordMs === undefined ? [] : String(body.input).split(' ').map((_, i) => i * wordMs) })
    if (route === '/v1/claim') return json({ granted: true })
    if (route === '/v1/play') {
      const id = String(played.push(String(body.sound ?? body.clip)))
      let wake = () => {}
      const ended = new Promise<void>(resolve => (wake = resolve))
      ends.set(id, { at: clock.now() + ms, isStopped: false, wake, ended })
      return json({ play: id, state: 'playing' })
    }
    if (route === '/v1/wait') {
      const play = ends.get(String(body.play))
      if (play === undefined) return json({ state: 'done' })
      await Promise.race([clock.sleep(Math.max(0, Math.min(play.at - clock.now(), Number(body.seconds) * 1000))), play.ended])
      return json({ state: play.isStopped ? 'stopped' : clock.now() >= play.at ? 'done' : 'playing' })
    }
    if (route === '/v1/stop' || route === '/v1/release') for (const play of ends.values()) if (play.at > clock.now()) Object.assign(play, { isStopped: true }).wake()
    return json({ sessions: 1 })
  })
  return played
}

const reply = (text: string, surface: RenderSurface = 'vscode', columns = 80) =>
  ({ plugin: 'readalong', component: 'AssistantMessage', requestId: 'msg-1', props: { text, isFirstOfReply: true }, surface, viewport: { columns, rows: 40 } }) as const

/** Presses a control as a click does: a button, or the link of a clear area over a colour. */
async function press(ui: Pressable, key: string): Promise<void> {
  const href = /\]\((\S+)\)$/.exec(String((await ui.find({ key, type: 'Markdown' }))?.props.text ?? ''))?.[1]
  await ui.press(href === undefined ? { key } : { key, link: { href } })
}

/** The Texts that show exactly `text`, outermost first. */
const exactly = async (ui: Drawing, text: string) => (await ui.findAll({ type: 'Text' })).filter(found => found.text === text).map(found => found.props)

/** The choice of a row in force: the one whose button is not dim. */
async function chosen(ui: Drawing, row: string, words: string[]): Promise<string | undefined> {
  for (const word of words) if ((await ui.find({ key: `${row}:${word}`, type: 'Button' }))?.props.dimColor === false) return word
  return undefined
}

// --- The underline ---

const CODED = 'Open `a.ts` and [the docs](https://x.y) now. Then stop here.'

for (const surface of ['vscode', 'terminal'] as const) {
  test(`with an underline, ${surface === 'vscode' ? 'the line has the colour and ' : ''}the words keep their colours, code and links too (${surface})`, { ...SLOW, options: { highlight: 'underline' } }, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    voice(on, clock)
    const ui = await $.ui.mount(reply(CODED, surface))
    await press(ui, 'read')
    for (const piece of ['Open ', 'a.ts', ' and ', 'the docs', ' now.']) {
      const [line, words] = await exactly(ui, piece)
      expect([piece, line?.underline]).toEqual([piece, true])
      // A terminal draws the line in the words' colour, whatever is asked.
      if (surface === 'vscode') expect([piece, line?.color]).toEqual([piece, HEX.yellow])
      // The words are drawn inside, in a colour that is not the line's, and with no line of their own.
      expect([piece, words?.underline, words?.color === undefined || words.color === HEX.yellow]).toEqual([piece, undefined, false])
    }
    expect((await exactly(ui, 'Open '))[1]?.color).toBe('text')
    // Code and a link keep what sets them apart where nothing is lit: code its grey ground in the editor, its colour in a terminal.
    const code = (await exactly(ui, 'a.ts'))[1]
    expect(surface === 'vscode' ? code?.backgroundColor === 'bashMessageBackgroundColor' : code?.color !== 'text').toBe(true)
    expect((await exactly(ui, 'the docs'))[1]?.color).not.toBe('text')
    await press(ui, 'stop')
    await ui.unmount()
  })
}

test('a marker is one Text, in an ink that reads on its colour, as before', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  voice(on, clock)
  const ui = await $.ui.mount(reply('One is read. Two is not.'))
  await press(ui, 'read')
  const marked = async () => (await exactly(ui, 'One is read.')).filter(props => props.backgroundColor !== undefined)
  const [lit, inner] = await marked()
  expect([lit?.backgroundColor, lit?.color]).toEqual([HEX.yellow, '#1B1B1B'])
  expect(lit?.underline).toBeUndefined()
  expect(inner).toBeUndefined()
  await press(ui, 'settings')
  await press(ui, 'color:Blue')
  expect((await marked()).map(props => [props.backgroundColor, props.color])).toEqual([[HEX.blue, '#FFFFFF']])
  await press(ui, 'stop')
  await ui.unmount()
})

// --- Long sentences in the window ---

const filler = (n: number) => Array.from({ length: n }, (_, i) => `Short paragraph ${i + 1}.`).join('\n\n')
/** A sentence of `lines` lines at 20 columns: words of nine letters, two a line. */
const long = (lines: number) => `${Array.from({ length: lines * 2 }, (_, i) => `word${String(i).padStart(5, '0')}`).join(' ').slice(0, -1)}.`

/** The one long sentence of a reply, with what the window needs to know of it. */
function longest(lines: number) {
  const reading = parse(`${filler(6)}\n\n${long(lines)}\n\n${filler(6)}`)
  const of = reading.sentences.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a))
  const all = linesOfReply(reading, 20, true)
  return { reading, of, lit: [of.start, of.end] as const, from: lineAt(all, of.block, of.start), to: lineAt(all, of.block, of.end - 1) }
}

test('a sentence that fits in the window shows to its end, held third where it can and higher where it must', () => {
  for (const [lines, above] of [[1, 2], [4, 2], [6, 2], [7, 1], [8, 0]] as const) {
    const { reading, of, lit, from, to } = longest(lines)
    expect(to - from + 1).toBe(lines)
    const view = windowOf(reading, of.block, lit, 20, true)
    if (view.kind !== 'window') throw new Error('no window')
    expect([lines, from - view.first]).toEqual([lines, above])
    expect(view.first + TEXT_LINES - 1).toBeGreaterThanOrEqual(to)
    // It is still for its whole length: no word of it moves the window.
    expect(isTallerThanWindow(reading, of.block, lit, 20, true)).toBe(false)
  }
})

test('a sentence taller than the window is followed to its end, a line at a time, never past it', () => {
  for (const lines of [9, 12, 20]) {
    const { reading, of, lit, from, to } = longest(lines)
    const block = reading.blocks[of.block]
    if (block === undefined) throw new Error('no block')
    const all = linesOfReply(reading, 20, true)
    const starts = wordsOf(block, of).map(([start]) => start)
    expect(isTallerThanWindow(reading, of.block, lit, 20, true)).toBe(true)
    const firsts = starts.map(start => {
      const view = windowOf(reading, of.block, lit, 20, true, start)
      if (view.kind !== 'window') throw new Error('no window')
      const said = lineAt(all, of.block, start)
      expect(said).toBeGreaterThanOrEqual(view.first)
      expect(said).toBeLessThan(view.first + TEXT_LINES)
      return view.first
    })
    expect(firsts[0]).toBe(from)
    expect(firsts.at(-1)).toBe(to - TEXT_LINES + 1)
    const steps = firsts.slice(1).map((first, i) => first - (firsts[i] ?? 0))
    expect(steps.every(step => step === 0 || step === 1)).toBe(true)
    // Only the words that move it are drawn anew: as many as the lines it goes down.
    expect(movesOf(reading, of.block, lit, starts, 20, true)).toEqual(steps.flatMap((step, i) => (step === 1 ? [i + 1] : [])))
    expect(movesOf(reading, of.block, lit, starts, 20, true)).toHaveLength(lines - TEXT_LINES)
  }
})

/** The reading window's box of text. */
const windowBox = async (ui: Drawing) => (await ui.findAll({ type: 'Box' })).find(found => found.props.height === TEXT_LINES && found.props.overflow === 'hidden')

/** Counts the times the player's place is published: each redraws the reply. */
function published(on: On): { count: number } {
  const seen = { count: 0 }
  on('state.set', async ($, e, next) => {
    if (JSON.stringify(e).includes('"player"')) seen.count += 1
    return next(e)
  })
  return seen
}

for (const wordMs of [100, undefined]) {
  test(`following sentences, a sentence taller than the window moves up as it is said${wordMs === undefined ? ', with a voice that times no word' : ''}`, SLOW, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    // Sixteen words of about ten characters: under the length at which a sentence is cut in two.
    const text = `${long(7.5)}\n\n${filler(8)}`
    voice(on, clock, { ms: 1600, wordMs })
    const ui = await $.ui.mount(reply(text, 'terminal', 14))
    await press(ui, 'read')
    const shape = async () => JSON.stringify([(await windowBox(ui))?.props, (await ui.findAll({ type: 'Text', text: /^[▲▼]$/ })).map(found => found.text)])
    const atFirst = await shape()
    expect(atFirst).toContain('▼')
    expect(atFirst).not.toContain('▲')
    await clock.advance(1500)
    expect(await shape()).toContain('▲')
    // The whole sentence is lit all along: a guess at the voice's place lights nothing.
    const lit = (await ui.findAll({ type: 'Text' })).filter(found => found.props.backgroundColor === HEX.yellow)
    expect(lit.map(found => found.text).join('')).toBe(long(7.5))
    await press(ui, 'stop')
    await ui.unmount()
  })
}

for (const wordMs of [100, undefined]) {
  test(`a panel made narrower, or the window asked for, late in a tall sentence shows the words being said${wordMs === undefined ? ', with a voice that times no word' : ''}`, SLOW, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    const text = `${long(7.5)}\n\n${filler(8)}`
    voice(on, clock, { ms: 1600, wordMs })
    const wide = await $.ui.mount(reply(text, 'terminal', 80))
    await press(wide, 'read')
    await clock.advance(1500)
    await wide.unmount()
    const ui = await $.ui.mount(reply(text, 'terminal', 14))
    const isMovedUp = async () => (await ui.find({ type: 'Text', text: '▲' })) !== undefined
    expect(await isMovedUp()).toBe(true)
    await press(ui, 'stop')
    await press(ui, 'read')
    await press(ui, 'view')
    await clock.advance(1500)
    expect(await isMovedUp()).toBe(false)
    await press(ui, 'view')
    expect(await isMovedUp()).toBe(true)
    await press(ui, 'stop')
    await ui.unmount()
  })
}

test('in the editor, a reply has six columns less than its panel, whose width is the one told', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  voice(on, clock)
  // Three words of five letters a line, eleven lines, under 23 columns; four a line, nine lines, from there on.
  const text = `${Array.from({ length: 33 }, () => 'words').join(' ')}.`
  for (const [surface, columns, isWindowed] of [['vscode', 28, true], ['vscode', 29, false], ['terminal', 22, true], ['terminal', 23, false]] as const) {
    const ui = await $.ui.mount(reply(text, surface, columns))
    await press(ui, 'read')
    expect([surface, columns, (await windowBox(ui)) !== undefined]).toEqual([surface, columns, isWindowed])
    await press(ui, 'stop')
    await ui.unmount()
  }
})

test('following sentences, an ordinary sentence is not drawn again at each word', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const seen = published(on)
  voice(on, clock, { ms: 1000, wordMs: 100 })
  const ui = await $.ui.mount(reply(`One short sentence of nine words is read here.\n\n${filler(12)}`))
  await press(ui, 'read')
  const before = seen.count
  expect(before).toBeGreaterThan(0)
  await clock.advance(400)
  expect(seen.count).toBe(before)
  await press(ui, 'settings')
  await press(ui, 'follow:Word')
  const since = seen.count
  await clock.advance(300)
  // Still in the same sentence, so what is drawn anew is its words.
  expect(await ui.find({ type: 'Text', text: /^1 \/ 13$/ })).toBeDefined()
  expect(seen.count).toBeGreaterThan(since)
  await press(ui, 'stop')
  await ui.unmount()
})

// --- What is chosen, said without colour ---

test('in the editor the choice in force has a dot, named Selected, and a pick changes no width', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  voice(on, clock)
  const ui = await $.ui.mount(reply('One. Two.'))
  await press(ui, 'settings')
  await press(ui, 'advanced:toggle')
  // Each choice in words: a box of no width, for the dot, then its button.
  const choices = async () =>
    (await ui.findAll({ type: 'Box' })).flatMap(({ children }) => {
      const [before, button] = children as Array<Found & { type?: string }>
      return children.length === 2 && button?.type === 'Button' ? [{ word: String(button.props.label), isChosen: button.props.dimColor === false, hasDot: JSON.stringify(before).includes('"Selected"'), width: before?.props.width }] : []
    })
  const isRight = async () => {
    for (const { word, isChosen, hasDot, width } of await choices()) expect([word, hasDot, width]).toEqual([word, isChosen, 0])
    // Auto-read, chime, voice, highlight, follow, unread, alert, microphone, skipped, play button.
    expect((await choices()).filter(({ hasDot }) => hasDot)).toHaveLength(10)
  }
  await isRight()
  const words = (await choices()).map(({ word }) => word)
  // Every word starts with the same room, chosen or not.
  expect(words.every(word => word.startsWith('\u200a'))).toBe(true)
  await press(ui, 'voice:Emma')
  await press(ui, 'highlight:Underline')
  await isRight()
  expect((await choices()).filter(({ hasDot }) => hasDot).map(({ word }) => word.trim())).toEqual(expect.arrayContaining(['Emma', 'Underline']))
  expect((await choices()).map(({ word }) => word)).toEqual(words)
  // The one swatch in force says so in its name.
  const names = async () => (await ui.findAll({ type: 'Markdown' })).map(found => String(found.props.text)).filter(text => text.includes('selected'))
  expect((await names()).map(text => /Yellow|Blue/.exec(text)?.[0])).toEqual(['Yellow'])
  await press(ui, 'color:Blue')
  expect((await names()).map(text => /Yellow|Blue/.exec(text)?.[0])).toEqual(['Blue'])
  // The editor shows the address as `decodeURI` reads it, which leaves some characters encoded.
  expect((await names()).map(text => decodeURI(/\((\S+)\)$/.exec(text)?.[1] ?? ''))).toEqual(['file: Blue selected'])
  await ui.unmount()
})

// --- The player's first two buttons, and the setting for which comes first ---

/** The player's first buttons by key, and what a screen reader says of each, in the order drawn. Nothing reverses a row, so it is the order seen and the order Tab takes. */
async function firstControls(ui: Drawing, count: number): Promise<Array<[string, string]>> {
  for (const box of await ui.findAll({ type: 'Box' })) expect(String(box.props.flexDirection ?? 'row')).not.toMatch(/reverse/)
  const named = async (type: 'Button' | 'Markdown') =>
    (await ui.findAll({ type })).flatMap(({ key, props }) => {
      // In the editor a control is a link, its name on the line under the one that shows.
      const name = type === 'Button' ? String(props.label) : /^\[\\\n(.*?)\u00a0{60}\]/.exec(String(props.text))?.[1]?.replace(/\u00a0/g, ' ')
      return key === undefined || name === undefined ? [] : [[key, name] as [string, string]]
    })
  return [...(await named('Button')), ...(await named('Markdown'))].slice(0, count)
}

const SAID = {
  words: { read: 'read aloud', loading: /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] pause$/, pause: 'pause', resume: 'play', previous: 'previous', next: 'next' },
  names: { read: 'Read aloud', loading: 'Pause, loading', pause: 'Pause', resume: 'Resume', previous: 'Previous sentence', next: 'Next sentence' },
}

for (const surface of ['terminal', 'mobile', 'desktop', 'vscode'] as const) {
  for (const playFirst of [true, false]) {
    test(`play and pause is one button to the keyboard, named for what it does now, and comes ${playFirst ? 'first' : 'second when picked'} (${surface})`, { ...SLOW, options: { playFirst } }, async ($, on) => {
      const clock = mock.clock(on)
      mock.store(on)
      voice(on, clock, { makeMs: 300 })
      const ui = await $.ui.mount(reply('One is read. Two is not.', surface))
      const said = SAID[surface === 'terminal' || surface === 'mobile' ? 'words' : 'names']
      // A surface finds the button that had the focus again by its key: the same one, once, in every state.
      const isNow = async (state: 'loading' | 'pause' | 'resume') => {
        const [read, previous] = [['read', typeof said[state] === 'string' ? said[state] : expect.stringMatching(said[state])], ['previous', said.previous]]
        expect(await firstControls(ui, 3)).toEqual([...(playFirst ? [read, previous] : [previous, read]), ['next', said.next]])
        expect((await firstControls(ui, 99)).filter(([key]) => key === 'read')).toHaveLength(1)
      }
      expect((await firstControls(ui, 1))[0]).toEqual(['read', said.read])
      await press(ui, 'read')
      await isNow('loading')
      await clock.advance(300)
      await isNow('pause')
      await press(ui, 'read')
      await isNow('resume')
      await press(ui, 'read')
      await clock.advance(300)
      await isNow('pause')
      await press(ui, 'stop')
      expect((await firstControls(ui, 1))[0]?.[0]).toBe('read')
      await ui.unmount()
    })
  }
}

test('which button comes first is picked with two buttons, the one in force named as such, in a row that wraps', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  voice(on, clock)
  const pane = { plugin: 'readalong', component: 'Pane', requestId: 'readalong', props: { title: 'readalong', isFocused: true, bodyColumns: 30, placement: 'inline', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as const
  for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
    const panel = await $.ui.mount({ ...pane, surface })
    if ((await panel.find({ key: 'row:playFirst' })) === undefined) await press(panel, 'advanced:toggle')
    // The editor draws the word alone in the button, and a dot named Selected before it.
    const names = async () =>
      Promise.all(
        ['Always first', 'Can move'].map(async word => {
          const label = String((await panel.find({ key: `playFirst:${word}`, type: 'Button' }))?.props.label).trim()
          const held = JSON.stringify(await panel.find({ key: `level:playFirst:${word}` }))
          return surface === 'vscode' && held.includes('"Selected"') ? `${label}, selected` : label
        }),
      )
    expect([surface, await names()]).toEqual([surface, ['Always first, selected', 'Can move']])
    await press(panel, 'playFirst:Can move')
    expect([surface, await names()]).toEqual([surface, ['Always first', 'Can move, selected']])
    await press(panel, 'playFirst:Always first')
    // With large text or in a narrow panel the second choice goes under the first, and the row's name stays.
    const row = await panel.find({ key: 'row:playFirst' })
    expect(row?.text).toMatch(/^Play button/)
    const choices = (row?.children as Array<{ props?: Record<string, unknown> }>)[1]
    expect(choices?.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1 })
    await panel.unmount()
  }
})

test('in a terminal the name of every setting fits on one line, and the sentence being read starts where the choices do', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  voice(on, clock)
  const ui = await $.ui.mount(reply('One is read. Two is not.', 'terminal'))
  await press(ui, 'read')
  await press(ui, 'settings')
  if ((await ui.find({ key: 'row:playFirst' })) === undefined) await press(ui, 'advanced:toggle')
  const rows = (await ui.findAll({ type: 'Box' })).filter(({ key }) => key?.startsWith('row:'))
  // A row's name: the box it is in, and the one Text in that.
  const names = rows.map(({ children }) => {
    const box = children[0] as { props: Record<string, unknown>; children: Array<{ children: string[] }> }
    return { word: box.children[0]?.children.join('') ?? '', width: Number(box.props.width) }
  })
  expect(names.map(({ word }) => word)).toContain('Play button')
  expect(names.filter(({ word, width }) => word === '' || word.length > width)).toEqual([])
  const panel = await $.ui.mount({ plugin: 'readalong', component: 'Pane', requestId: 'readalong', props: { title: 'readalong', isFocused: true, bodyColumns: 80, placement: 'inline', scroll: { offset: 0, bodyRows: 40 }, view: {} }, surface: 'terminal' })
  const said = (await panel.findAll({ type: 'Box' })).find(({ props, text }) => props.paddingLeft !== undefined && text === 'One is read.')
  expect(said?.props.paddingLeft).toBe(Number(names[0]?.width) + 1)
  await panel.unmount()
  await press(ui, 'stop')
  await ui.unmount()
})

test('no control is a heading: a screen reader goes from turn to turn by those', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  voice(on, clock)
  const ui = await $.ui.mount(reply('One is read. Two is read.'))
  const headings = async () => (await ui.findAll({ type: 'Markdown' })).filter(found => /^#/m.test(String(found.props.text)))
  expect(await headings()).toEqual([])
  await press(ui, 'settings')
  await press(ui, 'advanced:toggle')
  await press(ui, 'read')
  expect(await headings()).toEqual([])
  await press(ui, 'stop')
  await ui.unmount()
})

// --- Text not read yet ---

/** Picks Dim under Unread in the gear menu, and closes it. */
async function pickDim(ui: Pressable): Promise<void> {
  for (const key of ['settings', 'unread:Dim', 'settings']) await press(ui, key)
}

test('with Unread on Dim, words not read yet are dim and code among them is not', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  voice(on, clock)
  const ui = await $.ui.mount(reply('One is read. Then open `a.ts` at last.'))
  await pickDim(ui)
  await press(ui, 'read')
  expect((await exactly(ui, ' Then open ')).at(-1)?.dimColor).toBe(true)
  expect((await exactly(ui, 'a.ts')).at(-1)?.dimColor).toBeUndefined()
  expect((await exactly(ui, ' at last.')).at(-1)?.dimColor).toBe(true)
  await press(ui, 'stop')
  await ui.unmount()
})

// The editor's new look draws dim text in a colour of its own, too close to plain, unless its colour is named.
for (const [surface, color] of [['vscode', 'text'], ['terminal', undefined]] as const) {
  test(`with Unread on Dim, words and links not read yet are clearly fainter on ${surface}`, SLOW, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    voice(on, clock)
    const ui = await $.ui.mount(reply('One is read. Then open [the page](https://example.com) at last.', surface))
    await pickDim(ui)
    await press(ui, 'read')
    const words = (await exactly(ui, ' Then open ')).at(-1)
    expect([words?.dimColor, words?.color]).toEqual([true, color])
    const link = (await exactly(ui, 'the page')).at(-1)
    expect(link?.dimColor).toBe(true)
    if (surface === 'vscode') expect(link?.color).toBe('text')
    await press(ui, 'stop')
    await ui.unmount()
  })
}

test('with Unread on Dim, in the window, a table not read yet is dim and a block of code is not', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  voice(on, clock)
  const ui = await $.ui.mount(reply(`One is read.\n\n\`\`\`ts\nconst a = 1\n\`\`\`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n${filler(12)}`))
  await pickDim(ui)
  await press(ui, 'read')
  const isDim = async (start: string) => (await ui.findAll({ type: 'Markdown' })).filter(found => String(found.props.text).startsWith(start)).map(found => found.props.dimColor === true)
  expect([await isDim('```ts'), await isDim('| a')]).toEqual([[false], [true]])
  await press(ui, 'stop')
  await ui.unmount()
})

// --- The two defaults, and the choices made before they changed ---

const answered = { answer: 'The answer is here.', reason: 'answer', durationMs: 1000, isAborted: false, turnId: 'turn-1' } as const

/** What the menu says is in force, in a session that starts on `kept`. */
for (const [name, options, kept, chime, unread] of [
  ['nothing ever chosen, auto-read off', {}, {}, 'Off', 'Plain'],
  ['nothing ever chosen, auto-read on', { autoRead: true }, {}, 'Rise', 'Plain'],
  ['nothing ever chosen, highlight off', { highlight: 'off' }, {}, 'Off', 'Dim'],
  ['auto-read turned on in the menu alone', {}, { autoRead: { value: true, configured: false } }, 'Rise', 'Plain'],
  ['the highlight turned off in the menu alone', {}, { highlight: { value: 'off', configured: 'marker' } }, 'Off', 'Dim'],
  // VS Code's form stored the defaults it showed, whatever was changed there: no choice.
  ['the former defaults, stored by /config, auto-read off', { chimeSound: 'rise', unread: 'dim' }, {}, 'Off', 'Plain'],
  ['the former defaults, stored by /config, auto-read on', { chimeSound: 'rise', unread: 'dim', autoRead: true }, {}, 'Rise', 'Plain'],
  ['the former defaults, stored by /config, highlight off', { chimeSound: 'rise', unread: 'dim', highlight: 'off' }, {}, 'Off', 'Dim'],
  // Kept by 0.3.1, whose defaults were rise and dim: a pick has no `defaults`.
  ['picked in the menu up to 0.3.1', {}, { chimeSound: { value: 'chord', configured: 'rise' }, unread: { value: 'plain', configured: 'dim' } }, 'Chord', 'Plain'],
  ['the former defaults, picked in the menu up to 0.3.1', {}, { chimeSound: { value: 'rise', configured: 'rise' }, unread: { value: 'dim', configured: 'dim' } }, 'Rise', 'Dim'],
  ['the former defaults, picked in the menu up to 0.3.1 and stored by /config', { chimeSound: 'rise', unread: 'dim' }, { chimeSound: { value: 'rise', configured: 'rise' }, unread: { value: 'dim', configured: 'dim' } }, 'Rise', 'Dim'],
  ['plain picked in the menu up to 0.3.1, highlight off', { highlight: 'off' }, { unread: { value: 'plain', configured: 'dim' } }, 'Off', 'Plain'],
  ['silence picked in the menu up to 0.3.1, with auto-read on', { autoRead: true }, { chimeSound: { value: 'off', configured: 'rise' } }, 'Off', 'Plain'],
  ['others set in /config', { chimeSound: 'ripple', unread: 'plain', highlight: 'off' }, {}, 'Ripple', 'Plain'],
  ['silence set in /config, with auto-read on', { chimeSound: 'off', autoRead: true }, {}, 'Off', 'Plain'],
  ['a pick made over a value of /config', { chimeSound: 'ripple', unread: 'plain' }, { chimeSound: { value: 'off', configured: 'ripple' }, unread: { value: 'dim', configured: 'plain' } }, 'Off', 'Dim'],
  ['/config changed after a pick', { chimeSound: 'ripple', unread: 'plain' }, { chimeSound: { value: 'chord', configured: 'rise' }, unread: { value: 'dim', configured: 'dim' } }, 'Ripple', 'Plain'],
  // Picked from this version on, or kept anew by it, then set to the default in /config.
  ['/config set to auto after a pick made here', {}, { chimeSound: { value: 'chord', configured: 'rise', defaults: 2 }, unread: { value: 'dim', configured: 'dim', defaults: 2 } }, 'Off', 'Plain'],
  // The one switch there was up to 0.2.3.
  ['the chime turned off up to 0.2.3, with auto-read on', { autoRead: true }, { chime: { value: false, configured: true } }, 'Off', 'Plain'],
  ['the chime turned off in /config up to 0.2.3, with auto-read on', { autoRead: true, chime: false }, {}, 'Off', 'Plain'],
  ['the chime left on up to 0.2.3, with auto-read on', { autoRead: true }, { chime: { value: true, configured: true } }, 'Rise', 'Plain'],
  ['the chime left on up to 0.2.3, with auto-read off', {}, { chime: { value: true, configured: true } }, 'Off', 'Plain'],
  ['a chime picked since it was turned off up to 0.2.3', {}, { chime: { value: false, configured: true }, chimeSound: { value: 'rise', configured: 'rise' } }, 'Rise', 'Plain'],
] as const) {
  test(`${name}: the chime is ${chime} and the unread text ${unread}, in the menu and in what is heard`, { ...SLOW, options }, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on, kept)
    const played = voice(on, clock)
    await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
    const ui = await $.ui.mount(reply('An older reply. It has two sentences.'))
    await press(ui, 'settings')
    expect([await chosen(ui, 'chime', CHIMES), await chosen(ui, 'unread', UNREAD)]).toEqual([chime, unread])
    const chimes = () => played.splice(0).filter(sound => /^[a-z]+$/.test(sound))
    const sound = chime === 'Off' ? [] : [chime.toLowerCase()]
    await $.turn.complete(answered)
    await clock.advance(3000)
    expect(chimes()).toEqual(sound)
    // When Claude waits: with auto-read on, the chime is for answers.
    const isRead = (await chosen(ui, 'autoRead', ['Answers', 'All', 'Off'])) !== 'Off'
    await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'git status' } })
    await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
    await clock.advance(3000)
    expect(chimes()).toEqual(isRead ? [] : sound)
    await ui.unmount()
  })
}

test('a pick made now names the defaults it was made under, and one of up to 0.3.1 is kept anew as such, so a later change in /config wins', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  const kept: Record<string, unknown> = { chimeSound: { value: 'chord', configured: 'rise' }, unread: { value: 'dim', configured: 'dim' }, follow: { value: 'word', configured: 'sentence' } }
  on('store.get', (_, e) => ({ value: kept[e.key] }))
  on('store.set', (_, e) => ((kept[e.key] = e.value), { value: undefined }))
  voice(on, clock)
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  // The follow has the default it had: its pick stays as it was kept.
  expect(kept).toEqual({ chimeSound: { value: 'chord', configured: 'auto', defaults: 2 }, unread: { value: 'dim', configured: 'auto', defaults: 2 }, follow: { value: 'word', configured: 'sentence' } })
  const ui = await $.ui.mount(reply('One. Two.'))
  await press(ui, 'settings')
  expect([await chosen(ui, 'chime', CHIMES), await chosen(ui, 'unread', UNREAD)]).toEqual(['Chord', 'Dim'])
  await press(ui, 'chime:Ripple')
  expect(kept['chimeSound']).toEqual({ value: 'ripple', configured: 'auto', defaults: 2 })
  await ui.unmount()
})

for (const [name, options, sounds] of [
  ['nothing chosen and auto-read off, no sound', {}, []],
  // Auto-read on, the chime is for answers.
  ['nothing chosen and auto-read on, no sound', { autoRead: true }, []],
  ['a chime chosen and auto-read off, that chime', { chimeSound: 'chord' }, ['chord']],
] as const) {
  test(`when Claude waits for an OK: with ${name}`, { ...SLOW, options }, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    const played = voice(on, clock)
    await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'git status' } })
    await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
    await clock.advance(3000)
    expect(played).toEqual([...sounds])
  })
}

test('the chime goes with auto-read as it is switched, until one is picked, which then stays', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  voice(on, clock)
  const ui = await $.ui.mount(reply('One. Two.'))
  await press(ui, 'settings')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Off')
  await press(ui, 'autoRead:Answers')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Rise')
  await press(ui, 'autoRead:Off')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Off')
  await press(ui, 'chime:Rise')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Rise')
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await press(ui, 'settings')
  expect(await chosen(ui, 'chime', CHIMES)).toBe('Rise')
  await ui.unmount()
})

// --- Code not read yet ---

for (const [name, more, view] of [['a short reply', '', false], ['the whole view of a long one', `\n\n${filler(12)}`, true]] as const) {
  test(`with Unread on Dim, in ${name}, file names and code not read yet keep their full colour`, SLOW, async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    voice(on, clock)
    const ui = await $.ui.mount(reply(`One is read here.\n\nThen open \`a.ts\` now.\n\n\`\`\`ts\nconst a = 1\n\`\`\`\n\nLast words.${more}`))
    await pickDim(ui)
    await press(ui, 'read')
    if (view) await press(ui, 'view')
    const isDim = async (text: string) => (await exactly(ui, text)).at(-1)?.dimColor === true
    expect([await isDim('Then open '), await isDim('a.ts'), await isDim(' now.'), await isDim('Last words.')]).toEqual([true, false, true, true])
    const code = (await ui.findAll({ type: 'Markdown' })).filter(found => String(found.props.text).startsWith('```'))
    expect(code.map(found => found.props.dimColor === true)).toEqual([false])
    await press(ui, 'stop')
    await ui.unmount()
  })
}
