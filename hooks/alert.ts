// Says aloud that Claude is waiting, as soon as a permission prompt or a question opens, and that it
// stopped on an error, which is said with auto-read on too.
//
// It is not held back for someone who may be reading the prompt: whoever turns the alert on asked to
// be called. It is said once, once more if it still waits minutes later, and taken back the moment
// it is answered, even mid-word.
//
// With the alert and auto-read both off, the chime rings instead, once, if one is picked: it says
// that this session calls, to someone at work in another. For a stop it is another sound, which falls:
// that of an answer would say that all is well.
//
// It waits its turn: said between two sentences of this session's own reading, which goes on after
// it, and once the voice is free when another session is read or a microphone records. Over another
// session's reading the chime rings once, at once, so the person knows before that reading ends.
//
// Two other things call, once each. An answer, with auto-read off, that ends by asking the person to
// decide (`questionIn`): the question is said in the chime's place. And an answer that auto-read could
// not read, as another session was read or a microphone recorded: once the voice is free it says that
// the answer is ready, alert or not, for an hour at most.
//
// What is said is short, and only what is certain: the tool, and the program or file by its name.
// Never the command, its path or its arguments, which may hold a secret; nor Claude's description
// of it, which may be wrong. A command that is more than one plain program is "a command".
//
// The engine says that the session waits (`session.state`), and apart from it what it asks
// (`classic.PermissionRequest`): the first comes first in the editor, the second in a terminal. So
// each is only noted as it comes, and they are put together when it is time to speak. So are the end
// of a turn on an error (`turn.complete`) and its kind (`classic.StopFailure`), in either order too.

import type { EngineInterface, SessionState, Timer } from 'claude-code'

import { newestReply, noteEngineLine, unreadLanguage, voiceOf } from './answers'
import { languageOf, QUOTED } from './language'
import { nameToSay, UNSAYABLE } from './naming'
import { callingChime, settingNow } from './picks'
import { entryOf, noteProblem } from './problems'
import type { ProblemName } from './problems'
import { chimeAlone, chimeOver, dropBetween, isHeld, isReadingOn, isUnheard, makeClip, sayBetween } from './reader'
import type { Busy, Line } from './reader'
import { showProblem } from './report'
import { call, ensureUp, playOut, problemOf } from './service'
import type { Problem } from './service'
import type { Settings } from './state'
import { parse } from './text'

type $ = EngineInterface

/** How long the engine is given to say what is asked, which in the editor comes after the wait itself. */
const SETTLE_MS = 500
/** How long after the first call the one other comes. */
const AGAIN_MS = 5 * 60_000
/** How long until the voice is asked for again, while it is another's or a microphone records. */
const RETRY_MS = 5_000
/** How long an answer that could not be read is worth telling of. */
const READY_MS = 60 * 60_000

/** What the engine asked the person: the tool, and what it was called with. */
export type Ask = { tool: string; input: unknown }

/** How a turn of Claude's ended on an error: refused, or with part of an answer written. */
export type Stop = { isRefused: boolean; isCut: boolean; ms: number }

/** One prompt that waits; or what is told once: a stop, a question an answer ends with, or an answer that could not be read. */
type Wait = {
  reason?: SessionState['waitingFor']
  stop?: Stop
  /** Which problem that stop is, once its kind is known. */
  name?: ProblemName
  question?: string
  /** That answer, by its mark, and until when it is told. */
  ready?: { mark: string; until: number }
  timer?: Timer
  /** Whether it was answered, or gave way to another. */
  isOver: boolean
  /** Whether it has been called out once. */
  isSaid: boolean
  /** Whether the chime has rung for it over another session's reading. */
  isRung?: boolean
  /** The name the call holds the voice under, while it does. */
  owner?: string
}

let waiting: Wait | null = null
const isToldOnce = (w: Wait) => w.stop !== undefined || w.question !== undefined || w.ready !== undefined
/** What was asked since the session last waited for nothing. */
let asks: Ask[] = []

/** Notes what the person is asked, until the session waits no more; gives what forgets it sooner. */
export function noteAsk(ask: Ask): () => void {
  asks.push(ask)
  return () => (asks = asks.filter(other => other !== ask))
}

/** A turn that runs longer than this is one the person may have left. */
const LEFT_MS = 60_000
/** Why Claude last stopped, in Claude Code's word for it. */
let failure = ''
/** Whether a stop has been told, with no answer since: a limit met again and again is told once. */
let isStopTold = false
/** Whether the person has sent a message whose turn has not ended. */
let isAsked = false

export function noteMessage() {
  isAsked = true
}

