// Reads a reply sentence by sentence.
//
// Each sentence is made into audio by the readalong service (one request at a time, the sentence
// being read first, then about 20 seconds ahead), and the service plays it. Playing one sentence at
// a time is what lets the reader highlight it, step back or forward, pause and change speed without
// losing its place: a step or a new speed stops the sentence playing and starts the one wanted,
// from its audio when it is already made.
//
// Each sentence is read in the language it is written in: an English one in the voice picked, one
// in another language in that language's own voice, or in the voice picked where Kokoro has none
// for it, pronounced by that language's rules; its equations and code names in English.
//
// The service also says when each word of a sentence starts in its audio; while the sentence
// plays, a timer per word moves the reader's place to that word, for the highlight to follow
// when it follows words.
//
// Every session's sound goes through the one service, which also decides which reading is heard:
// a reading claims the voice before it plays, and one claimed by another session takes it over.
// The service also stops the reading heard when a program starts to record from a microphone,
// as for dictation, so the voice does not talk into it; the reading then holds still where it was,
// as a pause does, to go on from there: by itself when the microphone is free within a second.
//
// What readalong can mend alone does not end a reading: a voice that stopped in the middle of it is
// started again, once per sentence, and one sentence that cannot be made is passed over.
//
// `$` is handed to every function rather than kept in the run: the engine reads each call on it
// where it is spelled.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Timer } from 'claude-code'

import type { Phase } from '../types'
import { nameToSay } from './naming'
import type { Spoken } from './language'
import { pick, settingNow, settingsNow } from './picks'
import { noteProblem } from './problems'
import { clearProblem, showProblem } from './report'
import { call, ensureUp, isOwnServer, isStoppedByHand, place, playOut, problemOf } from './service'
import type { Answer, Problem } from './service'
import { speedsWith, voiceFor } from './state'
import type { Chime, Settings } from './state'

type $ = EngineInterface

// The engine reads each file's state values off its source, so each file names its own.
const player = atom({ plugin: 'readalong', key: 'player' } as const, null)
const frame = atom({ plugin: 'readalong', key: 'frame' } as const, 0)

/** Sentences made ahead of the one being read, however long. */
const AHEAD = 2
/** Further ones are made while those ahead hold fewer characters than this at speed 1: about 20 seconds of speech, for a computer that is busy for a while. */
const AHEAD_CHARS = 300
const SPIN_MS = 120
/** How long one wait for a sound to end is held by the service, in seconds. */
const WAIT_S = 15
/** How long after a click on the speed a sentence is asked for at it: each click before the last would cost a sentence made for nothing. */
const CLICKS_MS = 300
/** How long after a microphone stopped a reading it is looked at again, once. */
const MIC_AGAIN_MS = 1000

/** A sentence's audio, kept by the service, with when each of its spoken words starts, in ms: as the server times them, or, from one that does not, `guessed`. */
type Clip = { clip: string; words: number[]; isTimed: boolean } | { problem: Problem } | { isCancelled: true }

/** A sentence to read: what is said, the language it is said in, and which of its words are English all the same; and, of a reply's, how it is shown. */
export type Line = { speech: string; language: Spoken; english: ReadonlyArray<readonly [number, number]>; shown?: string }

type Job = { key: string; index: number; speed: number; voice: string; resolve: (clip: Clip) => void }

/**
 * How a sound ended: played to its end, cut short by this reading, taken by another session's,
 * stopped as a microphone started recording, or why it failed.
 */
type Played = 'done' | 'cancelled' | 'taken' | 'mic' | Problem

/** Why an answer could not be read as it came: another session's reading was heard, or a microphone recorded. */
export type Busy = 'heard' | 'mic'

type Run = {
  s: Settings
  id: string
  mark: string
  speech: readonly Line[]
  index: number
  phase: Phase
  /** The word of the sentence being said, by its index among the spoken words; null while none is. */
  word: number | null
  /** Whether that word is a guess, the server timing none. */
  isGuess: boolean
  /** Whether the server has timed the words of a sentence of this reading. */
  isTimed: boolean
  speed: number
  /** The voice picked, which reads the English sentences. */
  voice: string
  /** Bumped by every step, pause, new speed and stop, so work started before it stands down. */
  token: number
  clips: Map<string, Promise<Clip>>
  made: Set<string>
  jobs: Job[]
  /** Over once no click on the speed has come for a while: nothing is asked for until then. */
  clicked?: Promise<void>
  isWorking: boolean
  isLooping: boolean
  isClosed: boolean
  spinner?: Timer
  /** The service up, or what keeps it down; settled once per reading. */
  server?: Promise<Problem | null>
  /** Whether this reading holds the voice: from its claim until a pause, its end, or another session's taking it. */
  isClaimed: boolean
  /** The chime played once before the first sentence, while that sentence is made; off when there is none, or once it has played. */
  chime: Chime
  /**
   * Whether an answer read automatically is still finding out if it reads: the voice starting,
   * then whether another session's reading is heard. Nothing plays meanwhile.
   */
  isDeciding: boolean
  /** The reading's name for the service, which knows which reading is heard by it. */
  owner: string
  /** Whether this is a message from the middle of Claude's work (updates.ts): it ends in silence where an answer would say why, or wait. */
  isUpdate: boolean
  /** The last sentence to read, by its index: the reply's own, or an earlier one for an update that gives way. */
  last: number
  /** Settled once the reading is over and the voice let go: whether it was read to its end. */
  ended: Promise<boolean>
  end: (isWhole: boolean) => void
  /** The clip of this session's name, said before an answer read automatically when another session was heard last. */
  name?: Promise<string | undefined>
  /** What is to be said before its next sentence, if anything. */
  aside?: Aside
  /** Whether a sentence of it has been heard: what kept the last one silent is over. */
  isHeard: boolean
}

