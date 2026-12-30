// The settings picked in the gear menu under a reply or in the /readalong panel: what is in force
// now, the picks that change it, and the rows both places draw them with.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderSurface, TextProps } from 'claude-code'

import { iconSvg } from './icons'
import { applyMicPause, hearChime, setVoice } from './reader'
import { COLORS, colorHex, colorSetting, hexColor, inkOn, isChime, isFollow, isHighlight, isUnread, isView, VOICES, voiceName } from './state'
import type { Chime, Follow, Highlight, Settings, Unread, View } from './state'

type $ = EngineInterface
type UI = ReturnType<EngineInterface['ui']['resolve']>

// The engine reads each file's state values off its source, so each file names its own.
const pickedSpeed = atom({ plugin: 'readalong', key: 'speed' } as const, null)
const autoReadState = atom({ plugin: 'readalong', key: 'autoRead' } as const, null)
const chimeState = atom({ plugin: 'readalong', key: 'chimeSound' } as const, null)
const micPauseState = atom({ plugin: 'readalong', key: 'micPause' } as const, null)
const cuesState = atom({ plugin: 'readalong', key: 'cues' } as const, null)
const lettersState = atom({ plugin: 'readalong', key: 'letters' } as const, null)
const highlightState = atom({ plugin: 'readalong', key: 'highlight' } as const, null)
const highlightColorState = atom({ plugin: 'readalong', key: 'highlightColor' } as const, null)
const followState = atom({ plugin: 'readalong', key: 'follow' } as const, null)
const unreadState = atom({ plugin: 'readalong', key: 'unread' } as const, null)
const viewState = atom({ plugin: 'readalong', key: 'view' } as const, null)
const voiceState = atom({ plugin: 'readalong', key: 'voice' } as const, null)

/** How a pick is kept in `$.store`: with the `/config` value it was made under, so a later change there wins. */
type Kept = { value?: unknown; configured?: unknown } | undefined

/** What is in force: each setting as last picked, or as configured where none was picked. */
export type Now = {
  autoRead: boolean
  chime: Chime
  micPause: boolean
  cues: boolean
  letters: boolean
  highlight: Highlight
  color: string
  follow: Follow
  unread: Unread
  view: View
  voice: string
  speed: number
}

export async function settingsNow($: $, s: Settings): Promise<Now> {
  return {
    autoRead: (await read($, autoReadState)) ?? s.autoRead,
    chime: (await read($, chimeState)) ?? s.chime,
    micPause: (await read($, micPauseState)) ?? s.micPause,
    cues: (await read($, cuesState)) ?? s.cues,
    letters: (await read($, lettersState)) ?? s.letters,
    highlight: (await read($, highlightState)) ?? s.highlight,
    color: (await read($, highlightColorState)) ?? s.highlightColor,
    follow: (await read($, followState)) ?? s.follow,
    unread: (await read($, unreadState)) ?? s.unread,
    view: (await read($, viewState)) ?? 'window',
    voice: (await read($, voiceState)) ?? s.voice,
    speed: (await read($, pickedSpeed)) ?? s.speed,
  }
}

/** At a session's start, and after /clear, /resume and /branch, which empty the session's state: the settings as last picked, each unless its configured value changed since. */
export async function restorePicks($: $, s: Settings) {
  const autoRead = (await $.store.get('autoRead')) as Kept
  const chime = await chimePick($, s)
  const micPause = (await $.store.get('micPause')) as Kept
  const cues = await cuesPick($, s)
  const letters = await lettersPick($, s)
  const highlight = (await $.store.get('highlight')) as Kept
  const color = (await $.store.get('highlightColor')) as Kept
  const follow = (await $.store.get('follow')) as Kept
  const unread = (await $.store.get('unread')) as Kept
  const view = (await $.store.get('view')) as Kept
  const voice = (await $.store.get('voice')) as Kept
  await update($, autoReadState, () => (typeof autoRead?.value === 'boolean' && autoRead.configured === s.autoRead ? autoRead.value : null))
  await update($, chimeState, () => chime)
  await update($, micPauseState, () => (typeof micPause?.value === 'boolean' && micPause.configured === s.micPause ? micPause.value : null))
  await update($, cuesState, () => cues)
  await update($, lettersState, () => letters)
  await update($, highlightState, () => (isHighlight(highlight?.value) && highlight.configured === s.highlight ? highlight.value : null))
  await update($, highlightColorState, () => {
    const kept = colorSetting(color?.value)
    return kept !== undefined && color?.configured === s.highlightColor ? kept : null
  })
  await update($, followState, () => (isFollow(follow?.value) && follow.configured === s.follow ? follow.value : null))
  await update($, unreadState, () => (isUnread(unread?.value) && unread.configured === s.unread ? unread.value : null))
  // The view is the player's alone, kept as last switched: there is no setting for it to defer to.
  await update($, viewState, () => (isView(view?.value) ? view.value : null))
  await update($, voiceState, () => (typeof voice?.value === 'string' && voice.configured === s.voice ? voice.value : null))
}

