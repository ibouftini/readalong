// Which session is speaking: the name said before what this one says aloud, when several are open.
//
// The name on its tab: the one the person sees, and can change with /rename. Before there is one, the
// project's folder. Two tabs of one name are not told apart. The voice (server/serve.py) alone knows of
// the others: it says how many are open, and whose words were heard last. It is told no name.

import type { EngineInterface } from 'claude-code'

import { call } from './service'

type $ = EngineInterface

/** Tells the voice this session is open, and gives what it knows of the others. Never starts it, and never rejects. */
export async function sayOpen($: $) {
  const said = await call($, '/v1/session', { open: true })
  const { sessions, last } = said.ok ? said.data : {}
  return { isAlone: !(Number(sessions) > 1), isLast: last === true }
}

/**
 * The name to say before something said aloud, as plain words with no mark; undefined when none is
 * due: no other session is open, or this one's words were the last heard. With `always`, for what
 * calls the person to a session, only the first of these counts. Never rejects; starts nothing.
 */
export async function nameToSay($: $, { always = false } = {}): Promise<string | undefined> {
  const { isAlone, isLast } = await sayOpen($)
  if (isAlone || (isLast && !always)) return undefined
  const name = sayable(await titleOf($).catch(() => undefined)) ?? sayable(await folderOf($).catch(() => undefined))
  // Silence would say that the last session goes on.
  return name ?? (always ? undefined : 'another session')
}

/**
 * The name on the session's tab: the one the person gave it, else the title Claude Code made. It writes both in
 * the transcript again at each turn, in either order; undefined where there is none yet.
 */
async function titleOf($: $): Promise<string | undefined> {
  const { transcriptPath } = await $.session.info()
  const { size } = await $.fs.stat(transcriptPath)
  const lines = String(await $.fs.read(transcriptPath, { offset: Math.max(0, size - 256 * 1024) })).split('\n')
  const last = lines.findLast(line => line.startsWith('{"type":"custom-title"')) ?? lines.findLast(line => line.startsWith('{"type":"ai-title"'))
  const row = last === undefined ? {} : (JSON.parse(last) as { aiTitle?: string; customTitle?: string })
  return row.customTitle ?? row.aiTitle
}

/** The project's folder; a worktree Claude Code made is called by its project, as its own name is made up. */
async function folderOf($: $): Promise<string | undefined> {
  const root = (await $.session.root()).replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '')
  const isHome = root === ((await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')))
  return isHome ? undefined : root.split(/[\\/]/).at(-1)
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