/** Something said between two sentences of a reading, by its clips; settled once it is said, or cannot be. */
type Aside = { clips: readonly string[]; isSounding: boolean; settle: (isSaid: boolean) => void }

let run: Run | null = null

/**
 * Where readings ended before their last sentence, by the mark of their reply: stopped, or by a
 * message sent. Each with how many sentences the reply had, as two replies may open alike.
 */
const places = new Map<string, { index: number; count: number }>()
const PLACES_KEPT = 50

/** The sentence to read a reply on from, by its index: the one its last reading ended in, or 0. */
export function placeOf(mark: string, count: number): number {
  const place = places.get(mark)
  return place?.count === count ? place.index : 0
}
/** Whether following words has been said to fall back to sentences, once per load. */
let isUntimedSaid = false

/** Whether the reply with text `mark`, known by any of `ids`, is the one being read. */
export function isReading(ids: readonly string[], mark: string): boolean {
  return run !== null && ids.includes(run.id) && run.mark === mark
}

/** The sentence being read, as it is said, and its language; undefined while nothing is read. */
export function sentenceNow(): Line | undefined {
  return run === null || run.id === HELLO ? undefined : run.speech[run.index]
}

/**
 * Starts reading a reply at `speed`, its English sentences in `voice`, stopping whatever was
 * being read: from its first sentence, or from the one at index `from`; with a `chime`, it plays
 * first.
 *
 * With `yields`, as for an answer read automatically, it reads only when nothing else is being
 * heard, in this session or another: otherwise it plays the chime alone, if it has one, so the
 * listener knows another answer is ready without losing the one being read, and reads nothing.
 * The answer itself, played before it was all written, is read on to its end. With `isUpdate`, for
 * a message from the middle of Claude's work, a reading that cannot be had ends in silence. Gives
 * what kept an answer from being read, where something did, for the voice to tell of it later (alert.ts).
 *
 * The reading is this session's from the moment it is asked for, the voice starting included:
 * a stop, a message sent, or a newer reading ends it there, and nothing of it is heard after.
 */
export async function start(
  $: $,
  s: Settings,
  id: string,
  mark: string,
  speech: readonly Line[],
  speed: number,
  voice: string,
  options: { chime?: Chime; yields?: boolean; from?: number; isUpdate?: boolean } = {},
): Promise<Busy | undefined> {
  if (held === mark) held = null
  const early = options.yields === true && run !== null && run.mark === mark && isUnderWay(run) ? run : null
  if (early !== null && early.speech.length === speech.length && early.speech[speech.length - 1]?.speech === speech[speech.length - 1]?.speech) return
  if (options.yields === true && run !== null && isUnderWay(run) && early === null) {
    if (options.chime !== undefined && options.chime !== 'off') void chimeOver($, s, options.chime, crypto.randomUUID()).catch(() => undefined)
    $.ui.toast('Another answer is ready: play it when this one ends')
    return
  }
  if (speech.length === 0) {
    if (run !== null) await close($, run)
    return
  }
  let end = (_: boolean) => {}
  const ended = new Promise<boolean>(resolve => (end = resolve))
  const r: Run = {
    owner: crypto.randomUUID(),
    // One played by hand before it was all written stays the listener's own.
    isUpdate: options.isUpdate === true && early === null,
    last: speech.length - 1,
    ended,
    end,
    isClaimed: false,
    chime: early === null ? (options.chime ?? 'off') : 'off',
    isDeciding: options.yields === true,
    s,
    id,
    mark,
    speech,
    index: Math.min(early?.index ?? options.from ?? 0, speech.length - 1),
    phase: 'loading',
    word: null,
    isTimed: false,
    isGuess: false,
    speed,
    voice,
    token: 0,
    clips: new Map(),
    made: new Set(),
    jobs: [],
    isWorking: false,
    isLooping: false,
    isClosed: false,
    isHeard: false,
  }
  // Taken over at once, before any wait, so two readings asked for together never both go on.
  const previous = run
  run = r
  if (previous !== null) await close($, previous)
  if (r.isClosed) return
  if (r.isDeciding) {
    const decided = await decide($, r)
    if (decided !== true) return decided === false ? undefined : decided
  }
  await publish($, r)
  void loop($, r)
}

/** The answer that could not be read as it came, by its mark, until it is played, a newer one comes, or the person stops or moves on. */
let held: string | null = null
export const isHeld = (mark: string) => held === mark

/** Notes that an answer has come: one that could not be read before it is no longer the last. */
export function noteNewest() {
  held = null
}

/** Whether the reply with text `mark` is being read, or paused. */
export const isOpen = (mark: string) => run?.mark === mark

/** Whether this session is reading something, or about to: not while paused. */
export function isReadingOn(): boolean {
  return run !== null && !run.isClosed && !isPaused(run)
}

