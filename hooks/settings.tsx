// The settings picked in the gear menu under a reply or in the /readalong panel: what is in force
// now, the picks that change it, and the rows both places draw them with.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderSurface, TextProps } from 'claude-code'

import { iconSvg } from './icons'
import { applyMicPause, setVoice } from './reader'
import { COLORS, colorHex, colorSetting, hexColor, inkOn, isFollow, isHighlight, isUnread, isView, VOICES, voiceName } from './state'
import type { Follow, Highlight, Settings, Unread, View } from './state'

type $ = EngineInterface
type UI = ReturnType<EngineInterface['ui']['resolve']>

// The engine reads each file's state values off its source, so each file names its own.
const pickedSpeed = atom({ plugin: 'readalong', key: 'speed' } as const, null)
const autoReadState = atom({ plugin: 'readalong', key: 'autoRead' } as const, null)
const chimeState = atom({ plugin: 'readalong', key: 'chime' } as const, null)
const micPauseState = atom({ plugin: 'readalong', key: 'micPause' } as const, null)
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
  chime: boolean
  micPause: boolean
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
    highlight: (await read($, highlightState)) ?? s.highlight,
    color: (await read($, highlightColorState)) ?? s.highlightColor,
    follow: (await read($, followState)) ?? s.follow,
    unread: (await read($, unreadState)) ?? s.unread,
    view: (await read($, viewState)) ?? 'window',
    voice: (await read($, voiceState)) ?? s.voice,
    speed: (await read($, pickedSpeed)) ?? s.speed,
  }
}

/** At a session's start: the settings as last picked, each unless its configured value changed since. */
export async function restorePicks($: $, s: Settings) {
  const autoRead = (await $.store.get('autoRead')) as Kept
  const chime = (await $.store.get('chime')) as Kept
  const micPause = (await $.store.get('micPause')) as Kept
  const highlight = (await $.store.get('highlight')) as Kept
  const color = (await $.store.get('highlightColor')) as Kept
  const follow = (await $.store.get('follow')) as Kept
  const unread = (await $.store.get('unread')) as Kept
  const view = (await $.store.get('view')) as Kept
  const voice = (await $.store.get('voice')) as Kept
  await update($, autoReadState, () => (typeof autoRead?.value === 'boolean' && autoRead.configured === s.autoRead ? autoRead.value : null))
  await update($, chimeState, () => (typeof chime?.value === 'boolean' && chime.configured === s.chime ? chime.value : null))
  await update($, micPauseState, () => (typeof micPause?.value === 'boolean' && micPause.configured === s.micPause ? micPause.value : null))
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
export async function autoReadNow($: $, s: Settings): Promise<{ isOn: boolean; isChiming: boolean; voice: string; speed: number }> {
  const autoReadPick = await keptPick($, 'autoRead', s.autoRead)
  const chimePick = await keptPick($, 'chime', s.chime)
  if ((await read($, autoReadState)) !== autoReadPick) await update($, autoReadState, () => autoReadPick)
  if ((await read($, chimeState)) !== chimePick) await update($, chimeState, () => chimePick)
  return {
    isOn: autoReadPick ?? s.autoRead,
    isChiming: chimePick ?? s.chime,
    voice: (await read($, voiceState)) ?? s.voice,
    speed: (await read($, pickedSpeed)) ?? s.speed,
  }
}

async function keptPick($: $, key: 'autoRead' | 'chime', configured: boolean): Promise<boolean | null> {
  const kept = (await $.store.get(key)) as Kept
  return typeof kept?.value === 'boolean' && kept.configured === configured ? kept.value : null
}

export type Picks = {
  autoRead: (value: boolean) => Promise<void>
  chime: (value: boolean) => Promise<void>
  micPause: (value: boolean) => Promise<void>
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
    chime: async value => {
      await update($, chimeState, () => value)
      await $.store.set('chime', { value, configured: s.chime })
    },
    micPause: async value => {
      await update($, micPauseState, () => value)
      await $.store.set('micPause', { value, configured: s.micPause })
      await applyMicPause($, value)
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

/** What a clear area holds: more unbreakable blanks than any box round one is wide. */
const BLANKS = '\u00a0'.repeat(60)

/**
 * A clear area to click in the editor, for a box of a set width, one row high, that cuts off what spills: laid over
 * an icon or a colour, it leaves it in sight.
 *
 * A Button would not: Claude Code's newer look fills one with an opaque grey while the mouse is
 * over it, and a button holds plain text only, so whatever is drawn beneath it goes blank. A link
 * in Markdown is as clickable, by mouse and keyboard, and is never filled. Its text is
 * blanks, and it is a heading, whose taller line puts the link's underline below the row, out of sight.
 * The editor shows the link's address while the mouse rests on it, so the address is the name.
 */
export function clickArea({ Markdown }: UI, key: string, name: string, onPress: () => void): RenderElement {
  return <Markdown key={key} text={`# [${BLANKS}](file:${encodeURIComponent(` ${name}`)})`} onLinkPress={onPress} />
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

  /** One row: its name, then a button per choice, the one in force marked. */
  const row = <T extends string | boolean>(
    key: string,
    name: string,
    choices: ReadonlyArray<readonly [T, string]>,
    value: T,
    pick: (value: T) => Promise<void>,
  ): RenderElement => (
    <Box key={`row:${key}`} flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
      <Box width={10} flexShrink={0}>
        <Text dimColor>{name}</Text>
      </Box>
      {choices.map(([choice, word]) => {
        // The choice in force in Claude's orange, the rest dim. Every choice is built alike and
        // only its colour changes, so a press restyles the button in place instead of replacing
        // it, which shifted the panel's scroll; not bold, which would widen it and move the rest.
        const isChosen = choice === value
        return (
          <Button key={`${key}:${word}`} label={word} dimColor={!isChosen} onPress={() => void pick(choice)}>
            <Text color={isChosen ? 'claude' : undefined} dimColor={!isChosen}>
              {word}
            </Text>
          </Button>
        )
      })}
    </Box>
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
  const colorRow = (
    <Box key="row:color" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
      <Box width={10} flexShrink={0}>
        <Text dimColor>Colour</Text>
      </Box>
      {swatches.map(([value, word, hex]) => {
        const isChosen = hex === nowHex
        return isEditor && !isPanel ? (
          <Box key={`swatch:${word}`} backgroundColor={hex} borderStyle="round" borderColor={isChosen ? 'text' : 'background'} width={CONTROL_WIDTH} height={1} flexShrink={0} overflow="hidden">
            {clickArea(ui, `color:${word}`, word, () => void picks.color(value))}
          </Box>
        ) : (
          <Button key={`color:${word}`} label={word} dimColor={!isChosen} onPress={() => void picks.color(value)}>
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
      })}
    </Box>
  )

  const reading = [
    row('autoRead', 'Auto-read', onOff, now.autoRead, picks.autoRead),
    row('chime', 'Chime', onOff, now.chime, picks.chime),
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
  ]
  return { reading, looks, advanced }
}
