// The settings a person picks in the gear menu, the /readalong panel or the player: what is in
// force now, and how a pick is kept for later sessions.
//
// A setting is a line of `Now` in types/index.d.ts, one of `TAKES` here, its `/config` entry in
// plugin.json with its default in state.ts, and the row that draws it in settings.tsx.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { colorSetting, isChime, isFollow, isHighlight, isUnread, isView } from './state'
import type { Chime, Settings } from './state'
import type { Now } from '../types'

export type { Now }

type $ = EngineInterface

// The engine reads each file's state values off its source, so each file names its own.
const pickedState = atom({ plugin: 'readalong', key: 'picked' } as const, {})

export type PickName = keyof Now

const bool = (value: unknown) => (typeof value === 'boolean' ? value : undefined)
const oneOf =
  <T>(is: (value: unknown) => value is T) =>
  (value: unknown) =>
    is(value) ? value : undefined

/** Each setting that can be picked, with what a kept pick may be: anything else is as if none was picked. */
const TAKES: { [K in PickName]: (value: unknown) => Now[K] | undefined } = {
  speed: value => (typeof value === 'number' ? value : undefined),
  voice: value => (typeof value === 'string' ? value : undefined),
  highlight: oneOf(isHighlight),
  highlightColor: colorSetting,
  follow: oneOf(isFollow),
  unread: oneOf(isUnread),
  autoRead: bool,
  readUpdates: bool,
  alert: bool,
  chime: oneOf(isChime),
  micPause: bool,
  cues: bool,
  view: oneOf(isView),
}
const NAMES = Object.keys(TAKES) as PickName[]

/** The name a pick is kept under in `$.store`: its own, but for the chime, whose `chime` was on or off up to 0.2.3. */
const keyOf = (name: PickName) => (name === 'chime' ? 'chimeSound' : name)

/** The `/config` value a pick stands in for. */
const configuredOf = <K extends PickName>(s: Settings, name: K) => (name === 'view' ? undefined : s[name as keyof Settings]) as Now[K] | undefined

/** How a pick is kept in `$.store`: with the `/config` value it was made under, so a later change there wins. */
type Kept = { value?: unknown; configured?: unknown } | undefined

/** A setting as last picked, from `$.store`; undefined where the configured value applies. */
async function keptPick<K extends PickName>($: $, s: Settings, name: K): Promise<Now[K] | undefined> {
  const kept = (await $.store.get(keyOf(name))) as Kept
  const value = TAKES[name](kept?.value)
  if (value !== undefined) return kept?.configured === configuredOf(s, name) ? value : undefined
  return name === 'chime' ? ((await formerChime($, s)) as Now[K] | undefined) : undefined
}

/**
 * Up to 0.2.3 there was one chime, on or off, kept and configured as `chime`. One turned off there
 * stays off until a chime is picked, so an update never brings the sound back on someone who had
 * silenced it. Picked in the menu, that is any of them; in `/config`, any but rise, which is the
 * default there and cannot be told from nothing picked.
 */
async function formerChime($: $, s: Settings): Promise<Chime | undefined> {
  if (s.chime !== 'rise') return undefined
  const former = (await $.store.get('chime')) as Kept
  const wasOn = typeof former?.value === 'boolean' && former.configured === s.wasChimeOn ? former.value : s.wasChimeOn
  return wasOn ? undefined : 'off'
}

function inForce(s: Settings, picked: Partial<Now>): Now {
  const now: Record<string, unknown> = { view: 'window' }
  for (const name of NAMES) {
    const value = picked[name] ?? configuredOf(s, name)
    if (value !== undefined) now[name] = value
  }
  return now as Now
}

/** What is in force, from session state: for a drawing, which a pick then redraws. */
export async function settingsNow($: $, s: Settings): Promise<Now> {
  return inForce(s, await read($, pickedState))
}

/**
 * One setting as it is in force, from `$.store`, where a pick is kept the moment it is made: for
 * what acts on an event. In a live session a `turn.complete` hook kept reading session state as
 * it stood when the session started, so a pick applied only once the session was reopened.
 */
export async function settingNow<K extends PickName>($: $, s: Settings, name: K): Promise<Now[K]> {
  return (await keptPick($, s, name)) ?? inForce(s, {})[name]
}

/**
 * Brings session state up to date with the picks kept, and gives what is in force: as a session
 * starts, after /clear, /resume and /branch, which empty its state, and as a turn ends.
 */
export async function restorePicks($: $, s: Settings): Promise<Now> {
  const before = await read($, pickedState)
  const picked: Partial<Now> = {}
  for (const name of NAMES) Object.assign(picked, { [name]: await keptPick($, s, name) })
  // One picked while these were read is newer than what was read of it, and stays.
  if (!isSame(before, picked)) await update($, pickedState, now => (isSame(now, before) ? picked : now))
  return inForce(s, picked)
}

const isSame = (a: Partial<Now>, b: Partial<Now>) => NAMES.every(name => a[name] === b[name])

/** Keeps a pick with the configured value it was made under, and uses it, whether or not it could be kept. */
export async function pick<K extends PickName>($: $, s: Settings, name: K, value: Now[K]) {
  try {
    await $.store.set(keyOf(name), { value, configured: configuredOf(s, name) })
  } finally {
    await update($, pickedState, picked => ({ ...picked, [name]: value }))
  }
}
