// The settings as the gear menu under a reply and the /readalong panel show them: their rows, and
// what a press on each choice does. picks.ts keeps them.

import type { EngineInterface, RenderElement, RenderSurface, TextProps } from 'claude-code'

import { CHEVRON, iconSvg } from './icons'
import { pick } from './picks'
import type { Now, PickName } from './picks'
import { applyMicPause, hearChime, setVoice } from './reader'
import { COLORS, colorHex, hexColor, inkOn, VOICES, voiceName } from './state'
import type { Highlight, Settings } from './state'

type $ = EngineInterface
type UI = ReturnType<EngineInterface['ui']['resolve']>

/** What a press on each choice in the menu does. */
export type Picks = { [K in Exclude<PickName, 'speed'>]: (value: Now[K]) => Promise<void> }

/** The picks, each used at once and kept; some are also heard, or change the reading under way. */
export function picksFor($: $, s: Settings, now: Now): Picks {
  const keep =
    <K extends PickName>(name: K) =>
    (value: Now[K]) =>
      pick($, s, name, value)
  return {
    autoRead: keep('autoRead'),
    readUpdates: keep('readUpdates'),
    alert: keep('alert'),
    highlight: keep('highlight'),
    follow: keep('follow'),
    unread: keep('unread'),
    view: keep('view'),
    // Said from the next reading on: the one under way goes on as it was made.
    cues: keep('cues'),
    playFirst: keep('playFirst'),
    // A chime picked is heard at once, and again when pressed again, to tell them apart by ear.
    chime: async value => {
      await pick($, s, 'chime', value)
      await hearChime($, s, value).catch(() => undefined)
    },
    micPause: async value => {
      await pick($, s, 'micPause', value)
      await applyMicPause($, value)
    },
    // With the highlight off, a colour turns the marker on, so the colour shows.
    highlightColor: async value => {
      await pick($, s, 'highlightColor', value)
      if (now.highlight === 'off') await pick($, s, 'highlight', 'marker')
    },
    // A voice picked is heard at once: the reading goes on in it, or it says hello. The hello is
    // a whole sentence with no comma: the voices are weak on a line of a few sounds, and "I'm
    // Emma" ran the two m's together.
    voice: async value => {
      await pick($, s, 'voice', value)
      await setVoice($, s, value, `My name is ${voiceName(value)} and I will read for you.`, now.speed)
    },
  }
}

/**
 * How the sentence being read is drawn, in a colour named or `#RRGGBB`: a marker behind it, its
 * text dark or white to stay readable; or a line under it, whose words are drawn inside in their
 * own colour (reply.tsx): in this one, yellow words on a light page could not be read. The same in
 * light and dark themes.
 */
export function litBy(highlight: Exclude<Highlight, 'off'>, color: string): TextProps {
  const hex = colorHex(color)
  if (highlight === 'marker') return { backgroundColor: hex, color: inkOn(hex) }
  return { underline: true, color: hex }
}

/**
 * A transparent pixel. The editor makes a box that holds a drawn picture a positioned one, which
 * stacks above any box that is not; one beside each button or clear area lifts it over its icon.
 */
export const LIFT = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill-opacity="0"/></svg>'

/**
 * The dot on the choice in force. The editor's button has a border of 1 pixel and 8 of air before
 * its word, whatever the font. `DOT_ROOM`, a hair space that starts the word of every choice, chosen
 * or not, adds to that air, so the dot has as much of it on its left as on its right. The picture is
 * the dot, after the air on its left; `DOT_INSET`, in `ch`, is its half of the hair space.
 */
const DOT = { width: 8, height: 4 }
const DOT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${DOT.width}" height="${DOT.height}"><circle cx="5" cy="2" r="1.7" fill="currentColor"/></svg>`
const DOT_ROOM = '\u200a'
const DOT_INSET = 0.1

/** Between two choices in words in the editor, in `ch`: less than between colours, to make up for the dot's room, so no row is longer for it. */
const WORDS_GAP = 0.4

