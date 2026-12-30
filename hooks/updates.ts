// Updates: what Claude writes in the middle of its work, between tool calls ("I found the bug, now
// fixing it"). With auto-read on All they are read as they come; on Answers, or off, never.
//
// They are news, and Claude may write five while the first is being said. So they never queue:
//
// - An update is read when nothing else is, with no chime: that is the answer's, and says it is ready.
// - While one is read, only the newest waits; the older ones are passed over, and are on screen.
//   A long one gives way to it after `HEARD` sentences.
// - The answer waits for the end of a sentence at most (`afterUpdate`), and none is read after it.
// - Stop silences the rest of the turn's updates, not its answer. A message sent ends the reading,
//   as ever, and what Claude writes from then on is read again: it may well be about that message.
// - While a reply is read by hand, or paused, or another session is heard, or a microphone records,
//   updates are passed over. What goes wrong is left for the answer to say.

import type { EngineInterface, TurnStepChunk } from 'claude-code'

import { beginResponse, noteUpdate, unreadLanguage, voiceOf } from './answers'
import { restorePicks } from './picks'
import { finishUpdate, isTaken, leave, shortenUpdate, start, stopsSoFar, updateEnd } from './reader'
import { ensureUp } from './service'
import type { Settings } from './state'
import { markOf, parse } from './text'

type $ = EngineInterface

/** How many sentences of an update are heard before it gives way to a newer one. */
const HEARD = 3

/** An update: its text, and how many reply blocks were drawn before its own could be. */
type Update = { text: string; after: number }

type Turn = {
  id: string
  /** How many times stop had been pressed as the turn began: once more, and its updates are silent. */
  stops: number
  /** The text of the update last read to its end. */
  heard: string
  /** Whether Claude has written a text with no tool call after it: an answer of its own, whatever its words. */
  hasAnswer: boolean
  /** Reads an update with the turn's own `$`: a step's may end with the step, when Claude is interrupted. */
  hear: (update: Update) => Promise<void>
}

/** The turn under way in the conversation, or the last one; a subagent's never is. */
let turn: Turn | null = null

/** The updates are numbered as they come; only the `newest` may still be read. */
let count = 0
let newest = 0
/** How many messages the person has sent. */
let messages = 0

export function beginTurn(id: string, hear: Turn['hear']) {
  turn = { id, stops: stopsSoFar(), heard: '', hasAnswer: false, hear }
}

/**
 * Follows a response as it is written, given each of its pieces: a text is an update once a tool
 * call follows it in the same response. One with no tool call is the answer, which `turn.complete` reads.
 */
export function followStep(turnId: string): (chunk: TurnStepChunk) => void {
  const after = beginResponse()
  const texts = new Map<number, string>()
  let hasTool = false
  return chunk => {
    if (chunk.kind === 'text') texts.set(chunk.index, (texts.get(chunk.index) ?? '') + chunk.text)
    if (chunk.kind === 'tool') hasTool = true
    if ((chunk.kind !== 'tool' && chunk.kind !== 'stop') || turn?.id !== turnId) return
    for (const text of texts.values()) {
      if (text.trim() === '') continue
      if (hasTool) void turn.hear({ text, after }).catch(() => undefined)
      else turn.hasAnswer = true
    }
    texts.clear()
  }
}

/** Reads an update, at once or after the one being read, unless a newer one comes first. */
export async function hearUpdate($: $, s: Settings, { text, after }: Update) {
  const order = (count += 1)
  const its = turn
  if (its === null || its.stops !== stopsSoFar()) return
  const now = await restorePicks($, s)
  if (!now.autoRead || !now.readUpdates) return
  const speech = parse(text, await voiceOf($, s), now.cues).sentences
  if (speech.length === 0 || (await unreadLanguage($, s, text)) !== null || order < newest) return
  newest = order
  shortenUpdate(HEARD)
  await updateEnd()
  // A voice that takes seconds to start may find a newer update waiting.
  const problem = await ensureUp($, s)
  const mark = markOf(text)
  if (problem !== null || order !== newest || its !== turn || its.stops !== stopsSoFar() || isTaken(mark)) return
  await start($, s, noteUpdate(text, after), mark, speech, now.speed, now.voice, { yields: true, isUpdate: true })
  if ((await updateEnd()) === true) its.heard = text.trim()
}

/** The updates not read yet are old news: the turn has ended, or the person has sent a message. */
export function dropUpdates() {
  newest = count += 1
}

/** Ends the reading as the person sends a message, and drops what waited after it. */
export async function moveOn($: $) {
  messages += 1
  dropUpdates()
  await leave($)
}

/**
 * Waits until the turn's answer may be read: until the end of the sentence being heard, when an
 * update is. False when it is not to be read: it is the last update, heard already, as the turn
 * ended with nothing more written; or the person pressed stop or sent a message while it waited,
 * as either ends a reading that was asked for.
 */
export async function afterUpdate($: $, answer: string): Promise<boolean> {
  if (turn !== null && !turn.hasAnswer && turn.heard === answer.trim()) return false
  const asOf = [stopsSoFar(), messages]
  await finishUpdate($, markOf(answer))
  return asOf[0] === stopsSoFar() && asOf[1] === messages
}