export function noteStart() {
  failure = ''
}

/** Notes why a turn of Claude's failed. The line Claude Code writes of it is no reply, and may hold an address. */
export function noteFailure(kind: string, line: string | undefined) {
  failure = kind
  if (line !== undefined) noteEngineLine(line)
}

/** Notes that a turn ended: on an answer, or with a `stop`, which is told unless the one before was and the person has not been away since. */
export function noteEnd($: $, s: Settings, stop?: Stop) {
  const isAway = isAsked && stop !== undefined && stop.ms > LEFT_MS
  isAsked = false
  if (stop === undefined) {
    isStopTold = false
  } else if (!isStopTold || isAway) {
    isStopTold = true
    dropCall($)
    waiting = { stop, isOver: false, isSaid: false }
    later($, s, waiting, SETTLE_MS)
  }
}

/** Calls the person to the question an answer ends with (`questionIn`). */
export function noteQuestion($: $, s: Settings, question: string) {
  dropCall($)
  waiting = { question, isOver: false, isSaid: false }
  later($, s, waiting, SETTLE_MS)
}

/** Whether a microphone kept the last answer from being read, and has not been found free since; and whether the person was told of one that stays so. */
let isMicKept = false
let isMicTold = false

/** Notes how auto-read fared with an answer, by its `mark`: where the voice was `busy`, it tells of the answer once it is free. */
export async function noteRead($: $, s: Settings, mark: string, busy: Busy | undefined) {
  if (busy === 'mic') {
    const isStill = isMicKept && !isMicTold
    isMicTold ||= isStill
    $.ui.toast(
      isStill
        ? 'Not read: a program keeps using your microphone. To hear answers all the same, turn off "Pause for the microphone" in readalong\'s settings'
        : 'This answer is ready, and not read: a program is using your microphone',
    )
  }
  isMicKept = busy === 'mic'
  const until = (await $.clock.now()) + READY_MS
  // A prompt that came meanwhile goes before it.
  if (busy === undefined || (waiting !== null && !isToldOnce(waiting))) return
  dropCall($)
  waiting = { ready: { mark, until }, isOver: false, isSaid: false }
  later($, s, waiting, RETRY_MS)
}

/** Looks, as a turn begins, whether the microphone that kept the last answer from being read is free by now: one used to dictate is. */
export async function lookAtMic($: $, s: Settings) {
  const owner = crypto.randomUUID()
  if (isMicKept && (await claimFor($, s, owner)) === 'granted') await call($, '/v1/release', { owner })
}

/** Claims the voice for a call where no one is read and no microphone records, and gives what came of it. */
async function claimFor($: $, s: Settings, owner: string): Promise<'granted' | 'failed' | Busy> {
  const claimed = await call($, '/v1/claim', { owner, yields: true, ignores_mic: !(await settingNow($, s, 'micPause')) })
  if (!claimed.ok) return 'failed'
  const isMic = claimed.data.reason === 'mic'
  isMicKept &&= isMic
  return claimed.data.granted === true ? 'granted' : isMic ? 'mic' : 'heard'
}

/** Which problem a stop is. A limit or the account comes first: "write continue" would not help. */
function nameOf({ isRefused, isCut }: Stop): ProblemName {
  if (isRefused) return 'claude-refused'
  if (failure === 'rate_limit') return 'claude-limit'
  if (/auth|account|billing|credential|verification/.test(failure)) return 'claude-account'
  return isCut || failure === 'max_output_tokens' ? 'claude-cut-off' : 'claude-stopped'
}

/** Notes what the session is doing: a prompt that waits is called out, and one no longer there is not. */
export function noteState($: $, s: Settings, now: SessionState) {
  // What is told once is told all the same as the session rests after it, or as Claude Code opens its own menu for a limit.
  if (waiting !== null && isToldOnce(waiting) && (now.status === 'idle' || (now.waitingFor === 'dialog open' && asks.length === 0))) return
  // An answer not heard yet is told after a turn of Claude's own too, as when a background task ends.
  if (waiting?.ready === undefined || !isHeld(waiting.ready.mark) || now.status === 'waiting') dropCall($)
  if (now.status !== 'waiting') {
    asks = []
    return
  }
  waiting = { reason: now.waitingFor, isOver: false, isSaid: false }
  later($, s, waiting, SETTLE_MS)
}

/** Takes the call back: not said if it has not been, and cut off if it is being said. */
export async function withdraw($: $) {
  const w = waiting
  waiting = null
  if (w === null) return
  w.isOver = true
  w.timer?.cancel()
  await Promise.all([dropBetween($), w.owner === undefined ? undefined : call($, '/v1/release', { owner: w.owner })])
}

