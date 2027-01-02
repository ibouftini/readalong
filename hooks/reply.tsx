// A reply as readalong draws it: its button or its player above it, the boxes that open under them,
// and, while it is read, the reply itself with its place lit.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput, TextProps } from 'claude-code'

import { conversationNow, noteDrawn, unreadLanguage, voiceOf, whyUnread } from './answers'
import { iconSvg } from './icons'
import type { IconName } from './icons'
import { dismissInstall, offerInstall, runInstall } from './install'
import { shortcut } from './keys'
import { openPanel, refreshService } from './panel'
import { pick, settingsNow } from './picks'
import type { Now } from './picks'
import { isReading, noteMoves, nudgeSpeed, placeOf, start, step, stop, toggle, wordNow } from './reader'
import { isProblem } from './problems'
import { clearProblem, openReport } from './report'
import { hasOwnServer } from './service'
import { advancedSection, clickArea, CONTROL_WIDTH, framePad, LIFT, litBy, picksFor, ROW_GAP, settingsGroups, settingsRows } from './settings'
import { drawSetup } from './setup'
import { colorHex, speedLabel } from './state'
import type { Settings } from './state'
import { markOf, parse, piecesOf, piecesTo, splitNested, terminalMarker, wordsOf } from './text'
import type { Block, Piece, Reading, Run, Sentence } from './text'
import { drawTrouble } from './trouble'
import { breaksOf, ELEMENTS, elementsOf, gapAbove, isGapBefore, isTallerThanWindow, isTitle, linesOfReply, movesOf, roomOf, silentHeight, TEXT_LINES, textOf, WINDOW_LINES, windowOf } from './window'
import type { Notice, Player } from '../types'

type $ = EngineInterface
type UI = ReturnType<EngineInterface['ui']['resolve']>
type ReplyEvent = RenderInput<'AssistantMessage'>

// The engine reads each file's state values off its source, so each file names its own.
const player = atom({ plugin: 'readalong', key: 'player' } as const, null)
const frame = atom({ plugin: 'readalong', key: 'frame' } as const, 0)
const menuFor = atom({ plugin: 'readalong', key: 'menu' } as const, null)
const advancedState = atom({ plugin: 'readalong', key: 'advanced' } as const, false)
const setupState = atom({ plugin: 'readalong', key: 'setup' } as const, null)
const noticeState = atom({ plugin: 'readalong', key: 'notice' } as const, null)
const troubleState = atom({ plugin: 'readalong', key: 'trouble' } as const, null)

/** The terminal's loading spinner; the editor turns Lucide's loader icon instead. */
const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

/** What an icon button draws of its own: room for its icon, which is drawn beneath it. */
const ROOM = ' '

/** The icon's size in pixels, and how far in from the button's left edge it starts, in `ch`. */
const ICON = 14
// The editor's button is 8px of padding, a 1px border and the 1em label each side of the icon;
// at its 13px font that leaves (2 + 16 + 13 - 14) / 2 = 8.5px, about 1.15ch, either side.
const ICON_INSET = 1.15
// In the editor's controls: `CONTROL_WIDTH` between two 1px borders, a `ch` being about 7.3px.
const EDITOR_INSET = (CONTROL_WIDTH + (2 - ICON) / 7.3) / 2

/** Each control: its Lucide icon, the name a screen reader says, and its label where there are no icons. */
const CONTROLS = {
  read: { icon: 'volume-2', name: 'Read aloud', word: 'read aloud' },
  readOn: { icon: 'play', name: 'Read on from where it stopped', word: 'read on' },
  restart: { icon: 'rotate-ccw', name: 'Read from the start', word: 'restart' },
  previous: { icon: 'skip-back', name: 'Previous sentence', word: 'previous' },
  pause: { icon: 'pause', name: 'Pause', word: 'pause' },
  resume: { icon: 'play', name: 'Resume', word: 'play' },
  // Pressed while the voice loads, it pauses: so that comes first in its name.
  loading: { icon: 'loader-circle', name: 'Pause, loading', word: 'pause' },
  next: { icon: 'skip-forward', name: 'Next sentence', word: 'next' },
  stop: { icon: 'square', name: 'Stop reading', word: 'stop' },
  whole: { icon: 'chevrons-up-down', name: 'Show the whole reply', word: 'whole' },
  window: { icon: 'chevrons-down-up', name: 'Show the reading window', word: 'window' },
  slower: { icon: 'minus', name: 'Slower', word: '−' },
  faster: { icon: 'plus', name: 'Faster', word: '+' },
  settings: { icon: 'settings', name: 'Settings', word: 'settings' },
} satisfies Record<string, { icon: IconName; name: string; word: string }>

