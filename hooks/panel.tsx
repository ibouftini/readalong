// The /readalong panel: the reading, the settings and the voice, all by keyboard.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderSurface } from 'claude-code'

import { lastAnswer, readLastAnswer, voiceOf, whyUnread } from './answers'
import { offerFor, offerInstall, runInstall } from './install'
import { settingsNow } from './picks'
import { isProblem } from './problems'
import { nudgeSpeed, placeOf, sentenceNow, step, stop, toggle } from './reader'
import { clearProblem, openReport } from './report'
import { hasOwnServer, stopVoice, voiceStatus } from './service'
import { advancedSection, framePad, levelled, nameWidth, picksFor, ROW_GAP, rowName, settingsGroups, settingsRows } from './settings'
import { installWord, setupRows } from './setup'
import { speedLabel } from './state'
import type { Settings } from './state'
import { markOf, parse } from './text'
import { drawTrouble } from './trouble'

// The engine reads each file's state values off its source, so each file names its own.
const player = atom({ plugin: 'readalong', key: 'player' } as const, null)
const advancedState = atom({ plugin: 'readalong', key: 'advanced' } as const, false)
const codeAsked = atom({ plugin: 'readalong', key: 'codeAsked' } as const, false)
const setupState = atom({ plugin: 'readalong', key: 'setup' } as const, null)
const noticeState = atom({ plugin: 'readalong', key: 'notice' } as const, null)
const serviceState = atom({ plugin: 'readalong', key: 'service' } as const, null)
const troubleState = atom({ plugin: 'readalong', key: 'trouble' } as const, null)

/** The panel's id, and the command that opens it. */
export const PANEL = 'readalong'

/** Asks the voice what it is doing, for the panel. */
export async function refreshService($: EngineInterface) {
  const now = await voiceStatus($)
  const since = now.state === 'running' ? now.since : 0
  const sessions = now.state === 'running' ? now.sessions : 0
  await update($, serviceState, () => ({ state: now.state, since, sessions, port: now.port, home: now.home }))
}

/** Opens the /readalong panel, `rows` tall; with `isForCode`, on the field for a colour's code. */
export async function openPanel($: EngineInterface, rows: number, isForCode: boolean) {
  await update($, serviceState, () => null)
  await update($, codeAsked, () => isForCode)
  const opened = await $.ui.open({ id: PANEL, title: 'readalong', focus: true, closeOnEscape: true, rows }).catch(() => undefined)
  void refreshService($).catch(() => undefined)
  return opened
}

/**
 * The /readalong panel: the reading and its speed; the gear menu's settings, in the same
 * groups; and one line on the voice, with a way to stop it. It is an accessory beside the
 * conversation, so it explains nothing at length: the README does. Tab and the arrows walk its
 * buttons, Enter presses one, a letter presses its own.
 */