/** The same, without waiting for it. */
function dropCall($: $) {
  void withdraw($).catch(() => undefined)
}

function later($: $, s: Settings, w: Wait, ms: number) {
  w.timer = $.clock.after(ms, () => void callOut($, s, w).catch(() => undefined))
}

/** Which problems kept a call from being heard, each shown once: none asked for this call now. */
const shown = new Set<string>()

/** Says in a box, under reply `id`, why a call was not heard; again only once one was. */
export async function cannotCall($: $, s: Settings, problem: Problem | 'mic' | null, id = newestReply()) {
  if (problem === null) shown.clear()
  if (problem === null || problem === 'mic' || id === undefined || shown.has(problem.code)) return
  shown.add(problem.code)
  await showProblem($, s, id, problem)
}

/** Calls the person, or puts it off. */
async function callOut($: $, s: Settings, w: Wait) {
  // A dialog that asks nothing for Claude is the person's own, such as /config: they are there.
  if (w.reason === 'dialog open' && asks.length === 0) return
  if (w.stop !== undefined && w.name === undefined) {
    w.name = nameOf(w.stop)
    noteProblem($, w.name, failure)
  }
  if (w.ready !== undefined) {
    if (!isHeld(w.ready.mark) || (await $.clock.now()) > w.ready.until || !(await settingNow($, s, 'autoRead'))) return
  } else if (!(await settingNow($, s, 'alert')) && !(w.stop !== undefined && (await settingNow($, s, 'autoRead')))) return ring($, s, w)
  if (w.isOver) return
  const problem = await ensureUp($, s)
  if (problem !== null) return cannotCall($, s, problem)
  // An answer's turn comes after a reading here, not in the middle of it.
  const isSaid = isReadingOn() && w.ready === undefined ? await sayAmid($, s, w) : await sayAlone($, s, w)
  if (isSaid === undefined || w.isOver || (isSaid && (w.isSaid || isToldOnce(w)))) return
  later($, s, w, isSaid ? AGAIN_MS : RETRY_MS)
  w.isSaid ||= isSaid
}

/** Makes what is said of a call, for the `owner` that holds the voice; undefined when it is over meanwhile, or cannot be made, which a box says. */
async function clipsFor($: $, s: Settings, w: Wait, owner = ''): Promise<string[] | undefined> {
  const [speed, voice, lines] = await Promise.all([settingNow($, s, 'speed'), settingNow($, s, 'voice'), linesFor($, s, w)])
  const clips: string[] = []
  for (const line of lines) {
    const made = w.isOver ? undefined : await makeClip($, s, line, speed, voice, owner)
    if (made?.ok === false) await cannotCall($, s, problemOf(made, 'sentence-failed'))
    if (made?.ok !== true) return undefined
    clips.push(String(made.data.clip))
  }
  return w.isOver ? undefined : clips
}

/** Says a call between two sentences of this session's reading: false when it ended or paused first, undefined when there is nothing to say. */
async function sayAmid($: $, s: Settings, w: Wait): Promise<boolean | undefined> {
  const clips = await clipsFor($, s, w)
  return clips === undefined ? undefined : sayBetween(clips)
}

/** Rings the chime for a prompt that is not said, with auto-read off; once a microphone is done, if one records. */
async function ring($: $, s: Settings, w: Wait) {
  if (await settingNow($, s, 'autoRead')) return
  const rung = w.isOver ? null : await chimeAlone($, s, () => !w.isOver, w.stop !== undefined)
  if (rung === 'mic' && !w.isOver) later($, s, w, RETRY_MS)
  else await cannotCall($, s, rung)
}

/**
 * Says a call with nothing being read here: false when the voice is another session's, or a microphone
 * records, and undefined when there is nothing to say. The voice is asked for before anything is made.
 */
async function sayAlone($: $, s: Settings, w: Wait): Promise<boolean | undefined> {
  // A new name each time: the service refuses for good one that a microphone stopped.
  const owner = crypto.randomUUID()
  const claimed = await claimFor($, s, owner)
  // Over another session's reading it rings, once. That is all of a stop, by its own sound, as one limit
  // may stop several sessions at once; and an answer has rung as it came.
  if (claimed === 'heard' && !w.isOver && !w.isRung && w.ready === undefined) {
    w.isRung = true
    const sound = w.stop === undefined ? await callingChime($, s) : 'down'
    if (sound !== 'off') await cannotCall($, s, await chimeOver($, s, sound, owner))
    if (w.stop !== undefined) return true
  }
  if (claimed !== 'granted') return false
  w.owner = owner
  const clips = await clipsFor($, s, w, owner)
  let ended = 'done'
  let problem: Problem | null = null
  for (const clip of clips ?? []) if (ended === 'done' && !w.isOver) ({ ended, problem = null } = await playOut($, { clip }, owner, s.player))
  w.owner = undefined
  await call($, '/v1/release', { owner })
  if (clips === undefined) return undefined
  await cannotCall($, s, problem)
  return !isUnheard(ended)
}

