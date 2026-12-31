// The replies of the conversation: which block each answer is drawn in, which one is the last, and
// whether a voice reads its language.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { isSpoken, languageOf } from './language'
import type { Language } from './language'
import { settingsNow } from './picks'
import { placeOf, start } from './reader'
import { hasOwnServer } from './service'
import type { Settings } from './state'
import { markOf, parse } from './text'

// The engine reads each file's state values off its source, so each file names its own.
const noticeState = atom({ plugin: 'readalong', key: 'notice' } as const, null)
const lastReply = atom({ plugin: 'readalong', key: 'lastReply' } as const, null)

/**
 * The reply blocks drawn so far, by the mark of their text: their id, so auto-read can find the
 * block a finished turn's answer is drawn in. Kept small: only the latest blocks matter.
 */
const drawnBlocks = new Map<string, string>()
const DRAWN_KEPT = 200

/**
 * The reply block drawn last, for reading "the last answer" in a conversation resumed from
 * earlier, where no turn has finished in this session yet. Not session state: drawing writes it.
 */
let lastDrawn: { id: string; text: string } | null = null
/** The one drawn before it. */
let drawnBefore: { id: string; text: string } | null = null

/**
 * Claude Code's own lines in a reply's place, which are not replies: the one for a prompt a hook
 * dropped (as readalong did with a lone letter up to 0.3.0), and the one it saves for a turn stopped
 * before any answer, which it does not draw. They get no button, and are never "the last answer".
 */
export function isEngineLine(text: string): boolean {
  const said = text.trim()
  return /^(?:Prompt dropped by a hook|API Error: |You've hit your [\w' ]*limit)/.test(said) || said === 'No response requested.' || errorLines.has(said)
}

/** The lines Claude Code wrote of the errors that ended a turn in this session, as `classic.StopFailure` gives them: most are known by how they begin too. */
const errorLines = new Set<string>()

/** Notes such a line. It may have been drawn already, as a reply: it is the last one no more. */
export function noteEngineLine(text: string) {
  errorLines.add(text.trim())
  if (lastDrawn === null || !isEngineLine(lastDrawn.text)) return
  drawnOrder.delete(lastDrawn.id)
  lastDrawn = drawnBefore
}

/**
 * The order each reply block was first drawn in, by its id: it tells the block of an update being
 * written now from an older one with the same words, as "Now the tests." may come many times. Never
 * cut down, as an old block forgotten would count as new when it is drawn again.
 */
const drawnOrder = new Map<string, number>()

/** The id an answer is read under before the block it is drawn in is known. */
function answerId(mark: string): string {
  return `answer:${mark}`
}

/**
 * The answer that finished last before its block was drawn in its final form, as when the editor
 * draws a turn's last words after the turn has ended, or draws nothing while its panel is hidden.
 * It is read at once under `answerId`; the first block drawn with its text from then on is its
 * block, and shows its player (`aliasOf`). One at a time: a newer answer replaces it.
 *
 * An update (updates.ts) is always read so, as its block is drawn in its final form about when its
 * reading starts: every block drawn with its text goes by it, but for the first `after` blocks,
 * until the next response begins (`beginResponse`).
 */
let awaitedBlock: { mark: string; id: string; after?: number; isDrawn?: boolean } | null = null

/**
 * A response of Claude's is about to be written. An update of the one before whose block is drawn
 * has it: a block drawn from now on in the same words is another's. Gives how many blocks have been
 * drawn so far, which those of this response come after.
 */
export function beginResponse(): number {
  if (awaitedBlock?.isDrawn === true) awaitedBlock = null
  return drawnOrder.size
}

let conversation = 0

/** A block that took over an answer read before it was drawn: the block's id, then the answer's. */
const aliasOf = new Map<string, string>()
const ALIASES_KEPT = 50

/** How many times the conversation has begun again: a reply asked for under an earlier count is gone. */
export function conversationNow(): number {
  return conversation
}

/** The conversation begins again, with /clear, /resume or /branch; a cleared one takes its last answer with it. */
export function beginAgain(isCleared: boolean) {
  if (isCleared) lastDrawn = drawnBefore = null
  conversation += 1
}

/**
 * Notes a reply block as drawn, and gives the ids a reading, an install offer or a notice of it
 * may go by, the one it is read under last: the answer's own where it was read before it was
 * drawn, as `lastReply` names it.
 */
