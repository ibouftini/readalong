// What went wrong, as it is drawn: a box under a reply and in the /readalong panel, with what happened and
// what to do; and in its place, once asked for, the text to paste into an issue.

import type { EngineInterface, RenderElement, RenderSurface } from 'claude-code'

import type { Trouble } from '../types'
import { entryOf, isProblem } from './problems'
import { clearProblem, issueLink, openReport } from './report'
import { framePad } from './settings'
import type { Settings } from './state'

type $ = EngineInterface

/** The box; `mend` is what its first button does: reads again, or installs the voice. */
export function drawTrouble($: $, s: Settings, ui: ReturnType<$['ui']['resolve']>, surface: RenderSurface, trouble: NonNullable<Trouble>, mend: () => void, isPanel = false): RenderElement {
  const { Box, Button, Link, Text } = ui
  const name = isProblem(trouble.name) ? trouble.name : null
  const { report } = trouble
  const gap = surface === 'vscode' ? 0.4 : 1
  // The panel spaces its own parts. Under a reply only the editor needs air below: see reply.tsx.
  const air = isPanel ? {} : { marginTop: gap, ...(surface === 'vscode' ? { marginBottom: gap } : {}) }
  const copy = async (text: string) => {
    const { isCopied } = await $.ui.copy({ text, surface })
    $.ui.toast(isCopied ? 'The report is copied' : 'The report could not be copied: select it instead')
  }
  const entry = name === null ? undefined : entryOf(name)
  const { button = 'Try again' } = entry ?? {}
  return (
    <Box key="trouble" flexDirection="column" rowGap={gap} borderStyle="round" borderDimColor paddingX={1} {...air} {...framePad(surface)}>
      {report !== null ? (
        <Box flexDirection="column">
          {report.split('\n').map(line => (
            <Text mono>{line}</Text>
          ))}
        </Box>
      ) : (
        <Text>{`${entry?.what ?? ''} ${entry?.todo ?? ''}`}</Text>
      )}
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
        {report !== null ? (
          <Button key="trouble:copy" label="Copy" onPress={() => void copy(report)} />
        ) : button === '' ? null : (
          <Button key="trouble:mend" label={button} onPress={mend} />
        )}
        {report !== null ? (
          <Link href={issueLink(name, report, surface)} label="Open a GitHub issue" />
        ) : (
          <Button key="trouble:report" label="Report" onPress={() => void openReport($, s, trouble.id, name, surface)} />
        )}
        <Button key="trouble:close" label="Close" dimColor onPress={() => void clearProblem($)} />
        {surface === 'terminal' && !isPanel ? <Text dimColor>or, by keyboard: /readalong</Text> : null}
      </Box>
    </Box>
  )
}