/** How wide a colour is in the editor, in `ch`: the six of them fit on one line of a narrow panel. */
const SWATCH_WIDTH = 3.2

/** How wide a control is in the editor, in `ch`: the box round a clear area, whatever the size of its text. */
export const CONTROL_WIDTH = 4.2

/**
 * In the editor, a row's name and each of its choices sit in a box of this one height, in lines,
 * each at the middle of its own. So they are level whatever the height of a button, which changes
 * with Claude Code's version, its look and the font: a distance measured on one is wrong on the
 * next. A row cannot level them, as the editor keeps a button at its row's top whatever
 * `alignItems` says; a column can. The height has room for the taller look's button and its margins.
 */
const LEVEL = { flexDirection: 'column', justifyContent: 'center', minHeight: 1.5 } as const

/** What goes between two rows in the editor, in lines: little, as each has air of its own round its buttons. */
export const ROW_GAP = 0.2

/** The air inside a frame, above and below what it holds: the editor draws none, and the buttons touched the line. */
export function framePad(surface: RenderSurface): { paddingY?: number } {
  return surface === 'vscode' ? { paddingY: 0.4 } : {}
}

/** How wide the column of names is, in `ch`. In a terminal a letter takes a whole one, and the longest name has eleven. */
export const nameWidth = (surface: RenderSurface) => (surface === 'terminal' ? 11 : 10)

/** A row's name, in the column of names. */
export function rowName({ Box, Text }: UI, surface: RenderSurface, name: string): RenderElement {
  return (
    <Box width={nameWidth(surface)} flexShrink={0} {...(surface === 'vscode' ? LEVEL : {})}>
      <Text dimColor>{name}</Text>
    </Box>
  )
}

/** One thing in a row, a choice or a few words, level with the row's name. Words may shrink, to wrap in a narrow panel. */
export function levelled({ Box }: UI, surface: RenderSurface, key: string, held: RenderElement, flexShrink = 0): RenderElement {
  if (surface !== 'vscode') return held
  return (
    <Box key={`level:${key}`} {...LEVEL} flexShrink={flexShrink}>
      {held}
    </Box>
  )
}

/** What a clear area holds after its name: more unbreakable blanks than any box round one is wide. */
const BLANKS = '\u00a0'.repeat(60)

/**
 * A clear area to click in the editor, for a box of a set width, one row high, that cuts off what spills: laid over
 * an icon or a colour, it leaves it in sight.
 *
 * A Button would not: Claude Code's newer look fills one with an opaque grey while the mouse is
 * over it, and a button holds plain text only, so whatever is drawn beneath it goes blank. A link
 * in Markdown is as clickable, by mouse and keyboard, and is never filled. Its first line is
 * empty: all the row shows. Its name is on the next one, which the box cuts off with the link's
 * underline, for a screen reader to say, with blanks to make the area as wide as the box. Not a
 * heading, which would lower the line as well: a screen reader goes from turn to turn by those.
 * The editor shows the link's address while the mouse rests on it, so the address is the name.
 */
export function clickArea({ Markdown }: UI, key: string, name: string, onPress: () => void): RenderElement {
  return <Markdown key={key} text={`[\\\n${name.replace(/ /g, '\u00a0')}${BLANKS}](file:${encodeURIComponent(` ${name}`)})`} onLinkPress={onPress} />
}

/** The grey of the Advanced banner in the desktop app: see-through, so it shows on a light page and a dark one alike. */
const BANNER = '#80808033'

/**
 * The settings few people need, folded away under a banner as wide as the menu, in the menu and
 * the `/readalong` panel alike. Its arrow points right while they are folded, and down at them
 * while they show.
 *
 * The editor draws a button's label in place of what it holds, so the label has the arrow too. Its
 * button is only as wide as that label, so there the banner is left out, as the grey beside the
 * button would look like part of it and do nothing: an icon and the name, with a clear area to
 * click over them (`clickArea`).
 */