/**
 * Has `clips` said before the next sentence of the reading under way, in its turn of the voice, so
 * it is not talked over and goes on where it was. False when the reading ended or paused first.
 */
export function sayBetween(clips: readonly string[]): Promise<boolean> {
  const r = run
  if (r === null || !isReadingOn()) return Promise.resolve(false)
  return new Promise(settle => (r.aside = { clips, isSounding: false, settle }))
}

/** Takes back what `sayBetween` was to say, cutting it off if it is being said; the reading goes on. */
export async function dropBetween($: $) {
  const r = run
  if (r?.aside === undefined) return
  const { isSounding } = r.aside
  dropAside(r)
  if (isSounding) await hush($, r)
}

function dropAside(r: Run, isSaid = false) {
  const aside = r.aside
  r.aside = undefined
  aside?.settle(isSaid)
}

/** Says a reading's aside, unless it is taken back or the reader moves on meanwhile. Gives how its last sound ended. */
async function sayAside($: $, r: Run, aside: Aside): Promise<string> {
  const { token } = r
  let ended = 'done'
  aside.isSounding = true
  for (const clip of aside.clips) {
    if (ended !== 'done' || r.aside !== aside || token !== r.token) break
    ended = (await playOut($, { clip }, r.owner, r.s.player)).ended
  }
  if (r.aside === aside) dropAside(r, !isUnheard(ended))
  return ended
}

/**
 * Whether what ended so is still to be said: stopped for a microphone, or kept from starting by
 * another reading. One that a reading cut off (`taken`) is not: someone here just pressed play.
 */
export function isUnheard(ended: string): boolean {
  return ended === 'mic' || ended === 'not-heard'
}

/** Whether a reading is being listened to: asked for or already heard, and not paused. */
function isUnderWay(r: Run): boolean {
  return r.id !== HELLO && !r.isClosed && !r.isDeciding && !isPaused(r)
}

/**
 * For an answer read automatically: starts the voice if it is not up (the reply shows it
 * loading meanwhile), then claims it unless another session's reading is heard. True when it
 * reads; otherwise it has ended, with what kept it from being read, or was paused meanwhile and holds still.
 */
async function decide($: $, r: Run): Promise<boolean | Busy> {
  try {
    const problem = await ensureUp($, r.s, async () => {
      if (r.isClosed || r.phase === 'paused') return
      r.phase = 'starting'
      await publish($, r)
    })
    r.server = Promise.resolve(problem)
    if (r.isClosed) return false
    if (problem !== null) {
      await fail($, r, problem)
      return false
    }
    if (isPaused(r)) return false
    // Asked with the claim, not after it, so it holds up nothing; an answer is read without it if it fails.
    const name = makeName($, r.s, nameToSay($)).catch(() => undefined)
    const claimed = await call($, '/v1/claim', { owner: r.owner, yields: true, ignores_mic: !(await settingNow($, r.s, 'micPause')) })
    const isGranted = claimed.ok && claimed.data.granted === true
    if (r.isClosed || isPaused(r)) {
      // Ended or paused while it asked: a reading that does not play holds no voice.
      if (isGranted) await call($, '/v1/release', { owner: r.owner })
      return false
    }
    if (!isGranted) {
      // A claim that could not be asked reads nothing: read anyway, it would take the voice from
      // a reading being heard.
      if (!claimed.ok) {
        await fail($, r, problemOf(claimed, 'voice-down'))
        return false
      }
      // Another session's reading is heard: only the chime says now that this answer is ready. A
      // microphone recording hears no chime either.
      const busy = claimed.data.reason === 'mic' ? 'mic' : 'heard'
      if (busy === 'heard' && !r.isUpdate) {
        if (r.chime !== 'off') void chimeOver($, r.s, r.chime, r.owner).catch(() => undefined)
        $.ui.toast('This answer is ready, and not read: another session is being read aloud')
      }
      if (!r.isUpdate) held = r.mark
      await close($, r)
      return busy
    }
    r.isClaimed = true
    r.name = name
    if (r.phase === 'starting') r.phase = 'loading'
    return true
  } finally {
    r.isDeciding = false
  }
}

/**
 * Pauses the reading, or resumes it from the start of the sentence it stopped in. A paused
 * reading is not heard, so another session's answer may be read meanwhile.
 */
export async function toggle($: $) {
  const r = run
  if (r === null) return
  r.token += 1
  r.word = null
  if (r.phase === 'paused') {
    goOn($, r)
  } else {
    r.phase = 'paused'
    // A reading paused is picked up again by the listener: no chime announces it then.
    r.chime = 'off'
    await letGo($, r)
  }
  await publish($, r)
}

/** Takes a paused reading up again. */
function goOn($: $, r: Run) {
  r.phase = r.made.has(keyOf(r.index, r.speed, r.voice)) ? 'playing' : 'loading'
  // The service may have stopped on its idle timer during a long pause: asked again, it starts.
  r.server = undefined
  void loop($, r)
}

/** Moves `delta` sentences; past the last one the reading ends. */
export async function step($: $, delta: number) {
  const r = run
  if (r === null) return
  const index = Math.max(0, r.index + delta)
  r.index = index
  if (index >= r.speech.length) return close($, r)
  r.token += 1
  r.word = null
  await hush($, r)
  if (r.phase !== 'paused') {
    r.phase = r.made.has(keyOf(index, r.speed, r.voice)) ? 'playing' : 'loading'
    void loop($, r)
  }
  await publish($, r)
  void work($, r)
}

