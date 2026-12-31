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
// it, and once the voice is free when another session is read or a microphone records.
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
import { nameToSay, UNSAYABLE } from './naming'
import { settingNow } from './picks'
import { entryOf, noteProblem } from './problems'
import type { ProblemName } from './problems'
import { chimeAlone, chimeOver, dropBetween, isReadingOn, isUnheard, makeClip, sayBetween } from './reader'
import type { Line } from './reader'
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

/** What the engine asked the person: the tool, and what it was called with. */
export type Ask = { tool: string; input: unknown }

/** How a turn of Claude's ended on an error: refused, or with part of an answer written. */
export type Stop = { isRefused: boolean; isCut: boolean; ms: number }

/** One prompt that waits, or a stop to be told. */
type Wait = {
  reason?: SessionState['waitingFor']
  stop?: Stop
  /** Which problem that stop is, once its kind is known. */
  name?: ProblemName
  timer?: Timer
  /** Whether it was answered, or gave way to another. */
  isOver: boolean
  /** Whether it has been called out once. */
  isSaid: boolean
  /** The name the call holds the voice under, while it does. */
  owner?: string
}

let waiting: Wait | null = null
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

/** Which problem a stop is. A limit or the account comes first: "write continue" would not help. */
function nameOf({ isRefused, isCut }: Stop): ProblemName {
  if (isRefused) return 'claude-refused'
  if (failure === 'rate_limit') return 'claude-limit'
  if (/auth|account|billing|credential|verification/.test(failure)) return 'claude-account'
  return isCut || failure === 'max_output_tokens' ? 'claude-cut-off' : 'claude-stopped'
}

/** Notes what the session is doing: a prompt that waits is called out, and one no longer there is not. */
export function noteState($: $, s: Settings, now: SessionState) {
  // A stop is told all the same as the session rests after it, or as Claude Code opens its own menu for a limit.
  if (waiting?.stop !== undefined && (now.status === 'idle' || (now.waitingFor === 'dialog open' && asks.length === 0))) return
  dropCall($)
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
  if (!(await settingNow($, s, 'alert')) && !(w.stop !== undefined && (await settingNow($, s, 'autoRead')))) return ring($, s, w)
  if (w.isOver) return
  const problem = await ensureUp($, s)
  if (problem !== null) return cannotCall($, s, problem)
  const [speed, voice, lines] = await Promise.all([settingNow($, s, 'speed'), settingNow($, s, 'voice'), linesFor($, s, w)])
  const clips: string[] = []
  for (const line of lines) {
    const made = w.isOver ? undefined : await makeClip($, s, line, speed, voice, '')
    if (made === undefined) return
    if (!made.ok) return cannotCall($, s, problemOf(made, 'sentence-failed'))
    clips.push(String(made.data.clip))
  }
  if (w.isOver) return
  const isSaid = isReadingOn() ? await sayBetween(clips) : await sayAlone($, s, w, clips)
  if (w.isOver || (isSaid && (w.isSaid || w.stop !== undefined))) return
  later($, s, w, isSaid ? AGAIN_MS : RETRY_MS)
  w.isSaid ||= isSaid
}

/** Rings the chime for a prompt that is not said, with auto-read off; once a microphone is done, if one records. */
async function ring($: $, s: Settings, w: Wait) {
  if (await settingNow($, s, 'autoRead')) return
  const rung = w.isOver ? null : await chimeAlone($, s, () => !w.isOver, w.stop !== undefined)
  if (rung === 'mic' && !w.isOver) later($, s, w, RETRY_MS)
  else await cannotCall($, s, rung)
}

/** Says `clips` with nothing being read here; false when the voice is another session's, or a microphone records. */
async function sayAlone($: $, s: Settings, w: Wait, clips: readonly string[]): Promise<boolean> {
  // A new name each time: the service refuses for good one that a microphone stopped.
  const owner = crypto.randomUUID()
  const claimed = await call($, '/v1/claim', { owner, yields: true, ignores_mic: !(await settingNow($, s, 'micPause')) })
  // While another session is read, a stop is told by its sound: one limit may stop several sessions at once.
  if (w.stop !== undefined && claimed.ok && claimed.data.reason === 'heard') {
    await cannotCall($, s, await chimeOver($, s, 'down', owner))
    return true
  }
  if (!claimed.ok || claimed.data.granted !== true) return false
  w.owner = owner
  let ended = 'done'
  let problem: Problem | null = null
  for (const clip of clips) if (ended === 'done' && !w.isOver) ({ ended, problem = null } = await playOut($, { clip }, owner, s.player))
  w.owner = undefined
  await call($, '/v1/release', { owner })
  await cannotCall($, s, problem)
  return !isUnheard(ended)
}

/** What is said, sentence by sentence, made easy to say by the rules a reply is read by. */
async function linesFor($: $, s: Settings, w: Wait): Promise<Line[]> {
  const rules = await voiceOf($, s)
  const name = await nameToSay($, { always: true })
  // Two prompts at once, as a subagent's beside Claude's: which one shows is not known, so neither is named.
  const ask = asks.length === 1 ? asks[0] : undefined
  const questions = ask?.tool === 'AskUserQuestion' ? questionsIn(ask.input) : []
  const isAnswer = questions.length > 0 || w.reason === 'input needed'
  const what = isAnswer ? `answer${questions.length > 1 ? ` to ${questions.length} questions` : ''}` : `OK${ask === undefined ? '' : wanted(ask)}`
  const { what: stopped, todo } = w.name === undefined ? { what: '', todo: '' } : entryOf(w.name)
  const said = `${name === undefined ? '' : `In ${name}, `}${stopped === '' ? `Claude is ${w.isSaid ? 'still ' : ''}waiting for your ${what}.` : `${stopped} ${todo}`.trim()}`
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