/**
 * Auto-read and the chime as last picked, read from `$.store`, where a pick is kept the moment it
 * is made. In a live session a `turn.complete` hook kept reading the session-state copy the menu
 * draws from as it stood when the session started, so a pick applied only once the session was
 * reopened; the copy is brought up to date here, for the menu.
 */
export async function autoReadNow($: $, s: Settings): Promise<{ isOn: boolean; chime: Chime; voice: string; speed: number; cues: boolean }> {
  const kept = (await $.store.get('autoRead')) as Kept
  const autoReadPick = typeof kept?.value === 'boolean' && kept.configured === s.autoRead ? kept.value : null
  const chime = await chimePick($, s)
  if ((await read($, autoReadState)) !== autoReadPick) await update($, autoReadState, () => autoReadPick)
  if ((await read($, chimeState)) !== chime) await update($, chimeState, () => chime)
  return {
    isOn: autoReadPick ?? s.autoRead,
    chime: chime ?? s.chime,
    voice: (await read($, voiceState)) ?? s.voice,
    speed: (await read($, pickedSpeed)) ?? s.speed,
    cues: (await cuesPick($, s)) ?? s.cues,
  }
}

/** Whether skipped parts are said, as last picked, from `$.store`; null where the configured value applies. */
async function cuesPick($: $, s: Settings): Promise<boolean | null> {
  const kept = (await $.store.get('cues')) as Kept
  return typeof kept?.value === 'boolean' && kept.configured === s.cues ? kept.value : null
}

/** Whether the player's letters work at the prompt, as last picked, from `$.store`; null where the configured value applies. */
async function lettersPick($: $, s: Settings): Promise<boolean | null> {
  const kept = (await $.store.get('letters')) as Kept
  return typeof kept?.value === 'boolean' && kept.configured === s.letters ? kept.value : null
}

/** Whether a player's letter sent alone from the prompt works the player: asked of `$.store` as each message is sent, as auto-read is as each turn ends. */
export async function areLettersOn($: $, s: Settings): Promise<boolean> {
  return (await lettersPick($, s)) ?? s.letters
}

/**
 * The chime as last picked, from `$.store`; null where the configured one applies.
 *
 * Up to 0.2.3 there was one chime, on or off, kept and configured as `chime`. One turned off there
 * stays off until a chime is picked, so an update never brings the sound back on someone who had
 * silenced it. Picked in the menu, that is any of them; in `/config`, any but rise, which is the
 * default there and cannot be told from nothing picked.
 */
async function chimePick($: $, s: Settings): Promise<Chime | null> {
  const kept = (await $.store.get('chimeSound')) as Kept
  if (isChime(kept?.value)) return kept.configured === s.chime ? kept.value : null
  if (s.chime !== 'rise') return null
  const former = (await $.store.get('chime')) as Kept
  const wasOn = typeof former?.value === 'boolean' && former.configured === s.wasChimeOn ? former.value : s.wasChimeOn
  return wasOn ? null : 'off'
}

export type Picks = {
  autoRead: (value: boolean) => Promise<void>
  chime: (value: Chime) => Promise<void>
  micPause: (value: boolean) => Promise<void>
  cues: (value: boolean) => Promise<void>
  letters: (value: boolean) => Promise<void>
  highlight: (value: Highlight) => Promise<void>
  follow: (value: Follow) => Promise<void>
  unread: (value: Unread) => Promise<void>
  color: (value: string) => Promise<void>
  voice: (value: string) => Promise<void>
}