export function advancedSection(ui: UI, surface: RenderSurface, rows: RenderElement[], isOpen: boolean, toggle: () => void, rowGap: number): RenderElement {
  const { Box, Button, Text } = ui
  const isDesktop = surface === 'desktop'
  const Svg = isDesktop && 'Svg' in ui ? ui.Svg : undefined
  const arrow = isOpen ? '▾' : '▸'
  if (surface === 'vscode' && 'Svg' in ui) {
    return (
      <Box key="advanced" flexDirection="column" rowGap={isOpen ? rowGap : 0}>
        {/* As tall as any row, so the rows stay level with those of a group beside it. */}
        <Box flexDirection="row" flexWrap="nowrap" alignItems="center" minHeight={LEVEL.minHeight}>
          <Box width={0} flexShrink={0}>
            <Box flexDirection="row" flexWrap="nowrap" flexShrink={0} alignItems="center" columnGap={1}>
              <ui.Svg source={iconSvg(isOpen ? 'chevron-down' : 'chevron-right', { size: 10, viewBox: CHEVRON })} alt=" " width={10} height={10} />
              <Text>Advanced</Text>
            </Box>
          </Box>
          <Box flexDirection="row" flexWrap="nowrap" alignItems="center">
            <Box width={12} height={1} flexShrink={0} overflow="hidden">
              {clickArea(ui, 'advanced:toggle', isOpen ? 'Hide the advanced settings' : 'Show the advanced settings', toggle)}
            </Box>
            <ui.Svg source={LIFT} alt=" " width={1} height={1} />
          </Box>
        </Box>
        {isOpen ? rows : null}
      </Box>
    )
  }
  return (
    <Box key="advanced" flexDirection="column" rowGap={isOpen ? rowGap : 0} marginTop="xs">
      <Box
        flexDirection="column"
        {...(isDesktop
          ? { backgroundColor: BANNER, borderStyle: 'round', borderDimColor: true, padding: 0 }
          : { backgroundColor: 'userMessageBackground' })}
      >
        <Button key="advanced:toggle" plain label={`${arrow} Advanced`} onPress={toggle}>
          <Box flexDirection="row" alignItems="center" columnGap="xs" paddingX="sm" paddingY="xs">
            {Svg === undefined ? <Text>{arrow}</Text> : <Svg source={iconSvg(isOpen ? 'chevron-down' : 'chevron-right')} alt=" " width={16} height={16} />}
            <Text>Advanced</Text>
          </Box>
        </Button>
      </Box>
      {isOpen ? rows : null}
    </Box>
  )
}

/** The narrowest a row's choices are drawn beside its name in the editor, in `ch`. */
const CHOICES_WIDTH = 22

/** How wide a group of settings is before it grows, in `ch`: its longest row, or in a terminal the colours on two lines. */
const GROUP_WIDTH = { vscode: 39, terminal: 50 }

/**
 * The settings' three groups, arranged by the room there is, with no width to compare: each is a
 * box of one width that grows, in a row that wraps. So they stand three across in a wide panel, as
 * under the editor, two in a middling one, and one under another in a side bar, at once as it is
 * dragged; and being alike, their columns line up.
 *
 * The desktop app's and the phone's buttons are of a width not known here: there the first two take
 * what they need, and the advanced ones have the whole row.
 */
export function settingsGroups(
  { Box }: UI,
  surface: RenderSurface,
  reading: RenderElement[],
  looks: RenderElement[],
  advanced: RenderElement,
  rowGap: number,
): RenderElement {
  if (surface !== 'vscode' && surface !== 'terminal') {
    return (
      <Box key="groups" flexDirection="column" rowGap={rowGap}>
        <Box flexDirection="row" flexWrap="wrap" columnGap={4} rowGap={rowGap}>
          <Box flexDirection="column" rowGap={rowGap} minWidth={26}>
            {reading}
          </Box>
          <Box flexDirection="column" rowGap={rowGap} flexGrow={1} flexShrink={1}>
            {looks}
          </Box>
        </Box>
        {advanced}
      </Box>
    )
  }
  const group = (key: string, held: RenderElement | RenderElement[]) => (
    <Box key={`group:${key}`} flexDirection="column" rowGap={rowGap} width={GROUP_WIDTH[surface]} flexGrow={1} flexShrink={1}>
      {held}
    </Box>
  )
  return (
    <Box key="groups" flexDirection="row" flexWrap="wrap" alignItems="flex-start" columnGap={3} rowGap={rowGap}>
      {group('reading', reading)}
      {group('looks', looks)}
      {group('advanced', advanced)}
    </Box>
  )
}