/** What is said, sentence by sentence, made easy to say by the rules a reply is read by. */
async function linesFor($: $, s: Settings, w: Wait): Promise<Line[]> {
  const rules = await voiceOf($, s)
  const name = await nameToSay($, { always: true })
  // "In Login bug" alone may be taken for what the sentence is about: it is a session's name.
  const where = name === undefined ? '' : `In session ${name}, `
  if (w.ready !== undefined) return parse(`${where}${where === '' ? 'The' : 'the'} answer is ready.`, rules).sentences
  if (w.question !== undefined) return [`${where}Claude asks:`, w.question].flatMap(said => parse(said, rules).sentences)
  // Two prompts at once, as a subagent's beside Claude's: which one shows is not known, so neither is named.
  const ask = asks.length === 1 ? asks[0] : undefined
  const questions = ask?.tool === 'AskUserQuestion' ? questionsIn(ask.input) : []
  const isAnswer = questions.length > 0 || w.reason === 'input needed'
  const what = isAnswer ? `answer${questions.length > 1 ? ` to ${questions.length} questions` : ''}` : `OK${ask === undefined ? '' : wanted(ask)}`
  const { what: stopped, todo } = w.name === undefined ? { what: '', todo: '' } : entryOf(w.name)
  const said = `${where}${stopped === '' ? `Claude is ${w.isSaid ? 'still ' : ''}waiting for your ${what}.` : `${stopped} ${todo}`.trim()}`
  // A question short enough to keep in mind is asked, to be thought about on the way back.
  const [question = ''] = questions.length === 1 ? questions : []
  const isAsked = question !== '' && question.length <= 120 && !UNSAYABLE.test(question) && (await unreadLanguage($, s, question)) === null
  return [...parse(said, rules).sentences, ...(isAsked ? parse(question, rules).sentences : [])]
}

/** What Claude would do with the person's OK, from the tool and what it was called with. */
function wanted({ tool, input }: Ask): string {
  const code = (name: string | undefined, otherwise: string) => (name === undefined ? otherwise : `\`${name}\``)
  if (tool === 'Bash' || tool === 'PowerShell') return ` to run ${code(programIn(textIn(input, 'command')), 'a command')}`
  if (tool === 'Edit' || tool === 'Write' || tool === 'Read') return ` to ${tool.toLowerCase()} ${code(named(textIn(input, 'file_path')), 'a file')}`
  if (tool === 'NotebookEdit') return ` to edit ${code(named(textIn(input, 'notebook_path')), 'a notebook')}`
  if (tool === 'WebFetch') return ' to open a web page'
  if (tool === 'WebSearch') return ' to search the web'
  if (tool === 'ExitPlanMode') return ' on its plan'
  // A connector's tool, by the connector: mcp__claude_ai_Notion__search.
  const connector = named((/^mcp__(?:claude_ai_)?(.+?)__/.exec(tool)?.[1] ?? '').replace(/_+/g, ' '))
  return connector === undefined ? '' : ` to use ${connector}`
}

/** The last name of a path, if it can be said: not one that is long, or may be a key. */
function named(path: string): string | undefined {
  const name = path.split(/[\\/]/).filter(part => part !== '').at(-1) ?? ''
  return /^[\p{L}\p{N}._@+-][\p{L}\p{N} ._@+-]{0,39}$/u.test(name) && !UNSAYABLE.test(name) ? name : undefined
}

/** Programs that run the one named after them: "run timeout" would make any command sound harmless. */
const RUNS_ANOTHER = /^(?:builtin|command|env|eval|exec|find|nice|nohup|setsid|stdbuf|time|timeout|watch|xargs)$/

/**
 * The program a command runs, where it is one plain command. Anything a shell would do besides, a
 * second command, a redirection, a value put in, leaves it unnamed: "git" alone would hide it.
 */