/** Changes the speed, keeps it for later sessions, and says the current sentence again at it. */
export async function setSpeed($: $, s: Settings, speed: number) {
  await pick($, s, 'speed', speed)
  const r = run
  if (r === null || r.speed === speed) return
  r.speed = speed
  r.clicked = new Promise(done => $.clock.after(CLICKS_MS, done))
  // The sentence of the click before is waited for no more: this one may be made already.
  dropStale(r)
  await restartSentence($, r)
}

/** The next speed up or down of those the player offers, worked out as the press lands, so two quick presses both count. */
export async function nudgeSpeed($: $, s: Settings, by: number) {
  const { speed } = await settingsNow($, s)
  const speeds = speedsWith(speed)
  const wanted = speeds[speeds.indexOf(speed) + by]
  if (wanted !== undefined) await setSpeed($, s, wanted)
}

/**
 * Reads on in `voice` from the start of the current sentence, as a new speed does; with nothing
 * being read, `voice` says `hello` instead, so it is heard. A paused reading keeps still, and
 * goes on in the voice when it resumes.
 */
export async function setVoice($: $, s: Settings, voice: string, hello: string, speed: number) {
  const r = run
  if (r === null || r.id === HELLO) return start($, s, HELLO, HELLO, [{ speech: hello, language: 'en', english: [] }], speed, voice)
  if (r.voice === voice) return
  r.voice = voice
  await restartSentence($, r)
}

/**
 * Has the reading heard now, if any, pause for the microphone or ignore it, as just picked. Asked
 * on its own rather than by claiming again: another session may have taken the voice meanwhile,
 * and a pick must not take it back, nor end the reading when the service does not answer.
 */
export async function applyMicPause($: $, isPausing: boolean) {
  const r = run
  if (r !== null && r.isClaimed) await call($, '/v1/mic', { owner: r.owner, ignores_mic: !isPausing })
}

async function restartSentence($: $, r: Run) {
  r.token += 1
  r.word = null
  await hush($, r)
  if (r.phase !== 'paused') {
    r.phase = 'loading'
    void loop($, r)
  }
  await publish($, r)
  void work($, r)
}

/** The id a voice saying hello reads under: no reply's, so no reply shows a player for it. What goes wrong shows under the menu open. */
const HELLO = ''

/** How many times stop was pressed, which silences the rest of a turn's updates too (updates.ts). */
let stops = 0
export const stopsSoFar = () => stops

/** Ends the reading because the listener pressed stop. */
export async function stop($: $) {
  stops += 1
  await leave($)
}

/** How many times the listener stopped or moved on, which a chime still waiting for the voice to start gives way to. */
let leaves = 0

/** Ends the reading because the listener moved on: nothing after it is silenced. */
export async function leave($: $) {
  leaves += 1
  held = null
  if (run !== null) await close($, run)
}

/** Settles once the update being read is over, with whether it was read to its end; undefined when none is. */
export async function updateEnd(): Promise<boolean | undefined> {
  return run?.isUpdate === true ? run.ended : undefined
}

/** Whether an update must keep silent: a reading is open, even paused, but for its own, played by hand while it was being written. */
export function isTaken(mark: string): boolean {
  return run !== null && !(run.mark === mark && isUnderWay(run))
}

/** Has the update being read, if any, end after its first `count` sentences, or the one it is in when further on. */
export function shortenUpdate(count: number) {
  if (run?.isUpdate === true) run.last = Math.min(run.last, endOf(run, Math.max(run.index, count - 1)))
}

/** The last piece of the sentence that piece `index` is of: a long one is cut at its pauses (text.ts), and is not left in the middle. */
function endOf(r: Run, index: number): number {
  while (index < r.speech.length - 1 && /[,;—–]$/.test(r.speech[index]?.shown ?? '')) index += 1
  return index
}

/**
 * Has the update being read, if any, make way for the answer: it ends with the sentence being
 * heard, or at once when none is. One paused is left to `start`, and one that is itself the
 * answer, by its `mark`, goes on.
 */
export async function finishUpdate($: $, mark: string) {
  const r = run
  if (r === null || !r.isUpdate || r.mark === mark || isPaused(r)) return
  if (r.phase !== 'playing') return close($, r)
  r.last = endOf(r, r.index)
  await r.ended
}

/** Clears what an earlier load of the module left: its player state. */
export async function reset($: $) {
  held = null
  if (run !== null) await close($, run)
  await update($, player, () => null)
}

