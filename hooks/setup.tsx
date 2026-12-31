// The install of the voice as it is drawn, under the reply that offered it and in the /readalong
// panel. install.ts runs it.

import type { EngineInterface, RenderElement, RenderSurface } from 'claude-code'

import type { Setup } from '../types'
import { entryOf, isProblem } from './problems'
import { framePad } from './settings'

/**
 * The install of the voice under the reply that offered it: what it is and a button to start it,
 * its progress while it runs, or that it stopped, with buttons to try again and to report it. In a terminal it says
 * where the keyboard does the same, as a click does not reach a reply in the classic layout.
 */
export function drawSetup(
  ui: ReturnType<EngineInterface['ui']['resolve']>,
  setup: NonNullable<Setup>,
  install: () => void,
  dismiss: () => void,
  report: () => void,
  surface: RenderSurface,
): RenderElement {
  const { Box, Button, Text } = ui
  const gap = surface === 'vscode' ? 0.4 : 1
  return (
    <Box flexDirection="column" rowGap={gap} borderStyle="round" borderDimColor paddingX={1} marginTop={gap} {...framePad(surface)}>
      {setupRows(ui, setup)}
      {setup.phase === 'installing' ? (
        <Text key="progress-note" dimColor>
          {setup.isReadAfter ? 'Keep working meanwhile: this reply is read once the voice is ready.' : 'Keep working meanwhile.'}
        </Text>
      ) : (
        <Box key="buttons" flexDirection="row" flexWrap="wrap" columnGap={1}>
          <Button key="install" label={installWord(setup)} onPress={install} />
          {setup.phase === 'failed' ? <Button key="report" label="Report" onPress={report} /> : null}
          <Button key="dismiss" label={setup.phase === 'failed' ? 'Close' : 'Not now'} dimColor onPress={dismiss} />
          {surface === 'terminal' ? <Text dimColor>or, by keyboard: /readalong, then i</Text> : null}
        </Box>
      )}
    </Box>
  )
}

/** What the button that installs the voice says. */
export function installWord(setup: NonNullable<Setup>): string {
  if (setup.phase === 'failed') return setup.isSilent ? 'Install anyway' : 'Try again'
  return 'Install the voice'
}

/** The install in words, for the reply that offered it and for the /readalong panel: what it is, how far along, or why it stopped. */
export function setupRows(ui: ReturnType<EngineInterface['ui']['resolve']>, setup: NonNullable<Setup>): RenderElement[] {
  const { Text } = ui
  if (setup.phase === 'installing') {
    const clock = `${Math.floor(setup.seconds / 60)}:${String(setup.seconds % 60).padStart(2, '0')}`
    const counted =
      setup.mb !== null ? `: ${setup.mb.done} of ${setup.mb.total} MB, ${setup.percent ?? 0}%` : setup.percent === null ? '' : `: ${setup.percent}%`
    return [
      <Text key="progress-step" weight="bold">
        {`Installing the voice, step ${setup.step} of ${setup.steps} (${clock})`}
      </Text>,
      <Text key="progress">{`${setup.text}${counted}…`}</Text>,
    ]
  }
  const about = setup.withModel
    ? 'Reading aloud needs the readalong voice, which runs on this computer: nothing is sent anywhere. Installing it downloads about 400 MB, once, and takes a minute or two.'
    : 'Playing the speech of your own server needs the readalong service, which runs on this computer. Installing it downloads about 80 MB, once.'
  const { what, todo } = entryOf(isProblem(setup.text) ? setup.text : 'install-stopped')
  return [<Text key="about">{setup.phase === 'failed' ? `${what} ${todo}` : about}</Text>]
}