type ControlName = keyof typeof CONTROLS

/** A reply with its controls above it; `drawn` is the engine's own drawing of it, shown while it is not read. */
export async function drawReply($: $, s: Settings, e: ReplyEvent, drawn: RenderElement): Promise<RenderElement> {
  const now = await settingsNow($, s)
  const reading = parse(e.props.text, await voiceOf($, s), now.cues)
  // Nothing to read: only code or tables, which get no button; or a reply in a language no
  // voice reads, whose button says so.
  if (reading.sentences.length === 0 && (await unreadLanguage($, s, e.props.text)) === null) return drawn

  const mark = markOf(e.props.text)
  const ids = noteDrawn(e.requestId, e.props.text)
  const owns = (id: string | undefined) => id !== undefined && ids.includes(id)
  const own = ids[ids.length - 1] ?? e.requestId
  const playing = await read($, player)
  const ui = $.ui.resolve(e)
  const { Box } = ui
  const control = controlsOf(ui, e.surface)
  // A reply in a language readalong has no voice for says so first, rather than be read as if
  // it were English, which is hard to follow and sounds absurd; asked, what can be read of it is.
  const begin = async (isAsked = false, isFromStart = false) => {
    const language = isAsked ? null : await unreadLanguage($, s, e.props.text)
    if (language !== null) {
      return void update($, noticeState, () => ({ id: own, language: language.name, hasRest: reading.sentences.length > 0 }))
    }
    await update($, noticeState, n => (owns(n?.id) ? null : n))
    const { speed, voice } = await settingsNow($, s)
    await start($, s, own, mark, reading.sentences, speed, voice, { from: isFromStart ? 0 : placeOf(mark, reading.sentences.length) })
  }

  // The settings menu, opened under this reply by its gear; one reply's at a time.
  const gear = control('settings', 'settings', () => void update($, menuFor, open => (open === e.requestId ? null : e.requestId)))
  const menu = (await read($, menuFor)) === e.requestId ? await drawMenu($, s, ui, e, now) : null
  const notice = await read($, noticeState)
  const noticeBox = notice !== null && owns(notice.id) ? await drawNotice($, s, ui, e, notice, () => void begin(true)) : null
  const setup = await read($, setupState)
  const install = async () => {
    const asked = conversationNow()
    await runInstall($, true, async () => {
      await refreshService($)
      if (asked === conversationNow()) await begin()
    })
  }
  // What a voice or a chime picked in the menu met is no reply's: it shows under the menu.
  const isHere = (id: string) => owns(id) || (id === '' && menu !== null)
  const report = () => void openReport($, s, own, isProblem(setup?.text) ? setup.text : null, e.surface)
  const setupBox = setup !== null && isHere(setup.id) ? drawSetup(ui, setup, () => void install(), () => void dismissInstall($), report, e.surface) : null
  const trouble = await read($, troubleState)
  const mend = async () => {
    await clearProblem($)
    if (trouble?.name !== 'voice-outdated') return begin()
    await offerInstall($, own, !(await hasOwnServer($, s)))
    await install()
  }
  const troubleBox = trouble !== null && isHere(trouble.id) ? drawTrouble($, s, ui, e.surface, trouble, () => void mend()) : null

  // A drawing only draws: reading starts from a press, or from turn.complete for auto-read.
  if (playing === null || !owns(playing.id) || playing.mark !== mark) {
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" alignItems="center" columnGap={1} {...airBelow(e)}>
          {placeOf(mark, reading.sentences.length) > 0
            ? [control('read', 'readOn', () => void begin()), control('restart', 'restart', () => void begin(false, true))]
            : control('read', 'read', () => void begin())}
          {gear}
        </Box>
        {noticeBox}
        {setupBox}
        {menu}
        {troubleBox}
        {drawn}
      </Box>
    )
  }

  // The player sits above the reply in every state, so it never moves as reading starts, stops or
  // the highlight changes.
  const isLong = linesOfReply(reading, widthOf(e), e.surface === 'terminal').length > WINDOW_LINES
  const playOrPause = () => void (isReading(ids, mark) ? toggle($) : begin())
  return (
    <Box flexDirection="column">
      {await drawPlayer($, s, ui, e, now, playing, { isLong, control, gear, playOrPause })}
      {setupBox}
      {menu}
      {drawPlace(ui, e, now, reading, playing, isLong) ?? drawn}
    </Box>
  )
}