export function noteDrawn(id: string, text: string): string[] {
  const mark = markOf(text)
  const order = drawnOrder.get(id) ?? drawnOrder.size + 1
  drawnOrder.set(id, order)
  drawnBlocks.delete(mark)
  drawnBlocks.set(mark, id)
  if (lastDrawn?.id !== id) drawnBefore = lastDrawn
  lastDrawn = { id, text }
  if (drawnBlocks.size > DRAWN_KEPT) drawnBlocks.delete(drawnBlocks.keys().next().value ?? '')
  // The first block drawn with the text of an answer read before it was drawn is that answer's.
  if (awaitedBlock !== null && awaitedBlock.mark === mark && order > (awaitedBlock.after ?? 0)) {
    aliasOf.set(id, awaitedBlock.id)
    awaitedBlock = awaitedBlock.after === undefined ? null : { ...awaitedBlock, isDrawn: true }
    if (aliasOf.size > ALIASES_KEPT) aliasOf.delete(aliasOf.keys().next().value ?? '')
  }
  const alias = aliasOf.get(id)
  return alias === undefined ? [id] : [id, alias]
}

/** Notes an answer as finished, the last one from now on, and gives the id it is read under. */
export async function noteFinished($: EngineInterface, text: string): Promise<string> {
  const mark = markOf(text)
  const drawnId = drawnBlocks.get(mark)
  const id = drawnId ?? answerId(mark)
  awaitedBlock = drawnId === undefined ? { mark, id } : null
  // Kept for /readalong, which reads the last answer from the keyboard.
  await update($, lastReply, () => ({ id, text }))
  return id
}

/** Gives the id an update is read under, which the block drawn with its `text` shows its player by: one drawn after the first `after`. */
export function noteUpdate(text: string, after: number): string {
  const id = `update:${crypto.randomUUID()}`
  awaitedBlock = { mark: markOf(text), id, after }
  return id
}

/** The block of the reply at the foot of the conversation, where a box of no reply's own shows; undefined with none drawn. */
export function newestReply(): string | undefined {
  return lastDrawn === null ? undefined : [...drawnOrder.keys()].at(-1)
}

/** The last answer: the one that finished last in this session, else the reply drawn last. */
export async function lastAnswer($: EngineInterface) {
  return (await read($, lastReply)) ?? lastDrawn
}

/**
 * Whose voice reads: readalong's, each sentence in its own language; or a speech server of the
 * user's own, which reads in the one voice they named, every sentence as English.
 */
export async function voiceOf($: EngineInterface, s: Settings): Promise<'readalong' | 'own'> {
  return (await hasOwnServer($, s)) ? 'own' : 'readalong'
}

/**
 * The language of a reply that no voice reads, to say so before reading what can be read of it;
 * null for a reply that is read. With a speech server of the user's own, any language but
 * English: its one voice may read it as if it were English.
 */
export async function unreadLanguage($: EngineInterface, s: Settings, text: string): Promise<Language | null> {
  const language = languageOf(text)
  const isRead = (await hasOwnServer($, s)) ? language.code === 'en' : isSpoken(language.code)
  return isRead ? null : language
}

/** Why a reply in a language is not read without asking, after "this reply looks Japanese, and": */
export async function whyUnread($: EngineInterface, s: Settings): Promise<string> {
  return (await hasOwnServer($, s))
    ? 'your speech server reads in the voice you named, which may read it as if it were English'
    : 'readalong has no voice for it yet'
}

/**
 * Reads the answer that finished last, from the panel or by the shortcut: on from where its
 * last reading ended, or from its start with `isFromStart`. One in a language no voice reads asks
 * first (the panel says so), unless `isAsked`.
 */
export async function readLastAnswer($: EngineInterface, s: Settings, isAsked = false, isFromStart = false) {
  const last = await lastAnswer($)
  if (last === null) return
  const now = await settingsNow($, s)
  const speech = parse(last.text, await voiceOf($, s), now.cues).sentences
  const mark = markOf(last.text)
  const from = isFromStart ? 0 : placeOf(mark, speech.length)
  const language = isAsked ? null : await unreadLanguage($, s, last.text)
  if (language !== null) {
    await update($, noticeState, () => ({ id: last.id, language: language.name, hasRest: speech.length > 0 }))
    return void $.ui.toast(`Not read: the last answer looks ${language.name}, and ${await whyUnread($, s)}.`)
  }
  await update($, noticeState, () => null)
  if (speech.length === 0) return void $.ui.toast('The last answer has nothing to read aloud: only code or tables')
  await start($, s, last.id, mark, speech, now.speed, now.voice, { from })
}
