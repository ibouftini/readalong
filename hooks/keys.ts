// The one shortcut of a terminal session: ctrl+space, which plays and pauses, as the space bar does
// elsewhere. It does what the moment calls for: it reads the last answer, pauses the reading under
// way, or goes on with the one paused. It leaves what is typed at the prompt as it was. All the rest
// is a press in the player, or in the /readalong panel, whose keys are single letters.
//
// ctrl+x l, for listen, does the same where ctrl+space never gets here: VS Code keeps it for itself
// in its own terminal, and a system may switch keyboards with it. A chord reaches a plugin only
// while Claude Code binds it nowhere: ctrl+x p was free in 2.1.337, and is not in 2.1.357.

import type { EngineInterface } from 'claude-code'

import { lastAnswer, readLastAnswer } from './answers'
import { sentenceNow, toggle } from './reader'
import type { Settings } from './state'

/**
 * Listens, pauses or goes on, and says whether it did: with no answer to read, the key goes on to
 * Claude Code. The person's keys wait for this, 50 ms at most, so it never waits for the voice.
 */
export async function playOrPause($: EngineInterface, s: Settings): Promise<boolean> {
  if (sentenceNow() !== undefined) {
    void toggle($).catch(() => undefined)
    return true
  }
  if ((await lastAnswer($)) === null) return false
  void readLastAnswer($, s).catch(() => undefined)
  return true
}

/** The shortcut as this terminal takes it, to show. */
export async function shortcut($: EngineInterface): Promise<string> {
  return (await $.env.get('TERM_PROGRAM')) === 'vscode' ? 'ctrl+x l' : 'ctrl+space'
}

/**
 * Up to 0.3.0 a letter sent alone worked the player: r at any time, and p, b, n, s and w while a
 * reply was read. It could be an answer to Claude, which never got it, so every letter now goes to
 * Claude. Someone who sends one where it used to work is told of the shortcut, once.
 */
export async function tellOfShortcut($: EngineInterface, sent: string) {
  const wasTaken = sent === 'r' ? (await lastAnswer($)) !== null : /^[pbnsw]$/.test(sent) && sentenceNow() !== undefined
  if (!wasTaken || !(await $.session.surfaces()).includes('terminal') || (await $.store.get('toldOfShortcut')) === true) return
  await $.store.set('toldOfShortcut', true)
  $.ui.toast(`Use ${await shortcut($)}: letters go to Claude`)
}
