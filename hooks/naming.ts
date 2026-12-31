// Which session is speaking: the name said before what this one says aloud, when several are open.
//
// The name the person gave the session, else its project's folder; when another open session goes
// by the same name, the title on its tab. The voice (server/serve.py) alone knows of the others: it
// is told this one's name, and says whether it is shared, and whose words were heard last.

import type { EngineInterface } from 'claude-code'

import { call } from './service'

type $ = EngineInterface

/** The name the person gave this session, by /rename, --name or the editor's own Rename. */
let given: string | undefined

/** Notes the name the person gave, which Claude Code tells with each prompt and as a session begins. */
export function noteTitle(title: string | undefined) {
  given = title
}

/** Tells the voice this session is open and by what name, and gives what it knows of the others. Never starts it, and never rejects. */
export async function sayWho($: $) {
  // A session whose name cannot be told is open all the same.
  const name = await nameOf($).catch(() => undefined)
  const said = await call($, '/v1/session', { open: true, name: name ?? '' })
  const { sessions, shared, last } = said.ok ? said.data : {}
  return { name, isAlone: !(Number(sessions) > 1), isShared: shared === true, isLast: last === true }
}

/**
 * The name to say before something said aloud, as plain words with no mark; undefined when none is
 * due: no other session is open, or this one's words were the last heard. With `always`, for what
 * calls the person to a session, only the first of these counts. Never rejects; starts nothing.
 */
export async function nameToSay($: $, { always = false } = {}): Promise<string | undefined> {
  const who = await sayWho($)
  if (who.isAlone || (who.isLast && !always)) return undefined
  const title = who.isShared || who.name === undefined ? sayable(await titleOf($).catch(() => undefined)) : undefined
  // Silence would say that the last session goes on.
  return title ?? who.name ?? (always ? undefined : 'another session')
}

/** The name given, else the project's folder; a worktree Claude Code made is called by its project, as its own name is made up. */
async function nameOf($: $): Promise<string | undefined> {
  const own = sayable(given)
  if (own !== undefined) return own
  const root = (await $.session.root()).replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '')
  const isHome = root === ((await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')))
  return isHome ? undefined : sayable(root.split(/[\\/]/).at(-1))
}

/** The title on the session's tab, which Claude Code writes in its transcript again at each turn; undefined where there is none yet. */
async function titleOf($: $): Promise<string | undefined> {
  const { transcriptPath } = await $.session.info()
  const { size } = await $.fs.stat(transcriptPath)
  const end = String(await $.fs.read(transcriptPath, { offset: Math.max(0, size - 256 * 1024) }))
  const last = end.split('\n').findLast(line => /^\{"type":"(?:ai|custom)-title"/.test(line))
  const row = last === undefined ? {} : (JSON.parse(last) as { aiTitle?: string; customTitle?: string })
  return row.customTitle ?? row.aiTitle
}

/** A run of letters and digits too long to be words: a key, a token, an address. */
export const UNSAYABLE = /\S{25}|(?=\S*\d)\S{20}/

/** A name as it is said: its words apart, with no date, five at most; undefined for a key, an id, or letters the voice cannot say. */
export function sayable(name = ''): string | undefined {
  const words = name.replace(/\d{4}[-_.]?\d{2}[-_.]?\d{2}/g, ' ').match(/[\p{L}\p{M}\p{N}']+/gu) ?? []
  const said = words.slice(0, 5).join(' ')
  // Letters between digits, in a long word, are an id's: 550e8400.
  const isId = UNSAYABLE.test(said) || words.some(word => word.length >= 8 && /\d\p{L}+\d/u.test(word))
  return /[\p{Script=Latin}\p{N}]/u.test(said) && !isId ? said : undefined
}