/** The picks, each used at once and kept with the configured value it was made under. */
export function picksFor($: $, s: Settings, now: Now): Picks {
  const highlight = async (value: Highlight) => {
    await update($, highlightState, () => value)
    await $.store.set('highlight', { value, configured: s.highlight })
  }
  return {
    autoRead: async value => {
      await update($, autoReadState, () => value)
      await $.store.set('autoRead', { value, configured: s.autoRead })
    },
    // A chime picked is heard at once, and again when pressed again, to tell them apart by ear.
    chime: async value => {
      await update($, chimeState, () => value)
      await $.store.set('chimeSound', { value, configured: s.chime })
      await hearChime($, s, value)
    },
    micPause: async value => {
      await update($, micPauseState, () => value)
      await $.store.set('micPause', { value, configured: s.micPause })
      await applyMicPause($, value)
    },
    // Said from the next reading on: the one under way goes on as it was made.
    cues: async value => {
      await update($, cuesState, () => value)
      await $.store.set('cues', { value, configured: s.cues })
    },
    letters: async value => {
      await update($, lettersState, () => value)
      await $.store.set('letters', { value, configured: s.letters })
    },
    highlight,
    follow: async value => {
      await update($, followState, () => value)
      await $.store.set('follow', { value, configured: s.follow })
    },
    unread: async value => {
      await update($, unreadState, () => value)
      await $.store.set('unread', { value, configured: s.unread })
    },
    // With the highlight off, a colour turns the marker on, so the colour shows.
    color: async value => {
      await update($, highlightColorState, () => value)
      await $.store.set('highlightColor', { value, configured: s.highlightColor })
      if (now.highlight === 'off') await highlight('marker')
    },
    // A voice picked is heard at once: the reading goes on in it, or it says hello. The hello is
    // a whole sentence with no comma: the voices are weak on a line of a few sounds, and "I'm
    // Emma" ran the two m's together.
    voice: async value => {
      await update($, voiceState, () => value)
      await $.store.set('voice', { value, configured: s.voice })
      await setVoice($, s, value, `My name is ${voiceName(value)} and I will read for you.`, now.speed)
    },
  }
}

/** Shows long replies in the window or whole, from now on: switched by the player's button or its letter. */
export async function pickView($: $, value: View) {
  await update($, viewState, () => value)
  await $.store.set('view', { value })
}

/**
 * How the sentence being read is drawn, in a colour named or `#RRGGBB`: a marker behind it, its
 * text dark or white to stay readable; or an underline, its text in the colour. The same in light
 * and dark themes.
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

/** How wide a control or a colour is in the editor, in `ch`: the box round a clear area, whatever the size of its text. */
export const CONTROL_WIDTH = 4.2

// In the editor, how far a setting's name comes down, in lines, to stand level with the first line
// of its buttons, or of its colour swatches, which are shorter. Measured there.
const BUTTON_DROP = 0.24
const SWATCH_DROP = 0.08

/** What a clear area holds first: more unbreakable blanks than any box round one is wide. */
const BLANKS = '\u00a0'.repeat(60)

/**
 * A clear area to click in the editor, for a box of a set width, one row high, that cuts off what spills: laid over
 * an icon or a colour, it leaves it in sight.
 *
 * A Button would not: Claude Code's newer look fills one with an opaque grey while the mouse is
 * over it, and a button holds plain text only, so whatever is drawn beneath it goes blank. A link
 * in Markdown is as clickable, by mouse and keyboard, and is never filled. Its text is
 * blanks, and it is a heading, whose taller line puts the link's underline below the row, out of sight.
 * The editor shows the link's address while the mouse rests on it, so the address is the name. The
 * name is also in the link, after the blanks, where the box cuts it off: a screen reader says it.
 */
export function clickArea({ Markdown }: UI, key: string, name: string, onPress: () => void): RenderElement {
  return <Markdown key={key} text={`# [${BLANKS}${name.replace(/ /g, '\u00a0')}](file:${encodeURIComponent(` ${name}`)})`} onLinkPress={onPress} />
}

/**
 * The greys of the Advanced section in the desktop app: its banner, and the fainter one behind an
 * explanation. See-through, so they show on a light page and a dark one alike.
 */