async function loop($: $, r: Run) {
  // While an answer read automatically is deciding, start() runs the loop once it reads.
  if (r.isLooping || r.isDeciding || r.isClosed) return
  r.isLooping = true
  try {
    if (!(await ready($, r))) return
    if (r.isClosed || isPaused(r)) return
    if (r.chime !== 'off') {
      // The chime sounds while the first sentence is made, so it costs no time; one that cannot
      // play is skipped, and a pause, step or stop during it ends it as it ends a sentence.
      const sound = r.chime
      r.chime = 'off'
      if (!r.isClaimed && !(await claim($, r))) return
      const token = r.token
      void clip($, r, r.index, r.speed, r.voice)
      const chimed = await playing($, r, token, await call($, '/v1/play', { sound, owner: r.owner, player: r.s.player }))
      if (chimed === 'taken') return void (await yieldTo($, r))
      if (chimed === 'mic') return void (await giveWay($, r))
    }
    const name = await r.name
    r.name = undefined
    if (name !== undefined) {
      void clip($, r, r.index, r.speed, r.voice)
      // An alert that came meanwhile says the name itself.
      r.aside ??= { clips: [name], isSounding: false, settle: () => {} }
    }
    /** The sentence last made again, as the voice had lost it or had stopped; and the one last passed over. */
    let lost = -1
    let passed = -2
    while (!r.isClosed && !isPaused(r)) {
      if (r.aside !== undefined && r.isClaimed) {
        const ended = await sayAside($, r, r.aside)
        if (ended === 'mic') return void (await giveWay($, r))
        if (ended === 'taken' || ended === 'not-heard') return void (await yieldTo($, r))
        continue
      }
      if (r.index > r.last) return void (await close($, r))
      const { token, index, speed, voice } = r
      const pending = clip($, r, index, speed, voice)
      if (!r.made.has(keyOf(index, speed, voice)) && r.phase !== 'starting' && r.phase !== 'loading') {
        r.phase = 'loading'
        await publish($, r)
      }
      const got = await pending
      if (token !== r.token || r.isClosed || 'isCancelled' in got) continue
      if ('problem' in got) {
        const { code, error } = got.problem
        if (code === 'voice-down' && lost !== index) {
          lost = index
          if (!(await restart($, r))) return
          continue
        }
        // One that cannot be made is passed over, and counted for a report; two in a row end the reading.
        if ((code === 'sentence-failed' || code === 'server-refused') && passed !== index - 1 && index < r.last) {
          noteProblem($, code, error)
          passed = index
          r.clips.delete(keyOf(index, speed, voice))
          r.index += 1
          continue
        }
        return void (await fail($, r, got.problem))
      }
      for (let next = index + 1; isNear(r, next); next += 1) void clip($, r, next, speed, voice)
      // Going on by itself after the voice was started again, it takes the voice from no one.
      if (!r.isClaimed && !(await claim($, r, lost === index))) return
      if (token !== r.token || r.isClosed) continue
      r.phase = 'playing'
      r.word = 0
      r.isGuess = !got.isTimed
      if (got.isTimed) r.isTimed = true
      else await sayUntimed($, r)
      await publish($, r)
      const started = await call($, '/v1/play', { clip: got.clip, owner: r.owner, player: r.s.player })
      if (!started.ok && started.code === 'unknown-clip' && lost !== index && token === r.token) {
        // The service no longer holds the clip (it started again, or other sessions' clips pushed it out): made again, once.
        lost = index
        r.clips.delete(keyOf(index, speed, voice))
        r.made.delete(keyOf(index, speed, voice))
        continue
      }
      const played = await playing($, r, token, started, got.words)
      r.word = null
      if (token !== r.token || r.isClosed || played === 'cancelled') continue
      if (played === 'taken') return void (await yieldTo($, r))
      if (played === 'mic') return void (await giveWay($, r))
      if (played !== 'done' && played.code === 'voice-down' && lost !== index) {
        lost = index
        if (!(await restart($, r))) return
        continue
      }
      if (played !== 'done') return void (await fail($, r, played))
      if (!r.isHeard) await clearProblem($)
      r.isHeard = true
      r.index += 1
    }
  } catch (err) {
    // Whatever went wrong, the reading stops and says so, rather than hanging on ⏸.
    if (!r.isClosed) await fail($, r, { code: 'unexpected', error: String(err) }).catch(() => undefined)
  } finally {
    r.isLooping = false
    dropAside(r)
  }
}

/** Starts the service when it does not answer, if it can, once per reading; false when it cannot, and the reading has ended. */
async function ready($: $, r: Run): Promise<boolean> {
  r.server ??= (async () => {
    const problem = await ensureUp($, r.s, async () => {
      if (r.isClosed) return
      r.phase = 'starting'
      await publish($, r)
    })
    if (r.phase === 'starting') {
      r.phase = 'loading'
      await publish($, r)
    }
    return problem
  })()
  const problem = await r.server
  if (problem === null) return true
  // A reading stopped while the service started has nothing to say.
  if (!r.isClosed) await fail($, r, problem)
  return false
}

/**
 * Starts a voice that stopped in the middle of a reading, which holds none of its sentences any more.
 * One the person stopped stays so: the reading holds still, for play to start it again. False when
 * the reading does not go on.
 */
async function restart($: $, r: Run): Promise<boolean> {
  r.isClaimed = false
  r.clips.clear()
  r.made.clear()
  if (await isStoppedByHand($)) {
    await yieldTo($, r)
    return false
  }
  r.server = undefined
  return ready($, r)
}

/**
 * Takes the voice for this reading, over any other session's. False when it does not play: the
 * service could not be asked, and the reading has ended; or, with `yields`, another session is heard
 * or a microphone records, and it holds still.
 */