/** The cells a reply has across. The editor gives those of its whole panel; a reply there has 60 to 70 pixels less. */
const widthOf = (e: ReplyEvent) => (e.viewport?.columns ?? 80) - (e.surface === 'vscode' ? 6 : 0)

/**
 * A little air under the controls and the boxes in the editor, whose clear areas have no margin of
 * their own. A terminal has whole rows only, and the desktop app's buttons bring theirs.
 */
const airBelow = (e: ReplyEvent) => (e.surface === 'vscode' ? { marginBottom: 0.4 } : {})

type Control = (key: string, which: ControlName, onPress: () => void, label?: string) => RenderElement

/**
 * A control: a Lucide icon, in the editor with a clear area to click over it (`clickArea`) and
 * in the desktop app a blank button; elsewhere a word.
 *
 * Neither can hold the icon, so it is drawn under it: in a box of no width just before
 * the button, it spills into the button's place, centred by its padding (the editor has no
 * positions and no negative margins). The editor makes a box that holds a drawn picture a
 * positioned one, stacked above the button; a transparent pixel in the button's own box
 * makes that box positioned too, and coming later it stacks on top, so a click anywhere on
 * the control lands on the button. Checked in Chrome against the editor's own CSS.
 */
function controlsOf(ui: UI, surface: ReplyEvent['surface']): Control {
  const { Box, Button } = ui
  // Icons where the surface draws SVG and lays a box over another: the editor and the desktop app.
  const Svg = (surface === 'vscode' || surface === 'desktop') && 'Svg' in ui ? ui.Svg : undefined
  return (key, which, onPress, label) => {
    const { icon, name, word } = CONTROLS[which]
    if (Svg === undefined) return <Button key={key} plain dimColor label={label ?? word} onPress={onPress} />
    const source = iconSvg(icon, { size: ICON, isSpinning: which === 'loading' })
    return (
      <Box flexDirection="row" flexWrap="nowrap" alignItems="center">
        <Box width={0} flexShrink={0}>
          <Box flexShrink={0} paddingLeft={surface === 'vscode' ? EDITOR_INSET : ICON_INSET}>
            <Svg source={source} alt={name} width={ICON} height={ICON} />
          </Box>
        </Box>
        <Box flexDirection="row" flexWrap="nowrap" alignItems="center">
          {surface === 'vscode' ? (
            <Box borderStyle="round" borderDimColor width={CONTROL_WIDTH} height={1} flexShrink={0} overflow="hidden">
              {clickArea(ui, key, name, onPress)}
            </Box>
          ) : (
            <Button key={key} dimColor label={label ?? name} onPress={onPress}>
              {ROOM}
            </Button>
          )}
          {/* A space, not "": where the editor cannot draw, an empty alt shows its own notice. */}
          <Svg source={LIFT} alt=" " width={1} height={1} />
        </Box>
      </Box>
    )
  }
}

/** The settings menu. */
async function drawMenu($: $, s: Settings, ui: UI, e: ReplyEvent, now: Now): Promise<RenderElement> {
  const { Box, Text } = ui
  const isEditor = e.surface === 'vscode'
  const rowGap = isEditor ? ROW_GAP : e.surface === 'terminal' ? 0 : 1
  // A terminal gives a field under a reply no keys: what is typed goes to the prompt. The panel's
  // has them. The opening is the press's own, as one it does not wait for counts as unasked.
  const openForCode = async () => {
    const opened = await openPanel($, 25, true)
    if (opened?.isPlaced === false) $.ui.toast(`The panel could not open (${opened.reason})`)
  }
  const code = { say: (text: string) => $.ui.toast(text), ...(e.surface === 'terminal' ? { open: openForCode } : {}) }
  const rows = settingsRows(ui, e.surface, now, picksFor($, s, now), code)
  return (
    <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} marginTop={isEditor ? 0.4 : 1} rowGap={isEditor ? 0.6 : 1} {...framePad(e.surface)} {...airBelow(e)}>
      {settingsGroups(
        ui,
        e.surface,
        rows.reading,
        rows.looks,
        advancedSection(ui, e.surface, rows.advanced, await read($, advancedState), () => void update($, advancedState, isOpen => !isOpen), rowGap),
        rowGap,
      )}
      {e.surface === 'terminal' ? <Text dimColor>/readalong: the same by keyboard</Text> : null}
    </Box>
  )
}