/**
 * How the field for a colour's code is worked: `say` tells of a wrong one, and `open`, where a
 * field would have no keys, opens the panel on the one there, which `isFirst` marks: it is brought
 * into view, and says to click it, as after a press under a reply the prompt keeps the keys.
 */
type CodeField = { say: (text: string) => void; isFirst?: boolean; open?: () => Promise<unknown> }

/**
 * The settings as rows, in three groups: what is read and by whom, how it is shown, and the
 * advanced ones, which `advancedSection` folds away. The gear menu and the `/readalong` panel
 * show the same rows. A row says what it is in a word, and an advanced one in a few: the README
 * explains them.
 */
export function settingsRows(
  ui: UI,
  surface: RenderSurface,
  now: Now,
  picks: Picks,
  code: CodeField,
): { reading: RenderElement[]; looks: RenderElement[]; advanced: RenderElement[] } {
  const { Box, Button, Text, Input } = ui

  /**
   * A row's name, then its choices in a box of their own: where the reply or the panel is too
   * narrow for them all, the rest go under the first choice, not under the name. The name stays
   * by the first line of choices. `hint`, a few quiet words after them, says what they are about.
   * In the editor, where the choices would have under `CHOICES_WIDTH`, they go under the name.
   */
  const named = (key: string, name: string, choices: RenderElement[], hint?: string, gap = 0.6): RenderElement => (
    <Box key={`row:${key}`} flexDirection="row" flexWrap={surface === 'vscode' ? 'wrap' : 'nowrap'} alignItems={surface === 'desktop' ? 'center' : 'flex-start'} columnGap={1}>
      {rowName(ui, surface, name)}
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={surface === 'vscode' ? gap : 1} flexGrow={1} flexShrink={1} {...(surface === 'vscode' ? { width: CHOICES_WIDTH } : {})}>
        {choices}
        {hint === undefined ? null : levelled(ui, surface, `${key}:hint`, <Box paddingLeft={surface === 'vscode' ? 0.6 - gap : 0}><Text key={`${key}:hint`} dimColor>{hint}</Text></Box>, 1)}
      </Box>
    </Box>
  )

  /**
   * A choice's label: the one in force says so in words, as colour alone marks it to the eye. The
   * editor draws the label itself in the button, so there it is the word alone, and `dotted` says so.
   */
  const labelled = (word: string, isChosen: boolean) => (surface === 'vscode' ? `${DOT_ROOM}${word}` : isChosen ? `${word}, selected` : word)

  /**
   * In the editor, a choice's button with the dot of the one in force, as on a colour, for the eye
   * that sees no difference between its two greys; a screen reader says "Selected" before the word.
   * The dot is in a box of no width, over the air the button has before its word: every choice has
   * the same air, so a pick moves nothing. It is drawn in the text's colour.
   */
  const dotted = (button: RenderElement, isChosen: boolean) =>
    surface !== 'vscode' || !('Svg' in ui) ? (
      button
    ) : (
      <Box flexDirection="row" flexWrap="nowrap" alignItems="center">
        <Box width={0} flexShrink={0}>
          {isChosen ? (
            <Box flexShrink={0} paddingLeft={DOT_INSET}>
              <ui.Svg source={DOT_SVG} alt="Selected" width={DOT.width} height={DOT.height} />
            </Box>
          ) : null}
        </Box>
        {button}
      </Box>
    )

  /** One row: its name, then a button per choice, the one in force marked. */
  const row = <T extends string | boolean>(
    key: string,
    name: string,
    choices: ReadonlyArray<readonly [T, string]>,
    value: T,
    pick: (value: T) => Promise<void>,
    hint?: string,
  ): RenderElement =>
    named(
      key,
      name,
      choices.map(([choice, word]) => {
        // The choice in force in Claude's orange, the rest dim. Every choice is built alike and
        // only its colour changes, so a press restyles the button in place instead of replacing
        // it, which shifted the panel's scroll; not bold, which would widen it and move the rest.
        const isChosen = choice === value
        return levelled(
          ui,
          surface,
          `${key}:${word}`,
          dotted(
            <Button key={`${key}:${word}`} label={labelled(word, isChosen)} dimColor={!isChosen} onPress={() => void pick(choice)}>
              <Text color={isChosen ? 'claude' : undefined} dimColor={!isChosen}>
                {word}
              </Text>
            </Button>,
            isChosen,
          ),
        )
      }),
      hint,
      WORDS_GAP,
    )
  const onOff = [
    [true, 'On'],
    [false, 'Off'],
  ] as const

  // The three voices by name; a voice of the user's own set in /config, by its id, after them.
  const voices: Array<readonly [string, string]> = VOICES.map(v => [v.id, v.name] as const)
  if (!VOICES.some(v => v.id === now.voice)) voices.push([now.voice, now.voice])

  /**
   * The colour row: a swatch per colour. A `#RRGGBB` set in /config or the panel that no swatch
   * matches is offered as one more swatch, at the end.
   *
   * In the editor a swatch is its colour and nothing else: a box of that colour, with a clear
   * area to click over it (`clickArea`). The one in force has a border in the text colour, which
   * alone is lost on a light swatch, and the dot below. The dot sits in a box of no width before
   * the clear area, so it is under it, and takes no click. `alignItems` keeps the clear area its own
   * height: squeezed to the box's, it scrolls, and the editor draws a scrollbar over the colour.
   *
   * Elsewhere the colour is a chip inside the button, beside its name. Everywhere the one in force
   * holds a dot in an ink readable on it; every chip holds a dot, the rest drawn in the chip's own
   * colour, so a pick changes colours, never widths.
   */
  const isEditor = surface === 'vscode'
  const chip = surface === 'terminal' ? ' ● ' : ' • '
  const nowHex = colorHex(now.highlightColor)
  const swatches: ReadonlyArray<readonly [string, string, string]> = [
    ...Object.entries(COLORS).map(([name, hex]) => [name, name.charAt(0).toUpperCase() + name.slice(1), hex] as const),
    ...(Object.values(COLORS).some(hex => hex === nowHex) ? [] : [[nowHex, nowHex, nowHex] as const]),
  ]
  const colorRow = named(
    'color',
    'Colour',
    swatches.map(([value, word, hex]) => {
      const isChosen = hex === nowHex
      if (isEditor) {
        return levelled(
          ui,
          surface,
          `color:${word}`,
          <Box key={`swatch:${word}`} backgroundColor={hex} borderStyle="round" borderColor={isChosen ? 'text' : hex} flexWrap="nowrap" alignItems="flex-start" width={SWATCH_WIDTH} height={1} flexShrink={0} overflow="hidden">
            <Box width={0} flexShrink={0}>
              <Box width={SWATCH_WIDTH} flexShrink={0} justifyContent="center">
                <Text color={isChosen ? inkOn(hex) : hex}>●</Text>
              </Box>
            </Box>
            {clickArea(ui, `color:${word}`, isChosen ? `${word} selected` : word, () => void picks.highlightColor(value))}
          </Box>,
        )
      }
      return levelled(
        ui,
        surface,
        `color:${word}`,
        <Button key={`color:${word}`} label={labelled(word, isChosen)} dimColor={!isChosen} onPress={() => void picks.highlightColor(value)}>
          <Text backgroundColor={hex} color={isChosen ? inkOn(hex) : hex}>
            {chip}
          </Text>
          <Text color={isChosen ? 'claude' : undefined} dimColor={!isChosen}>
            {word}
          </Text>
        </Button>,
      )
    }),
  )

  const reading = [
    // Two settings in one row, as the second means nothing without the first.
    row(
      'autoRead',
      'Auto-read',
      [
        ['answers', 'Answers'],
        ['all', 'All'],
        ['off', 'Off'],
      ] as const,
      !now.autoRead ? 'off' : now.readUpdates ? 'all' : 'answers',
      async value => {
        if (value !== 'off') await picks.readUpdates(value === 'all')
        await picks.autoRead(value !== 'off')
      },
    ),
    row(
      'chime',
      'Chime',
      [
        ['rise', 'Rise'],
        ['ripple', 'Ripple'],
        ['chord', 'Chord'],
        ['off', 'Off'],
      ] as const,
      now.chime,
      picks.chime,
    ),
    row('voice', 'Voice', voices, now.voice, picks.voice),
  ]
  const looks = [
    row(
      'highlight',
      'Highlight',
      [
        ['marker', 'Marker'],
        ['underline', 'Underline'],
        ['off', 'Off'],
      ] as const,
      now.highlight,
      picks.highlight,
    ),
    // Beside the highlight, which is what it colours.
    colorRow,
    row(
      'follow',
      'Follow',
      [
        ['sentence', 'Sentence'],
        ['word', 'Word'],
      ] as const,
      now.follow,
      picks.follow,
    ),
    row(
      'unread',
      'Unread',
      [
        ['dim', 'Dim'],
        ['plain', 'Plain'],
      ] as const,
      now.unread,
      picks.unread,
    ),
  ]
  // A colour of one's own: its hex code, typed; one that is not a colour is said so, and kept out.
  const useHex = (typed: string) => {
    const hex = hexColor(typed)
    if (hex === undefined) return code.say(`"${typed.trim()}" is not a colour: type # and six hex digits, such as #FFB3C7`)
    void picks.highlightColor(hex)
  }
  const advanced = [
    // Here rather than under Auto-read: one more row there cuts the panel's last line, its keys, off in a terminal.
    row('alert', 'Alert', onOff, now.alert, picks.alert, 'if Claude waits'),
    row(
      'micPause',
      'Microphone',
      [
        [true, 'Pause'],
        [false, 'Ignore'],
      ] as const,
      now.micPause,
      picks.micPause,
      'if an app listens',
    ),
    row(
      'cues',
      'Skipped',
      [
        [true, 'Say'],
        [false, 'Silent'],
      ] as const,
      now.cues,
      picks.cues,
      'code, tables, links',
    ),
    // Whether play and pause stay first in the player, or the previous sentence comes before them (reply.tsx).
    row(
      'playFirst',
      'Play button',
      [
        [true, 'Always first'],
        [false, 'Can move'],
      ] as const,
      now.playFirst,
      picks.playFirst,
    ),
    // The player's switch, for a terminal, whose clicks reach the player in one of its two layouts alone.
    ...(surface === 'terminal'
      ? [
          row(
            'view',
            'Long reply',
            [
              ['window', 'Window'],
              ['whole', 'Whole'],
            ] as const,
            now.view,
            picks.view,
          ),
        ]
      : []),
    named('custom', 'Own colour', [
      levelled(
        ui,
        surface,
        'custom',
        code.open === undefined ? (
          <Box key="custom" width={26}>
            <Input key="custom-color" placeholder={code.isFirst === true ? 'Click, then #FFB3C7' : '#FFB3C7'} submitLabel="Use" onSubmit={useHex} {...(code.isFirst === true ? { autoFocus: true } : {})} />
          </Box>
        ) : (
          <Button key="custom:open" dimColor label="Type a code…" onPress={code.open}>
            <Text dimColor>Type a code…</Text>
          </Button>
        ),
      ),
    ]),
  ]
  return { reading, looks, advanced }
}