async function claim($: $, r: Run, yields = false): Promise<boolean> {
  const claimed = await call($, '/v1/claim', { owner: r.owner, yields, ignores_mic: !(await settingNow($, r.s, 'micPause')) })
  if (!claimed.ok) {
    if (r.isClosed) return false
    if (claimed.code === 'mic') await giveWay($, r)
    else await fail($, r, problemOf(claimed, 'voice-down'))
    return false
  }
  // Stopped or paused while it asked: the voice it was given goes back at once, so it holds no
  // one else's turn. Resuming asks again.
  if (r.isClosed || isPaused(r)) {
    await call($, '/v1/release', { owner: r.owner })
    return false
  }
  if (claimed.data.granted === false) {
    await (claimed.data.reason === 'mic' ? giveWay($, r) : yieldTo($, r))
    return false
  }
  r.isClaimed = true
  return true
}

/**
 * Follows a sound the service started (`started`, its answer to /v1/play) to its end, the
 * reader's place moving to each of its `words` as it starts.
 */
async function playing($: $, r: Run, token: number, started: Answer, words: readonly number[] = []): Promise<Played> {
  if (!started.ok) {
    if (started.code === 'not-heard') return 'taken'
    return started.code === 'mic' ? 'mic' : problemOf(started, 'sound-failed')
  }
  const id = String(started.data.play ?? '')
  let state = String(started.data.state ?? '')
  let last: Answer = started
  // Timed from when the service says the sound has started; the first word is lit already.
  const timers = state === 'playing' ? words.slice(1).map((ms, i) => $.clock.after(ms, () => void reach($, r, token, i + 1))) : []
  try {
    while (state === 'playing') {
      if (token !== r.token || r.isClosed) return 'cancelled'
      const waited = await call($, '/v1/wait', { play: id, owner: r.owner, seconds: WAIT_S })
      if (!waited.ok) return token !== r.token || r.isClosed ? 'cancelled' : problemOf(waited, 'sound-failed')
      state = String(waited.data.state ?? '')
      last = waited
    }
  } finally {
    for (const timer of timers) timer.cancel()
  }
  if (token !== r.token || r.isClosed) return 'cancelled'
  if (state === 'done') return 'done'
  if (state === 'mic') return 'mic'
  // Stopped from outside this reading: another session's, or the service stopping for an update.
  if (state === 'taken' || state === 'stopped') return 'taken'
  return problemOf(last, 'sound-failed')
}

/**
 * Another session's reading took the voice: this one holds still where it was, to resume from
 * there. An update ends instead, so the next one is read: its button reads on from its place.
 */
async function yieldTo($: $, r: Run) {
  if (r.isClosed) return
  if (r.isUpdate) return close($, r)
  r.token += 1
  r.word = null
  r.isClaimed = false
  r.phase = 'paused'
  await publish($, r)
}

/**
 * A microphone started recording: the reading holds still where it was, to resume from there. The
 * service refuses its name from then on, so it goes on under a new one. A voice saying hello,
 * which no reply shows a player for, ends instead.
 *
 * An app that starts, or a browser's tab, may open a microphone for a moment: where it is free again
 * a second later, the reading goes on by itself. It asks once, and not if anything was pressed since.
 */
async function giveWay($: $, r: Run) {
  if (r.id === HELLO) return close($, r)
  r.owner = crypto.randomUUID()
  await yieldTo($, r)
  const { token } = r
  if (!r.isClosed) $.clock.after(MIC_AGAIN_MS, () => void tryAgain($, r, token).catch((err: unknown) => $.ui.log(`the reading stays paused after the microphone: ${String(err)}`, { to: 'debug' })))
}

async function tryAgain($: $, r: Run, token: number) {
  if (token !== r.token) return
  const claimed = await call($, '/v1/claim', { owner: r.owner, yields: true, ignores_mic: !(await settingNow($, r.s, 'micPause')) })
  if (!claimed.ok || claimed.data.granted !== true) return
  if (token !== r.token) {
    // Stopped or paused meanwhile, it holds no voice; taken up by a press, it goes on under the same claim.
    if (r.isClosed || isPaused(r)) await call($, '/v1/release', { owner: r.owner })
    return
  }
  r.isClaimed = true
  goOn($, r)
  await publish($, r)
}

/**
 * Whether the reading is paused now. Asked through a function: a pause comes in while the reader
 * waits, which a check of `r.phase` made before the wait cannot know.
 */
function isPaused(r: Run): boolean {
  return r.phase === 'paused'
}

function keyOf(index: number, speed: number, voice: string) {
  return `${index}@${speed}@${voice}`
}

/** The audio of one sentence at one speed in one voice: made once, then kept for the rest of the run. */
function clip($: $, r: Run, index: number, speed: number, voice: string): Promise<Clip> {
  const key = keyOf(index, speed, voice)
  let pending = r.clips.get(key)
  if (pending === undefined) {
    pending = new Promise<Clip>(resolve => r.jobs.push({ key, index, speed, voice, resolve }))
    r.clips.set(key, pending)
    void work($, r)
  }
  return pending
}

/** Whether sentence `index` is to be made now: the one being read, or one near enough after it. */
function isNear(r: Run, index: number): boolean {
  if (index < r.index || index > r.last) return false
  const between = r.speech.slice(r.index + 1, index).reduce((sum, line) => sum + line.speech.length, 0)
  return index <= r.index + AHEAD || between < AHEAD_CHARS * r.speed
}

/** Takes back what was asked for and is of no use any more. */
function dropStale(r: Run) {
  r.jobs = r.jobs.filter(job => {
    const isStale = r.isClosed || job.speed !== r.speed || job.voice !== r.voice || !isNear(r, job.index)
    if (isStale) {
      r.clips.delete(job.key)
      job.resolve({ isCancelled: true })
    }
    return !isStale
  })
}