/** Why this reply was not read at once, and a button to read what can be read of it. */
async function drawNotice($: $, s: Settings, ui: UI, e: ReplyEvent, notice: NonNullable<Notice>, readAnyway: () => void): Promise<RenderElement> {
  const { Box, Button, Text } = ui
  const isEditor = e.surface === 'vscode'
  return (
    <Box flexDirection="column" rowGap={isEditor ? 0.4 : 1} borderStyle="round" borderDimColor paddingX={1} marginTop={isEditor ? 0.4 : 1} {...framePad(e.surface)} {...airBelow(e)}>
      <Text>{`This reply looks ${notice.language}, and ${await whyUnread($, s)}.${notice.hasRest ? (await hasOwnServer($, s)) ? '' : ' The sentences in a language it reads can be read.' : ''}`}</Text>
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        {notice.hasRest ? <Button key="notice:read" label={(await hasOwnServer($, s)) ? 'Read it anyway' : 'Read the rest'} onPress={readAnyway} /> : null}
        <Button key="notice:close" label="Close" dimColor onPress={() => void update($, noticeState, () => null)} />
      </Box>
    </Box>
  )
}

/**
 * The player: pause, back, next, stop, the window's switch where the reply is long enough to have
 * one, the settings, the speed and the place. A shorter reply is drawn whole either way, so a
 * switch would change nothing.
 *
 * Pause comes first as the button that began the reading did, so it is under the mouse already: who
 * pressed by mistake presses again in the same place. Back is first for those who pick it.
 */
async function drawPlayer(
  $: $,
  s: Settings,
  ui: UI,
  e: ReplyEvent,
  now: Now,
  playing: NonNullable<Player>,
  { isLong, control, gear, playOrPause }: { isLong: boolean; control: Control; gear: RenderElement; playOrPause: () => void },
): Promise<RenderElement> {
  const { Box, Text } = ui
  const isTerminal = e.surface === 'terminal'
  const isBusy = playing.phase === 'loading' || playing.phase === 'starting'
  const hasIcons = (e.surface === 'vscode' || e.surface === 'desktop') && 'Svg' in ui
  // Where there are no icons, the word goes beside the spinner, which alone does not say what a press does.
  const spinnerFrame = isBusy && !hasIcons ? `${SPINNER[(await read($, frame)) % SPINNER.length]} ${CONTROLS.loading.word}` : undefined
  const switchView = () => void pick($, s, 'view', now.view === 'window' ? 'whole' : 'window')
  const back = control('previous', 'previous', () => void step($, -1))
  const pause = control('read', isBusy ? 'loading' : playing.phase === 'paused' ? 'resume' : 'pause', playOrPause, spinnerFrame)
  // Gaps in cells: the editor reads a number as `ch` and ignores the named steps.
  return (
    <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={3} rowGap={isTerminal ? 0 : 0.4} {...airBelow(e)}>
      <Box flexDirection="row" alignItems="center" columnGap={1}>
        {now.playFirst ? [pause, back] : [back, pause]}
        {control('next', 'next', () => void step($, 1))}
        {control('stop', 'stop', () => void stop($))}
        {isLong ? control('view', now.view === 'window' ? 'whole' : 'window', switchView) : null}
        {gear}
      </Box>
      <Box flexDirection="row" alignItems="center" columnGap={1}>
        {control('slower', 'slower', () => void nudgeSpeed($, s, -1))}
        <Text dimColor tabular>
          {speedLabel(now.speed)}
        </Text>
        {control('faster', 'faster', () => void nudgeSpeed($, s, 1))}
      </Box>
      {/* The terminal passes clicks only in its fullscreen layout; the shortcut works in both. */}
      {isTerminal ? <Text dimColor>{`${await shortcut($)} to ${playing.phase === 'paused' ? 'play' : 'pause'}`}</Text> : null}
      <Text dimColor tabular>
        {`${Math.min(playing.index + 1, playing.count)} / ${playing.count}`}
      </Text>
      {playing.phase === 'starting' ? <Text dimColor>Starting the voice…</Text> : null}
    </Box>
  )
}