export async function drawPanel(
  $: EngineInterface,
  s: Settings,
  ui: ReturnType<EngineInterface['ui']['resolve']>,
  surface: RenderSurface,
  /** Whether a click reaches the panel: true, false in the terminal's classic layout, undefined unknown. */
  isClickable: boolean | undefined,
): Promise<RenderElement> {
  const { Box, Button, Text } = ui
  const now = await settingsNow($, s)
  const rows = settingsRows(ui, surface, now, picksFor($, s, now), { say: text => $.ui.toast(text), isFirst: await read($, codeAsked) })
  const playing = await read($, player)
  const last = await lastAnswer($)
  const notice = await read($, noticeState)
  const service = await read($, serviceState)
  const said = sentenceNow()
  const isReadingNow = playing !== null && said !== undefined

  const readLast = (isAsked = false, isFromStart = false) => readLastAnswer($, s, isAsked, isFromStart)
  // Where the last answer's reading ended, if before its end: it is offered on from there.
  const place = last === null || isReadingNow ? 0 : placeOf(markOf(last.text), parse(last.text, await voiceOf($, s), now.cues).sentences.length)
  const name = (text: string) => rowName(ui, surface, text)
  const level = (key: string, choice: RenderElement) => levelled(ui, surface, key, choice)
  const isEditor = surface === 'vscode'

  const reading = isReadingNow ? (
    <Box key="reading" flexDirection="column">
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
        {name('Reading')}
        {level('panel:toggle', <Button key="panel:toggle" plain hotkey="p" label={playing.phase === 'paused' ? 'Resume' : 'Pause'} onPress={() => void toggle($)} />)}
        {level('panel:back', <Button key="panel:back" plain hotkey="b" label="Back" onPress={() => void step($, -1)} />)}
        {level('panel:next', <Button key="panel:next" plain hotkey="n" label="Next" onPress={() => void step($, 1)} />)}
        {level('panel:stop', <Button key="panel:stop" plain hotkey="s" label="Stop" onPress={() => void stop($)} />)}
        <Text dimColor tabular>{`sentence ${playing.index + 1} of ${playing.count}`}</Text>
      </Box>
      <Box paddingLeft={nameWidth(surface) + 1}>
        <Text italic>{said?.speech}</Text>
      </Box>
    </Box>
  ) : (
    <Box key="reading" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
      {name('Reading')}
      {last === null ? (
        <Text dimColor>No answer to read yet in this session. Auto-read reads each one as it finishes.</Text>
      ) : (
        level('panel:read', <Button key="panel:read" plain hotkey="r" label={place > 0 ? `Read on from sentence ${place + 1}` : 'Read the last answer'} onPress={() => void readLast()} />)
      )}
      {place > 0 ? level('panel:restart', <Button key="panel:restart" plain hotkey="f" label="From the start" onPress={() => void readLast(false, true)} />) : null}
    </Box>
  )
  const isNoticed = notice !== null && last !== null && notice.id === last.id && !isReadingNow
  const noticeRow = isNoticed ? (
    <Box key="notice" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} paddingLeft={nameWidth(surface) + 1}>
      <Text>{`It looks ${notice.language}, and ${await whyUnread($, s)}.`}</Text>
      {notice.hasRest ? <Button key="panel:anyway" label={(await hasOwnServer($, s)) ? 'Read it anyway' : 'Read the rest'} onPress={() => void readLast(true)} /> : null}
    </Box>
  ) : null
  const speedRow = (
    <Box key="speed" flexDirection="row" alignItems="center" columnGap={1}>
      {name('Speed')}
      {/* Outlined in the editor, where a filled button in these rows is the choice in force. */}
      {level('panel:slower', <Button key="panel:slower" dimColor={isEditor} label="−" onPress={() => void nudgeSpeed($, s, -1)} />)}
      <Text tabular>{speedLabel(now.speed)}</Text>
      {level('panel:faster', <Button key="panel:faster" dimColor={isEditor} label="+" onPress={() => void nudgeSpeed($, s, 1)} />)}
    </Box>
  )

  // The voice is installed from here too: in a terminal's classic layout and with a screen reader,
  // this panel is the only place its keys and clicks reach.
  const setup = await read($, setupState)
  const offered = setup ?? (service?.state === 'not-installed' ? offerFor(PANEL, !(await hasOwnServer($, s))) : null)
  const install = async () => {
    const asked = (await read($, setupState))?.id
    if (asked === undefined && offered !== null) await offerInstall($, PANEL, offered.withModel)
    // Offered under the last answer, as its reading was asked for: read now, as from there.
    const isLast = async () => asked !== undefined && asked === (await lastAnswer($))?.id
    await runInstall($, await isLast(), async () => {
      await refreshService($)
      if (await isLast()) await readLast()
    })
  }

  const trouble = await read($, troubleState)
  const mend = async () => {
    await clearProblem($)
    if (trouble?.name !== 'voice-outdated') return readLast()
    await offerInstall($, PANEL, !(await hasOwnServer($, s)))
    await install()
  }
  const troubleBox = trouble === null ? null : drawTrouble($, s, ui, surface, trouble, () => void mend(), true)

  const clockNow = Math.floor((await $.clock.now()) / 1000)
  const minutes = service === null ? 0 : Math.max(0, Math.round((clockNow - service.since) / 60))
  const status =
    service === null
      ? 'Looking for the voice…'
      : service.state === 'running'
        ? `Voice running for ${minutes < 1 ? 'less than a minute' : `${minutes} min`}, used by ${service.sessions === 1 ? 'one session' : `${service.sessions} sessions`}`
        : service.state === 'other'
          ? `Another program answers on 127.0.0.1:${service.port}: set READALONG_PORT to give the voice another port`
          : 'Voice not running: it starts with your next reading'
  const voiceRow = (
    <Box key="service" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
      {level('service:status', <Text key="service:status" dimColor>{status}</Text>)}
      {service === null
        ? null
        : service.state === 'running'
          ? level('panel:quit', <Button key="panel:quit" plain dimColor={isEditor} hotkey="x" label="Stop it" onPress={() => void stopVoice($).then(() => refreshService($))} />)
          : level('panel:look', <Button key="panel:look" dimColor label="Look again" onPress={() => void refreshService($)} />)}
      {trouble === null ? level('panel:report', <Button key="panel:report" plain dimColor label="Report a problem" onPress={() => void openReport($, s, PANEL, null, surface)} />) : null}
    </Box>
  )
  // Not installed: what it is and the button that installs it, before all else, as nothing reads without it.
  const setupBox =
    offered === null ? null : (
      <Box key="panel:setup" flexDirection="column" {...(isEditor ? { rowGap: 0.4 } : {})} borderStyle="round" borderDimColor paddingX={1} {...framePad(surface)}>
        {setupRows(ui, offered)}
        {offered.phase === 'installing' ? (
          <Text dimColor>Keep working meanwhile, with this panel open or closed.</Text>
        ) : (
          <Box flexDirection="row" columnGap={2}>
            <Button key="panel:install" plain hotkey="i" label={installWord(offered)} onPress={() => void install()} />
            {offered.phase === 'failed' ? <Button key="panel:report" plain label="Report" onPress={() => void openReport($, s, PANEL, isProblem(offered.text) ? offered.text : null, surface)} /> : null}
          </Box>
        )}
      </Box>
    )

  // A terminal's panel has no title of its own; elsewhere Claude Code draws it. The voice's line
  // goes beside it there, not last: above the prompt Claude Code cuts the panel off at 15 rows of a
  // 48-row window, and as laid out here, with Advanced folded, that is all of it.
  const isTerminal = surface === 'terminal'
  const title = (
    <Box key="title" flexDirection="row" flexWrap="wrap" columnGap={2}>
      <Text weight="bold" color="claude">readalong</Text>
      {offered === null ? voiceRow : null}
    </Box>
  )
  const rowGap = isEditor ? ROW_GAP : 0
  return (
    <Box flexDirection="column" rowGap={isEditor ? 0.6 : 1}>
      {isTerminal && setupBox !== null ? title : null}
      {setupBox}
      {troubleBox}
      <Box flexDirection="column">
        {isTerminal && setupBox === null ? title : null}
        {reading}
        {noticeRow}
      </Box>
      {settingsGroups(
        ui,
        surface,
        [speedRow, ...rows.reading],
        rows.looks,
        advancedSection(ui, surface, rows.advanced, await read($, advancedState), () => void update($, advancedState, isOpen => !isOpen), rowGap),
        rowGap,
      )}
      {offered === null && !isTerminal ? voiceRow : null}
      {isTerminal ? <Text dimColor>{`${isClickable === true ? 'Click a button, or use the keys: ' : ''}Tab or the arrows move · Enter presses · Esc closes`}</Text> : null}
      {isClickable === false ? (
        <Text dimColor>Clicks do not work in this layout. Type /tui fullscreen to switch: the session restarts with its conversation.</Text>
      ) : null}
    </Box>
  )
}
