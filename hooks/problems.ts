// Everything that can go wrong, in one list. Each problem has a name for the code, a number that never
// changes meaning, a sentence that says what happened, and one that says what to do.
//
// To add one: a line here, a row in the README's table, and `showProblem` (report.ts) where it happens.
// The words are fixed: never a path, an address or a name, nor what another program said, as they are
// shown, said aloud and pasted into public reports. CONTRIBUTING.md says when a problem needs a line.
//
// The first digit is the family: 1 install, 2 voice, 3 speech, 4 sound, 6 Claude, 9 unknown. A number no
// longer used stays here, marked as retired. The service and the installer send these same names.

import type { EngineInterface } from 'claude-code'

/** `button` is the one that mends it, "Try again" unless named; '' where no press here can. */
type Entry = { code: string; what: string; todo: string; button?: string }

export const PROBLEMS = {
  'download-failed': { code: 'RA-11', what: 'The voice could not be downloaded.', todo: 'Check the connection, then press Try again. It goes on from where it stopped.' },
  'install-stopped': { code: 'RA-12', what: 'The install stopped before the end.', todo: 'Press Try again. If it stops again, report it.' },
  'voice-outdated': { code: 'RA-14', what: 'The voice is too old for this version of readalong.', todo: 'Press Update the voice.', button: 'Update the voice' },
  'port-taken': { code: 'RA-21', what: "Another program uses the voice's port.", todo: 'Set READALONG_PORT to another number, then start a new session.', button: '' },
  'voice-down': { code: 'RA-22', what: 'The voice does not answer.', todo: 'Press Try again. If it fails again, report it.' },
  'other-user': { code: 'RA-23', what: 'The voice of another user of this computer answered.', todo: 'Set READALONG_PORT to another number, then start a new session.', button: '' },
  'session-outdated': { code: 'RA-24', what: 'readalong was updated after this session began.', todo: 'Start a new session.', button: '' },
  'start-off': { code: 'RA-25', what: 'The voice is not running, and the settings say not to start it.', todo: 'Start it yourself, or set the start command to auto.' },
  'sentence-failed': { code: 'RA-31', what: 'The voice could not say this sentence.', todo: 'Press Try again. If it fails again, report it.' },
  'server-down': { code: 'RA-32', what: 'Your speech server does not answer.', todo: 'Start it, then press Try again.' },
  'server-refused': { code: 'RA-33', what: 'The speech server refused the text.', todo: 'Check that it has the voice you named.' },
  'no-player': { code: 'RA-41', what: 'No program to play sound was found.', todo: 'Install PipeWire or FFmpeg, then press Try again.' },
  'no-output': { code: 'RA-42', what: 'This computer has no sound output.', todo: 'Over SSH or in a container, see the README.' },
  'sound-failed': { code: 'RA-43', what: 'The sound could not be played.', todo: 'Check your sound output, then press Try again.' },
  // Claude's own stops: said aloud (alert.ts), and shown by Claude Code, so never in a box of ours.
  'claude-cut-off': { code: 'RA-61', what: "Claude's answer was cut off.", todo: 'Write continue to get the rest.' },
  // Claude Code may wait for the limit to end and go on by itself: this is true then, and when it does not.
  'claude-limit': { code: 'RA-62', what: 'Claude has reached a limit.', todo: '' },
  'claude-account': { code: 'RA-63', what: 'Claude stopped: your account needs attention.', todo: '' },
  'claude-refused': { code: 'RA-64', what: 'Claude stopped: a safety check blocked this message.', todo: '' },
  'claude-stopped': { code: 'RA-65', what: 'Claude stopped on an error.', todo: '' },
  unexpected: { code: 'RA-91', what: 'readalong met a problem it does not know.', todo: 'Press Try again. If it comes back, report it.' },
} as const satisfies Record<string, Entry>

export type ProblemName = keyof typeof PROBLEMS

export function isProblem(name: unknown): name is ProblemName {
  return typeof name === 'string' && Object.hasOwn(PROBLEMS, name)
}

export const entryOf = (name: ProblemName): Entry => PROBLEMS[name]

/** How many times each problem came in this session, for a report. */
export const met = new Map<ProblemName, number>()

/** Notes a problem: it is counted, and why it came goes to Claude Code's own debug log, on this computer. */
export function noteProblem($: EngineInterface, name: ProblemName, detail: string) {
  met.set(name, (met.get(name) ?? 0) + 1)
  $.ui.log(`${PROBLEMS[name].code} ${name}: ${detail}`, { to: 'debug' })
}