const BANNER = '#80808033'
const FAINT = '#8080801a'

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
export function advancedSection(ui: UI, surface: RenderSurface, rows: RenderElement[], isOpen: boolean, toggle: () => void): RenderElement {
  const { Box, Button, Text } = ui
  const isDesktop = surface === 'desktop'
  const Svg = isDesktop && 'Svg' in ui ? ui.Svg : undefined
  const arrow = isOpen ? '▾' : '▸'
  if (surface === 'vscode' && 'Svg' in ui) {
    return (
      <Box key="advanced" flexDirection="column" rowGap={isOpen ? 1 : 0}>
        <Box flexDirection="row" flexWrap="nowrap" alignItems="center">
          <Box width={0} flexShrink={0}>
            <Box flexDirection="row" flexWrap="nowrap" flexShrink={0} alignItems="center" columnGap={0.5}>
              <ui.Svg source={iconSvg(isOpen ? 'chevron-down' : 'chevron-right')} alt=" " width={16} height={16} />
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
    <Box key="advanced" flexDirection="column" rowGap={isOpen ? 1 : 0} marginTop="xs">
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

/**
 * The settings as rows, in three groups: what is read and by whom, how it is shown, and the
 * advanced ones, which `advancedSection` folds away. In the
 * `/readalong` panel (`isPanel`) the voices say their accent, a field takes a colour's hex code,
 * and a sample sentence shows the highlight as it will look.
 */
export function settingsRows(
  ui: UI,
  surface: RenderSurface,
  now: Now,
  picks: Picks,
  isPanel: boolean,
  say: (text: string) => void = () => undefined,
): { reading: RenderElement[]; looks: RenderElement[]; advanced: RenderElement[] } {
  const { Box, Button, Text, Input } = ui

  /**
   * A row's name, then its choices in a box of their own: where the reply or the panel is too
   * narrow for them all, the rest go under the first choice, not under the name. The name stays
   * by the first line of choices; `drop`, in lines, brings it level with them in the editor, whose
   * buttons are taller than its text.
   */
  const named = (key: string, name: string, choices: RenderElement[], drop = BUTTON_DROP): RenderElement => (
    <Box key={`row:${key}`} flexDirection="row" flexWrap="nowrap" alignItems={surface === 'desktop' ? 'center' : 'flex-start'} columnGap={1}>
      <Box width={10} flexShrink={0} {...(surface === 'vscode' ? { paddingTop: drop } : {})}>
        <Text dimColor>{name}</Text>
      </Box>
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} flexGrow={1} flexShrink={1}>
        {choices}
      </Box>
    </Box>
  )

  /**
   * A choice's label: the one in force says so in words, as colour alone marks it to the eye. The
   * editor draws the label itself in the button, so there it is the word alone.
   */
  const labelled = (word: string, isChosen: boolean) => (isChosen && surface !== 'vscode' ? `${word}, selected` : word)

  /** One row: its name, then a button per choice, the one in force marked. */
  const row = <T extends string | boolean>(
    key: string,
    name: string,
    choices: ReadonlyArray<readonly [T, string]>,
    value: T,
    pick: (value: T) => Promise<void>,
  ): RenderElement =>
    named(
      key,
      name,
      choices.map(([choice, word]) => {
        // The choice in force in Claude's orange, the rest dim. Every choice is built alike and
        // only its colour changes, so a press restyles the button in place instead of replacing
        // it, which shifted the panel's scroll; not bold, which would widen it and move the rest.
        const isChosen = choice === value
        return (
          <Button key={`${key}:${word}`} label={labelled(word, isChosen)} dimColor={!isChosen} onPress={() => void pick(choice)}>
            <Text color={isChosen ? 'claude' : undefined} dimColor={!isChosen}>
              {word}
            </Text>
          </Button>
        )
      }),
    )
  const onOff = [
    [true, 'On'],
    [false, 'Off'],
  ] as const

  // The three voices by name; a voice of the user's own set in /config, by its id, after them.
  const voices: Array<readonly [string, string]> = VOICES.map(v => [v.id, isPanel ? `${v.name}, ${v.kind}` : v.name] as const)
  if (!VOICES.some(v => v.id === now.voice)) voices.push([now.voice, now.voice])

  /**
   * The colour row: a swatch per colour. A `#RRGGBB` set in /config or the panel that no swatch
   * matches is offered as one more swatch, at the end.
   *
   * In the editor a swatch is its colour and nothing else: a box of that colour, with a clear
   * area to click over it (`clickArea`). Its border, which it needs to be rounded, is drawn in the
   * panel's colour, or around the swatch in force in the text colour, a ring that marks it.
   *
   * Elsewhere the colour is a chip inside the button, beside its name. The one in force holds a
   * dot in an ink readable on it; every chip holds a dot, the rest drawn in the chip's own colour,
   * so a pick changes colours, never widths.
   */
  const isEditor = surface === 'vscode'
  const chip = surface === 'terminal' ? ' ● ' : ' • '
  const nowHex = colorHex(now.color)
  const swatches: ReadonlyArray<readonly [string, string, string]> = [
    ...Object.entries(COLORS).map(([name, hex]) => [name, name.charAt(0).toUpperCase() + name.slice(1), hex] as const),
    ...(Object.values(COLORS).some(hex => hex === nowHex) ? [] : [[nowHex, nowHex, nowHex] as const]),
  ]
  const colorRow = named(
    'color',
    'Colour',
    swatches.map(([value, word, hex]) => {
      const isChosen = hex === nowHex
      return isEditor && !isPanel ? (
        <Box key={`swatch:${word}`} backgroundColor={hex} borderStyle="round" borderColor={isChosen ? 'text' : 'background'} width={CONTROL_WIDTH} height={1} flexShrink={0} overflow="hidden">
          {clickArea(ui, `color:${word}`, word, () => void picks.color(value))}
        </Box>
      ) : (
        <Button key={`color:${word}`} label={labelled(word, isChosen)} dimColor={!isChosen} onPress={() => void picks.color(value)}>
          <Text backgroundColor={hex} color={isChosen ? inkOn(hex) : hex}>
            {chip}
          </Text>
          {isEditor ? null : (
            <Text color={isChosen ? 'claude' : undefined} dimColor={!isChosen}>
              {word}
            </Text>
          )}
        </Button>
      )
    }),
    isEditor && !isPanel ? SWATCH_DROP : BUTTON_DROP,
  )

  const reading = [
    row('autoRead', 'Auto-read', onOff, now.autoRead, picks.autoRead),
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
    colorRow,
  ]
  if (isPanel) {
    // A colour of one's own: its hex code, typed; one that is not a colour is said so, and kept out.
    const useHex = (typed: string) => {
      const hex = hexColor(typed)
      if (hex === undefined) return say(`"${typed.trim()}" is not a colour: type # and six hex digits, such as #FFB3C7`)
      void picks.color(hex)
    }
    const lit = now.highlight === 'off' ? {} : litBy(now.highlight, now.color)
    looks.push(
      <Box key="row:custom" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
        <Box width={10} flexShrink={0}>
          <Text dimColor>Your own</Text>
        </Box>
        <Input key="custom-color" placeholder="type a hex code such as #FFB3C7, then Enter" submitLabel="use it" onSubmit={useHex} />
      </Box>,
      <Box key="row:sample" flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Box width={10} flexShrink={0}>
          <Text dimColor>Looks like</Text>
        </Box>
        <Text>
          {'A reply is read like this: '}
          <Text {...lit}>the sentence being read is marked</Text>
          {/* What follows the mark is the sample's text still to read: drawn as the setting draws it. */}
          <Text {...(now.unread === 'dim' ? { dimColor: true } : {})}>
            {`${now.highlight === 'off' ? ' (the highlight is off)' : ''}${now.unread === 'dim' ? ', and the rest is dim.' : now.highlight === 'off' ? '.' : ', and the mark moves on.'}`}
          </Text>
        </Text>
      </Box>,
    )
  }
  /** An advanced setting: its row, and under it, set apart, what each choice does and when to want it. */
  const explained = (key: string, setting: RenderElement, choices: ReadonlyArray<readonly [string, string]>): RenderElement => (
    <Box key={`explained:${key}`} flexDirection="column" rowGap="xs">
      {setting}
      <Box
        flexDirection="column"
        rowGap="xs"
        {...(surface === 'desktop' ? { backgroundColor: FAINT, borderStyle: 'round', borderDimColor: true, paddingX: 'sm', paddingY: 'xs' } : { paddingLeft: 2 })}
      >
        {choices.map(([word, why]) => (
          <Text key={word} dimColor>
            <Text weight="bold">{word}</Text>
            {` ${why}`}
          </Text>
        ))}
      </Box>
    </Box>
  )
  const advanced = [
    explained(
      'micPause',
      row(
        'micPause',
        'Microphone',
        [
          [true, 'Pause'],
          [false, 'Ignore'],
        ] as const,
        now.micPause,
        picks.micPause,
      ),
      [
        ['Pause', 'stops the reading when an app starts using your microphone, so it does not talk over your dictation or a call. Press play to carry on.'],
        ['Ignore', 'reads on, whatever is listening. Some apps, especially AI tools, start listening on their own: choose this if your readings keep pausing when you are not speaking.'],
      ],
    ),
    explained(
      'cues',
      row(
        'cues',
        'Skipped',
        [
          [true, 'Say'],
          [false, 'Silent'],
        ] as const,
        now.cues,
        picks.cues,
      ),
      [
        ['Say', 'says what is shown but not read aloud, in a word or two: code, 3 lines; table, 4 rows; link. A list item says its number, or whether its box is ticked.'],
        ['Silent', 'passes over all of it.'],
      ],
    ),
    explained('letters', row('letters', 'Letters', onOff, now.letters, picks.letters), [
      ['On', 'lets a letter sent alone from the prompt work the player: r reads the last answer; p, b, n, s and w work while a reply is read.'],
      ['Off', 'sends every letter to Claude. Choose this if you often answer it with one; /readalong has the same letters, except w.'],
    ]),
  ]
  return { reading, looks, advanced }
}