/** The reply while it is read, its place lit: in the window where it is long, else whole. Null where the sentence read is not in it. */
function drawPlace(ui: UI, e: ReplyEvent, now: Now, reading: Reading, playing: NonNullable<Player>, isLong: boolean): RenderElement | null {
  const sentence = reading.sentences[Math.min(playing.index, reading.sentences.length - 1)]
  const block = sentence === undefined ? undefined : reading.blocks[sentence.block]
  if (sentence === undefined || block === undefined) return null
  const place = { reading, sentence, block, lit: litSpan(now, playing, block, sentence) }
  const isTerminal = e.surface === 'terminal'
  const pen = penOf(ui, isTerminal, now)
  const isWindowed = isLong && now.view === 'window'
  // A sentence taller than the window is followed as it is said, word by word or not.
  const isTall = isWindowed && isTallerThanWindow(reading, sentence.block, place.lit, widthOf(e), isTerminal)
  const starts = isTall ? wordsOf(block, sentence).map(([from]) => from) : []
  noteMoves(playing.id, playing.index, movesOf(reading, sentence.block, place.lit, starts, widthOf(e), isTerminal))
  const said = starts[Math.min(wordNow(playing.id, playing.index) ?? playing.word ?? playing.guess ?? 0, starts.length - 1)]
  const view = isWindowed ? windowOf(reading, sentence.block, place.lit, widthOf(e), isTerminal, said) : ({ kind: 'whole' } as const)
  return view.kind === 'window' ? drawWindow(ui, e, place, pen, view) : drawWhole(ui, e, place, pen)
}

/** Where the reading is: its sentence, that sentence's block, and what of the block is lit, [from, to). */
type Place = { reading: Reading; sentence: Sentence; block: Block; lit: readonly [number, number] }

/**
 * What is lit: the sentence; or, following words, the word being said, and before the sentence
 * plays its first word, where it starts, once the server is known to time words. Until then, or
 * with a server that times none, the sentence, as without.
 */
function litSpan(now: Now, playing: NonNullable<Player>, block: Block, sentence: Sentence): readonly [number, number] {
  const words = now.follow === 'word' ? wordsOf(block, sentence) : []
  const wordAt = playing.word ?? (playing.phase !== 'playing' && playing.isTimed ? 0 : undefined)
  return (wordAt === undefined ? undefined : words[Math.min(wordAt, words.length - 1)]) ?? [sentence.start, sentence.end]
}

type Pen = ReturnType<typeof penOf>

/** An empty quote, in Markdown: nothing is drawn of it, but the look's own air, which it keeps under a heading. */
const AIR = '\n\n>'

/**
 * How the text of a reply being read is drawn. With the highlight off the reply is still drawn
 * here, only unmarked: drawn one way while it is read, it keeps its height whatever the highlight.
 */