/** The one synthesis worker: the sentence being read first, then those after it, nothing stale. */
async function work($: $, r: Run) {
  if (r.isWorking) return
  r.isWorking = true
  try {
    for (;;) {
      // Another click may have come during the wait for the one before.
      for (let click; click !== r.clicked; ) await (click = r.clicked)
      dropStale(r)
      const job = r.jobs.sort((a, b) => a.index - b.index).shift()
      if (job === undefined) break
      const made = await synthesize($, r, job).catch((err: unknown): Clip => ({ problem: { code: 'unexpected', error: String(err) } }))
      if ('clip' in made) r.made.add(job.key)
      // A sentence that failed ahead of time is asked again when it is reached.
      else if (job.index !== r.index) r.clips.delete(job.key)
      job.resolve(made)
    }
  } finally {
    r.isWorking = false
  }
}

/** Asks the service for the audio of a line, in the voice of its language, with `voice` the one picked for English. */
export async function makeClip($: $, s: Settings, line: Line | undefined, speed: number, voice: string, owner: string): Promise<Answer> {
  return call($, '/v1/clips', {
    input: line?.speech,
    speed,
    owner,
    // A speech server of the user's own reads in the voice they named, whatever the language.
    ...(isOwnServer(s, await place($))
      ? { voice, upstream: s.server }
      : { voice: voiceFor(line?.language ?? 'en', voice), lang: line?.language ?? 'en', ...(line?.english.length ? { english: line.english } : {}) }),
  })
}

/** The name being made now: an answer that comes meanwhile waits for it, not for one more behind its first sentence. */
let naming: { key: string; clip: Promise<string | undefined> } | undefined

/** The clip of a session's name, in the voice picked for English; undefined when there is no name to say, or it cannot be made. */
export async function makeName($: $, s: Settings, name: Promise<string | undefined>): Promise<string | undefined> {
  const speech = await name
  if (speech === undefined) return undefined
  const [speed, voice] = [await settingNow($, s, 'speed'), await settingNow($, s, 'voice')]
  const key = `${speech}@${speed}@${voice}`
  if (naming?.key === key) return naming.clip
  const clip = makeClip($, s, { speech: `${speech}.`, language: 'en', english: [] }, speed, voice, '').then(made => (made.ok ? String(made.data.clip) : undefined))
  naming = { key, clip }
  try {
    return await clip
  } finally {
    if (naming?.clip === clip) naming = undefined
  }
}

async function synthesize($: $, r: Run, job: Job): Promise<Clip> {
  const problem = await (r.server ?? Promise.resolve(null))
  if (problem !== null) return { problem }
  if (r.isClosed) return { isCancelled: true }
  const made = await makeClip($, r.s, r.speech[job.index], job.speed, job.voice, r.owner)
  if (made.ok) {
    const words = Array.isArray(made.data.words) ? made.data.words.filter((ms): ms is number => typeof ms === 'number' && ms >= 0) : []
    if (words.length > 0) return { clip: String(made.data.clip ?? ''), words, isTimed: true }
    return { clip: String(made.data.clip ?? ''), words: guessed(r.speech[job.index]?.speech ?? '', Number(made.data.ms)), isTimed: false }
  }
  return { problem: problemOf(made, 'sentence-failed') }
}

/** When each word of `speech` starts, in ms, in a sound of `ms` that no one timed: each as far into it as into the text. */
function guessed(speech: string, ms: number): number[] {
  if (!(ms > 0)) return []
  return [...speech.matchAll(/\S+/g)].map(word => (ms * word.index) / speech.length)
}

/** With the highlight following words and a server that times none, says so once: the sentence is lit instead. */
async function sayUntimed($: $, r: Run) {
  if (isUntimedSaid || (await settingsNow($, r.s)).follow !== 'word') return
  isUntimedSaid = true
  const why = isOwnServer(r.s, await place($))
    ? `the speech server at ${r.s.server} sends no word timings`
    : 'the readalong voice gave no word timings'
  $.ui.toast(`Highlighting by sentence: ${why}`)
}

/**
 * The sentence last drawn that is taller than the window, and its words that move the window when
 * they are said; null while the one read shows whole.
 */
let tall: { id: string; index: number; moves: ReadonlySet<number> } | null = null

/** Notes, as the sentence being read is drawn, the words of it that move the window; none for one that shows whole. */
export function noteMoves(id: string, index: number, moves: readonly number[]) {
  tall = moves.length === 0 ? null : { id, index, moves: new Set(moves) }
}

/**
 * The word being said now of sentence `index` of a reply; null once the reading has left it. The
 * place published may be behind it: only the words that moved the window, at the width it had, are.
 */
export function wordNow(id: string, index: number): number | null {
  return run !== null && run.id === id && run.index === index ? run.word : null
}

/** Moves the reader's place to word `word`, unless it has moved on; redrawn only when following words, or where the window moves with it. */
async function reach($: $, r: Run, token: number, word: number) {
  if (token !== r.token || r.isClosed) return
  r.word = word
  const isMove = tall !== null && tall.id === r.id && tall.index === r.index && tall.moves.has(word)
  if (isMove || (!r.isGuess && (await settingsNow($, r.s)).follow === 'word')) await publish($, r)
}

