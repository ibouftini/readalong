// Says aloud that Claude is waiting, as soon as a permission prompt or a question opens.
//
// It is not held back for someone who may be reading the prompt: whoever turns the alert on asked to
// be called. It is said once, once more if it still waits minutes later, and taken back the moment
// it is answered, even mid-word.
//
// With the alert and auto-read both off, the chime rings instead, once, if one is picked: it says
// that this session calls, to someone at work in another.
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
// each is only noted as it comes, and they are put together when it is time to speak.

import type { EngineInterface, SessionState, Timer } from 'claude-code'

import { unreadLanguage, voiceOf } from './answers'
import { settingNow } from './picks'
import { chimeAlone, dropBetween, isReadingOn, isUnheard, makeClip, sayBetween } from './reader'
import type { Line } from './reader'
import { call, ensureUp, playOut, voiceStatus } from './service'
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

/** One prompt that waits. */
type Wait = {
  reason: SessionState['waitingFor']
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

/** Notes what the session is doing: a prompt that waits is called out, and one no longer there is not. */
export function noteState($: $, s: Settings, now: SessionState) {
  void withdraw($).catch(() => undefined)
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

function later($: $, s: Settings, w: Wait, ms: number) {
  w.timer = $.clock.after(ms, () => void callOut($, s, w).catch(() => undefined))
}

/** Calls the person, or puts it off. Where there is no voice to call with, nothing shows either: they asked for none now. */
async function callOut($: $, s: Settings, w: Wait) {
  // A dialog that asks nothing for Claude is the person's own, such as /config: they are there.
  if (w.reason === 'dialog open' && asks.length === 0) return
  if (!(await settingNow($, s, 'alert'))) return ring($, s, w)
  if (w.isOver || (await ensureUp($, s)) !== null) return
  const [speed, voice, lines] = await Promise.all([settingNow($, s, 'speed'), settingNow($, s, 'voice'), linesFor($, s, w)])
  const clips: string[] = []
  for (const line of lines) {
    const made = w.isOver ? undefined : await makeClip($, s, line, speed, voice, '')
    if (!made?.ok) return
    clips.push(String(made.data.clip))
  }
  if (w.isOver) return
  const isSaid = isReadingOn() ? await sayBetween(clips) : await sayAlone($, s, w, clips)
  if (w.isOver || (isSaid && w.isSaid)) return
  later($, s, w, isSaid ? AGAIN_MS : RETRY_MS)
  w.isSaid ||= isSaid
}

/** Rings the chime for a prompt that is not said, with auto-read off; once a microphone is done, if one records. */
async function ring($: $, s: Settings, w: Wait) {
  if (await settingNow($, s, 'autoRead')) return
  const isRung = w.isOver || (await chimeAlone($, s, () => !w.isOver))
  if (!isRung && !w.isOver) later($, s, w, RETRY_MS)
}

/** Says `clips` with nothing being read here; false when the voice is another session's, or a microphone records. */
async function sayAlone($: $, s: Settings, w: Wait, clips: readonly string[]): Promise<boolean> {
  // A new name each time: the service refuses for good one that a microphone stopped.
  const owner = crypto.randomUUID()
  const claimed = await call($, '/v1/claim', { owner, yields: true, ignores_mic: !(await settingNow($, s, 'micPause')) })
  if (!claimed.ok || claimed.data.granted !== true) return false
  w.owner = owner
  let ended = 'done'
  for (const clip of clips) if (ended === 'done' && !w.isOver) ended = await playOut($, clip, owner, s.player)
  w.owner = undefined
  await call($, '/v1/release', { owner })
  return !isUnheard(ended)
}

/** What is said, sentence by sentence, made easy to say by the rules a reply is read by. */
async function linesFor($: $, s: Settings, w: Wait): Promise<Line[]> {
  const rules = await voiceOf($, s)
  const status = await voiceStatus($)
  // With one session open there is no doubt which it is, and its name would be noise.
  const name = status.state === 'running' && status.sessions > 1 ? named(await $.session.root()) : undefined
  // Two prompts at once, as a subagent's beside Claude's: which one shows is not known, so neither is named.
  const ask = asks.length === 1 ? asks[0] : undefined
  const questions = ask?.tool === 'AskUserQuestion' ? questionsIn(ask.input) : []
  const isAnswer = questions.length > 0 || w.reason === 'input needed'
  const what = isAnswer ? `answer${questions.length > 1 ? ` to ${questions.length} questions` : ''}` : `OK${ask === undefined ? '' : wanted(ask)}`
  const said = `${name === undefined ? '' : `In ${name}, `}Claude is ${w.isSaid ? 'still ' : ''}waiting for your ${what}.`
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

/** A run of letters and digits too long to be words: a key, a token, an address. */
const UNSAYABLE = /\S{25}|(?=\S*\d)\S{20}/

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