export function penOf({ Box, Markdown, Text }: UI, isTerminal: boolean, now: Now) {
  const lit = now.highlight === 'off' ? {} : litBy(now.highlight, now.highlightColor)
  // What has been read and what is being read stand out; the text after it, not read yet, is dim
  // unless the setting says plain.
  const ahead = now.unread === 'dim' ? { dimColor: true } : {}
  // The editor's new look has a colour of its own for dim text, too close to plain; text whose colour
  // is named it draws at 65%, as its old look does. A link too: in its own colour it would be too faint.
  const faint = now.unread === 'dim' && !isTerminal ? { ...ahead, color: 'text' } : ahead
  /**
   * What a block that Markdown draws, by its source, wears while it is ahead: a code block nothing.
   * Its colours, made fainter, are hard to read, and it is never read aloud.
   */
  const aheadDrawn = (source: string) => (/^\s*(`{3,}|~{3,})/.test(source) ? {} : ahead)
  /**
   * A block's pieces as drawn: styled, the lit one marked, and those not read yet dim where `isAhead`
   * says, but for code: a file's name has a colour of its own, too faint to read once dimmed.
   */
  const drawPieces = (pieces: readonly Piece[], isAhead: (piece: Piece) => boolean) =>
    pieces.map(piece => {
      const own = styleOf(piece, isTerminal)
      if (piece.isLit && now.highlight === 'underline') {
        // The line is drawn in the outer text's colour, and the words in their own. A link's own
        // line, in its colour, would lie over this one.
        const { underline: _, ...words } = own
        return (
          <Text {...lit}>
            <Text color="text" {...words}>
              {piece.text}
            </Text>
          </Text>
        )
      }
      const props = { ...own, ...(piece.isLit ? lit : {}), ...(isAhead(piece) && !piece.style.isCode ? faint : {}) }
      return Object.keys(props).length === 0 ? piece.text : <Text {...props}>{piece.text}</Text>
    })
  /**
   * A block of text drawn as a row: its indent, quote bar and marker, then its text. The
   * terminal's Markdown marks a list item `- `, a task `- [ ] `: the row wears the same.
   */
  const row = (b: Block, text: ReturnType<typeof drawPieces>, gaps: { marginTop?: number; marginBottom?: number } = {}, isAhead = false) => {
    const marker = isTerminal ? terminalMarker(b.marker) : b.marker
    return (
      <Box flexDirection="row" {...(isTerminal ? {} : { flexWrap: 'nowrap' as const })} flexShrink={0} {...gaps} paddingLeft={b.indent + (b.marker !== '' && !isTerminal ? 2 : 0)}>
        {b.isQuote ? <Text dimColor>{'▎ '}</Text> : null}
        {/* A list item not read yet has its marker dim with its text, as Markdown draws it. */}
        {marker !== '' ? <Text {...(isAhead ? faint : {})}>{marker}</Text> : null}
        {/* In the editor, just what the marker leaves: a long item would squeeze its marker, a word wider than the panel widen the text. */}
        <Box flexGrow={1} flexShrink={1} {...(isTerminal ? {} : { flexDirection: 'column' as const, width: 0 })}>
          {b.isHeading ? <Text weight="bold">{text}</Text> : <Text>{text}</Text>}
        </Box>
      </Box>
    )
  }
  /** A block that is drawn and not read (code, a table, maths, a rule), by Markdown, dim where it comes after what is read. */
  const silent = (b: Block, lines: readonly string[], isAhead: boolean) => {
    const source = lines.slice(b.from, b.to)
    const dim = isAhead ? aheadDrawn(source[0] ?? '') : {}
    // In a list item it is indented, which Markdown drawn alone reads as text in a code block of its own.
    const lead = /^\s*/.exec(source[0] ?? '')?.[0] ?? ''
    if (isTerminal || lead === '') return <Markdown text={source.join('\n')} {...dim} />
    const atMargin = source.map(line => (line.startsWith(lead) ? line.slice(lead.length) : line.trimStart()))
    return (
      <Box flexDirection="column" paddingLeft={lead.replace(/\t/g, '    ').length}>
        <Markdown text={atMargin.join('\n')} {...dim} />
      </Box>
    )
  }
  /**
   * A heading by Markdown, at the size the look gives it, which no Text has. Markdown marks no words
   * of its own, so while a heading is read all of it is marked: a line under it in the highlight's
   * colour, on a faint patch of the same.
   *
   * The mark is in a column of no width beside the heading, as tall as the heading however many lines
   * it takes, and spills over it, cut where its words end. An empty heading at the column's foot is
   * just as tall as the air under the words, so the line is right under them.
   */
  const title = (b: Block, lines: readonly string[], marginTop: number, isAhead: boolean, isRead = false) => {
    const source = (lines[b.from] ?? '').trim()
    const colour = colorHex(now.highlightColor)
    const patch = now.highlight === 'marker' ? { backgroundColor: `${colour}1F` } : {}
    return (
      <Box flexDirection="row" flexWrap="nowrap" flexShrink={0} marginTop={marginTop}>
        <Box flexDirection="row" flexWrap="nowrap" overflow="hidden">
          {isRead && now.highlight !== 'off' ? (
            <Box flexDirection="column" width={0}>
              <Box flexDirection="column" justifyContent="flex-end" flexGrow={1} width={2000} {...patch}>
                <Box height={0.11} backgroundColor={colour} />
              </Box>
              <Markdown text={(/^#+/.exec(source)?.[0] ?? '#') + AIR} />
            </Box>
          ) : null}
          <Markdown text={source + AIR} {...(isAhead ? ahead : {})} />
        </Box>
      </Box>
    )
  }
  return { ahead, drawPieces, now, row, silent, title }
}

/**
 * A long reply in its window: the blocks the window spans, each drawn from its start so its
 * lines break where they always do, the last cut after the window's last line.
 */
export function drawWindow(
  { Box, Text }: UI,
  e: ReplyEvent,
  { reading, sentence, block, lit }: Place,
  { drawPieces, row, silent }: Pen,
  view: Extract<ReturnType<typeof windowOf>, { kind: 'window' }>,
): RenderElement {
  const isTerminal = e.surface === 'terminal'
  const width = widthOf(e)
  const shown: RenderElement[] = []
  for (let i = view.from; i <= view.to; i += 1) {
    const b = reading.blocks[i]
    if (b === undefined) continue
    const marginTop = i > view.from && isGapBefore(reading, i) ? 1 : 0
    const lines = i === view.to ? view.toLines : null
    // The window's last line is the blank row before this block: that row alone.
    if (lines === 0) {
      shown.push(<Box flexShrink={0} height={marginTop} />)
    } else if (b.kind === 'text') {
      // Cut where its last line is counted to end. The editor's count is a guess, and a word cut in
      // two may go to another line once whole: there it waits until all of it is in, unless it is
      // several lines long.
      const room = roomOf(b, width, isTerminal)
      const cut = lines === null ? undefined : breaksOf(textOf(b), room)[lines]
      const word = textOf(b).slice(0, cut).search(/\S*$/)
      const end = cut === undefined || isTerminal || cut - word > 2 * room ? cut : word
      const pieces = i === sentence.block ? piecesOf(block, lit[0], lit[1]) : piecesOf(b, 0, 0)
      const kept = end === undefined ? pieces : piecesTo(pieces, end)
      const text = i === sentence.block ? drawPieces(kept, piece => piece.isAhead) : drawPieces(kept, () => i > sentence.block)
      shown.push(row(b, text, { marginTop }, i > sentence.block))
    } else {
      // Code, a table, maths: drawn by Markdown, whole, its lines below the window cut away. Once
      // all of it is in, the editor may make it taller than counted, never shorter: the text above
      // would drop back.
      const counted = isTerminal ? 0 : silentHeight(b, reading.lines, width, isTerminal)
      const isAllIn = lines === null || (!isTerminal && lines >= counted)
      const height = !isAllIn ? { height: lines, overflow: 'hidden' as const } : isTerminal ? {} : { minHeight: counted }
      shown.push(
        <Box flexDirection="column" flexShrink={0} marginTop={marginTop} {...height}>
          {/* Cut, never squeezed: code squeezed grows a scrollbar, and its lines break anew beside it. */}
          <Box flexDirection="column" flexShrink={0}>
            {silent(b, reading.lines, i > sentence.block)}
          </Box>
        </Box>,
      )
    }
  }
  /** The line above or below the text: an arrow, dim and centred, where more of the reply is hidden; blank, so the text never moves, where none is. */
  const edge = (glyph: string, isShown: boolean) => (
    <Box flexDirection="row" flexShrink={0} height={1} justifyContent="center">
      {isShown ? <Text dimColor>{glyph}</Text> : null}
    </Box>
  )
  // The window: a fixed height, so the reply never grows or shrinks as it is read. Its text is
  // drawn from the top at the reply's start; further on, down to the window's last line and
  // aligned to the bottom, so the lines above that do not fit are cut away.
  return (
    <Box flexDirection="column" flexShrink={0} height={WINDOW_LINES}>
      {edge('▲', view.isMoreAbove)}
      <Box flexDirection="column" flexShrink={0} height={TEXT_LINES} overflow="hidden" justifyContent={view.isAtTop ? 'flex-start' : 'flex-end'}>
        {/* Lines fewer than the window has, as the editor may make of those counted, stay at its top. */}
        {isTerminal || view.isAtTop ? shown : <Box flexDirection="column" flexShrink={0} minHeight={TEXT_LINES}>{shown}</Box>}
      </Box>
      {edge('▼', view.isMoreBelow)}
    </Box>
  )
}

/**
 * The whole reply around the sentence being read. Every block is drawn the same way whichever is
 * read, at gaps the reply alone decides (`gapAbove`), so no line moves as the reading goes on. A
 * reply too long to draw so is Markdown around the paragraph being read.
 */
export function drawWhole(ui: UI, e: ReplyEvent, place: Place, pen: Pen): RenderElement {
  const { reading, sentence, block, lit } = place
  if (elementsOf(reading) > ELEMENTS) return drawAround(ui, e, place, pen)
  const { Box } = ui
  const isTerminal = e.surface === 'terminal'
  const { read, ahead } = blocksDrawn(ui, e, reading, pen)
  const marginTop = gapAbove(reading, sentence.block, isTerminal)
  const current =
    !isTerminal && isTitle(block)
      ? pen.title(block, reading.lines, marginTop, false, true)
      : pen.row(block, pen.drawPieces(piecesOf(block, lit[0], lit[1]), piece => piece.isAhead), { marginTop })
  return (
    <Box flexDirection="column">
      {reading.blocks.map((b, i) => (b === block ? current : i > sentence.block ? ahead(i) : read(i)))}
    </Box>
  )
}

/** The blocks of a reply as last drawn, by reply: a word read changes one block, and the rest are drawn once. */
const drawnBlocks = new WeakMap<Reading, { key: string; read: RenderElement[]; ahead: RenderElement[] }>()

/** A reply's blocks other than the one being read, read already or ahead: each drawn once for the settings and surface. */
function blocksDrawn({ Box }: UI, e: ReplyEvent, reading: Reading, { drawPieces, now, row, silent, title }: Pen) {
  const isTerminal = e.surface === 'terminal'
  const key = JSON.stringify([e.surface, now])
  const known = drawnBlocks.get(reading)
  const kept = known?.key === key ? known : { key, read: [], ahead: [] }
  drawnBlocks.set(reading, kept)
  const draw = (i: number, isAhead: boolean): RenderElement | null => {
    const b = reading.blocks[i]
    if (b === undefined) return null
    const marginTop = gapAbove(reading, i, isTerminal)
    if (!isTerminal && isTitle(b)) return title(b, reading.lines, marginTop, isAhead)
    if (b.kind === 'text') return row(b, drawPieces(piecesOf(b, 0, 0), () => isAhead), { marginTop }, isAhead)
    return (
      <Box flexDirection="column" flexShrink={0} marginTop={marginTop}>
        {silent(b, reading.lines, isAhead)}
      </Box>
    )
  }
  const from = (list: RenderElement[], isAhead: boolean) => (i: number) => {
    const drawn = list[i] ?? draw(i, isAhead)
    if (drawn !== null) list[i] = drawn
    return drawn
  }
  return { read: from(kept.read, false), ahead: from(kept.ahead, true) }
}

/** The Markdown before the paragraph being read, the paragraph itself with its place lit, then the Markdown after it. */
function drawAround({ Box, Markdown }: UI, e: ReplyEvent, { reading, block, lit }: Place, { ahead, drawPieces, row }: Pen): RenderElement {
  const isTerminal = e.surface === 'terminal'
  const current = drawPieces(piecesOf(block, lit[0], lit[1]), piece => piece.isAhead)
  const before = reading.lines.slice(0, block.from).join('\n').replace(/\s+$/, '')
  const after = reading.lines
    .slice(block.to)
    .join('\n')
    .replace(/^(\s*\n)+/, '')
    .replace(/\s+$/, '')
  // The terminal leaves a blank row between paragraphs; the editor's own spacing is tighter.
  const rowAbove = isTerminal && before !== '' && reading.lines[block.from - 1]?.trim() === '' ? 1 : 0
  const rowBelow = isTerminal && after !== '' && reading.lines[block.to]?.trim() === '' ? 1 : 0
  // Items nested under the one read keep their indent, which Markdown drawn alone would lose.
  const below = splitNested(after)
  return (
    <Box flexDirection="column">
      {before !== '' ? <Markdown text={before} /> : null}
      {row(block, current, { marginTop: rowAbove, marginBottom: rowBelow })}
      {below.nested !== '' ? (
        <Box flexDirection="column" paddingLeft={below.indent}>
          <Markdown text={below.nested} {...ahead} />
        </Box>
      ) : null}
      {below.rest === '' ? null : isTerminal && below.nested !== '' && below.isGap ? (
        <Box flexDirection="column" marginTop={1}>
          <Markdown text={below.rest} {...ahead} />
        </Box>
      ) : (
        <Markdown text={below.rest} {...ahead} />
      )}
    </Box>
  )
}

/** How a run of the active paragraph is drawn: bold, italic, struck, code, a link. */
function styleOf(run: Run, isTerminal: boolean): TextProps {
  const props: TextProps = {}
  if (run.style.isBold) props.weight = 'bold'
  if (run.style.isItalic) props.italic = true
  if (run.style.isStruck) props.strikethrough = true
  if (run.style.isCode) Object.assign(props, { color: 'permission', mono: true })
  if (run.style.isLink) Object.assign(props, { color: 'suggestion', underline: true })
  // On a grey ground, as the editor's replies have code, and in the text's colour.
  if (run.style.isCode && !isTerminal) Object.assign(props, { color: 'text', backgroundColor: 'bashMessageBackgroundColor' })
  if (run.isSilent) props.dimColor = true
  return props
}