/** Plays a chime over whatever is heard, as an answer that gave way does; it takes no one's turn. Gives the problem where it could not be heard. */
export async function chimeOver($: $, s: Settings, sound: Chime | 'down', owner: string): Promise<Problem | null> {
  return (await playOut($, { sound, overlay: true }, owner, s.player)).problem ?? null
}

/**
 * Has the chime picked, if any, say alone that this session calls, for someone at work in another:
 * over whatever is read, which goes on; `down` in its place where Claude stopped on an error. `isDue`
 * is asked last, as a voice that had stopped takes seconds to start. Gives 'mic' when a microphone
 * records, which hears no chime, or the problem that kept it from being heard.
 */
export async function chimeAlone($: $, s: Settings, isDue: () => boolean, isStop = false): Promise<Problem | 'mic' | null> {
  const sound = await settingNow($, s, 'chime')
  if (sound === 'off') return null
  const problem = await ensureUp($, s)
  if (problem !== null) return problem
  // Only a claim says whether a microphone records. It is given back at once: a chime is no one's turn.
  const owner = crypto.randomUUID()
  const claimed = await call($, '/v1/claim', { owner, yields: true, ignores_mic: !(await settingNow($, s, 'micPause')) })
  if (claimed.ok && claimed.data.granted === true) await call($, '/v1/release', { owner })
  if (!claimed.ok) return problemOf(claimed, 'voice-down')
  if (claimed.data.reason === 'mic') return 'mic'
  return isDue() ? chimeOver($, s, isStop ? 'down' : sound, owner) : null
}

/**
 * Has the chime alone say that the answer with text `mark` is ready, with auto-read off. Not one
 * being read already, played by hand before it was all written, nor once the person has moved on.
 */
export async function chimeReady($: $, s: Settings, mark: string): Promise<Problem | 'mic' | null> {
  const asOf = leaves
  return isOpen(mark) ? null : chimeAlone($, s, () => asOf === leaves)
}

/** How many chimes have been picked, so one still waiting for the voice to start gives way to a later pick. */
let chimesPicked = 0

/**
 * Has a chime just picked heard, starting the voice if it is not up, over a reading that goes on.
 * All picks are one owner's, whose last chime the service ends as the next begins. Where it cannot be
 * heard, the pick is kept all the same, and a box says why, under the menu it was picked in.
 */
export async function hearChime($: $, s: Settings, sound: Chime) {
  const pick = (chimesPicked += 1)
  if (sound === 'off') return
  const problem = (await ensureUp($, s)) ?? (pick === chimesPicked ? await chimeOver($, s, sound, 'chime-pick') : null)
  if (problem !== null && pick === chimesPicked) await showProblem($, s, HELLO, problem)
}

/** Stops what this reading is playing; it keeps the voice. */
async function hush($: $, r: Run) {
  if (r.isClaimed) await call($, '/v1/stop', { owner: r.owner })
}

/**
 * Stops what this reading is playing and lets the voice go, for another session's reading. A
 * claim still on its way when this runs gives the voice back itself (claim, decide).
 */
async function letGo($: $, r: Run) {
  // Paused or stopped while an aside was being said: the person is there, and has heard it.
  dropAside(r, r.aside?.isSounding)
  const wasClaimed = r.isClaimed
  r.isClaimed = false
  if (wasClaimed) await call($, '/v1/release', { owner: r.owner })
}

/**
 * Says in a box why the reading cannot go on, and ends it. An update says nothing: the turn's
 * answer will, once, rather than each of them.
 */
async function fail($: $, r: Run, problem: Problem) {
  if (!r.isUpdate) await showProblem($, r.s, r.id, problem)
  await close($, r)
}

async function close($: $, r: Run) {
  if (r.isClosed) return
  r.isClosed = true
  r.token += 1
  r.word = null
  spin($, r)
  if (run === r) run = null
  if (r.id !== HELLO) {
    places.delete(r.mark)
    if (r.index > 0 && r.index < r.speech.length) places.set(r.mark, { index: r.index, count: r.speech.length })
    if (places.size > PLACES_KEPT) places.delete(places.keys().next().value ?? '')
  }
  try {
    // Its player goes, unless another reading shows its own there already.
    await update($, player, p => (p?.id === r.id && p.mark === r.mark ? null : p))
    await letGo($, r)
  } finally {
    r.end(r.index >= r.speech.length)
  }
  void work($, r)
}

/** Writes the run's place to session state, which redraws the reply it belongs to. */
async function publish($: $, r: Run) {
  spin($, r)
  if (run !== r || r.isClosed) return
  const now = { id: r.id, mark: r.mark, index: r.index, count: r.speech.length, phase: r.phase, word: r.isGuess ? null : r.word, guess: r.isGuess ? r.word : null, isTimed: r.isTimed }
  await update($, player, () => now)
}

/** Turns the loading spinner on while the reader waits for audio, and off otherwise. */
function spin($: $, r: Run) {
  const isBusy = !r.isClosed && (r.phase === 'loading' || r.phase === 'starting')
  if (isBusy && r.spinner === undefined) {
    r.spinner = $.clock.every(SPIN_MS, () => void update($, frame, f => (f + 1) % 600))
  } else if (!isBusy && r.spinner !== undefined) {
    r.spinner.cancel()
    r.spinner = undefined
  }
}