function programIn(command: string): string | undefined {
  // What is quoted is only a word to the shell. It stands as a mark no program's name has: "rm" is not named x.
  const bare = command.trim().replace(/'[^'\\]*'|"[^"\\$`]*"/g, '~')
  if (/[^\p{L}\p{N} ._@+:,=~/*?%^-]/u.test(bare)) return undefined
  const program = bare.split(' ')[0]?.split('/').at(-1) ?? ''
  return /^[A-Za-z][\w.+-]{0,19}$/.test(program) && !UNSAYABLE.test(program) && !RUNS_ANOTHER.test(program) ? program : undefined
}

/** The value of `key` in what a tool was called with; '' when it is no text. */
function textIn(input: unknown, key: string): string {
  const value = fieldIn(input, key)
  return typeof value === 'string' ? value : ''
}

function questionsIn(input: unknown): string[] {
  const questions = fieldIn(input, 'questions')
  return Array.isArray(questions) ? questions.map(question => textIn(question, 'question')) : []
}

function fieldIn(input: unknown, key: string): unknown {
  return typeof input === 'object' && input !== null ? Object.entries(input).find(([name]) => name === key)?.[1] : undefined
}

/** How a question for a decision opens: its sentence, or a part of it after a comma, a colon or a dash. Only these, as a question missed costs less than a call for nothing. */
const DECISIONS = [
  String.raw`(?:shall|should) (?:I|we)`,
  String.raw`(?:may|can) I`,
  String.raw`(?:(?:do|would) you (?:want|like|prefer)|want) (?:me|us) to`,
  String.raw`(?:do you want|would you like) to (?:proceed|continue|go ahead|keep|merge|commit|push|deploy|delete|remove|replace|use|start|stop|run)`,
  String.raw`(?:do|would) you prefer`,
  String.raw`would you rather`,
  String.raw`which (?:one|option|approach|way|version|of (?:these|those|them|the))`,
  String.raw`which(?: \w+){0,3} (?:(?:should|shall) (?:I|we)|(?:do|would) you (?:want|like|prefer))`,
  String.raw`(?:how|what|where|when) (?:(?:should|shall) (?:I|we)|(?:do you want|would you like) me to)`,
  String.raw`how (?:do you want|would you like) to`,
  String.raw`(?:(?:is|would) it (?:be )?)?(?:ok|okay|fine|all right|alright) (?:to|if (?:I|we)|for me to|with you (?:to|if))`,
  String.raw`is (?:this|that|it) (?:ok|okay|all right|alright)`,
  String.raw`are you (?:ok|okay|fine|happy) with`,
  String.raw`(?:proceed|go ahead|continue)(?: with [^?]*)?\?$`,
]
const DECISION = new RegExp(String.raw`(?:^|[,;:–—][*_]* |\b(?:and|or|so|then) )[*_]*(?:${DECISIONS.join('|')})(?!\w)`, 'i')
/** An offer, or good manners, which waits for nothing. */
const POLITE = /\b(?:anything|something|what|who|where) else\b|\bhelp (?:you|with)\b|\bmore details?\b|\bfurther\b|\bdo next\b|\b(?:explain|elaborate|clarify|walk you)\b/i

/**
 * The question an English answer ends with, where it asks the person to decide something and is short
 * enough to keep in mind: "Shall I delete it?", not "Does that help?". It is the last sentence of the
 * answer's last paragraph, and not one quoted, or in code, a list or a heading.
 */
export function questionIn(answer: string): string | undefined {
  const last = answer.trim().split(/\n\s*\n/).at(-1) ?? ''
  const isPlain = !/^(?: {4}|\t| {0,3}[>#|])|```|~~~/m.test(last) && !/^ *(?:[-*+]|\d+[.)]) /.test(last.split('\n').at(-1) ?? '')
  // A paragraph of a block of code that was not closed yet, blank lines and all.
  const isInCode = (answer.match(/^ {0,3}(?:```|~~~)/gm)?.length ?? 0) % 2 === 1
  if (!isPlain || isInCode || languageOf(answer).code !== 'en') return undefined
  // What is quoted or in code stands as marks, each in its place, so nothing in it opens or ends a question.
  const marked = last.replace(/`+[^`]*`+/g, code => '~'.repeat(code.length)).replace(QUOTED, quoted => '~'.repeat(quoted.length)).replace(/\n/g, ' ')
  const starts = [...marked.matchAll(/[.!?…][*_)]*\s+/g)].map(end => end.index + end[0].length)
  const from = starts.at(-1) ?? 0
  const bare = marked.slice(from).replace(/[*_]+$/, '')
  const question = last.slice(from).replace(/\n/g, ' ')
  return bare.endsWith('?') && question.length <= 120 && DECISION.test(bare) && !POLITE.test(bare) && !UNSAYABLE.test(question) ? question : undefined
}
