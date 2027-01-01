// What went wrong, as the person meets it: which box shows it, and the text they can paste into a public
// issue, asked for with the box's Report button. trouble.tsx draws both.
//
// Every word of that text comes from a closed list, or is a number. What a file, a setting or another
// program says goes in only where it is one of the values expected of it. Nothing is ever sent from here.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderSurface } from 'claude-code'

import { offerInstall } from './install'
import { settingsNow } from './picks'
import { entryOf, met, noteProblem } from './problems'
import type { ProblemName } from './problems'
import { hasOwnServer, isOwnServer, join, place, voiceStatus } from './service'
import type { Place, Problem } from './service'
import { VOICES } from './state'
import type { Settings } from './state'

type $ = EngineInterface

// The engine reads each file's state values off its source, so each file names its own.
const troubleState = atom({ plugin: 'readalong', key: 'trouble' } as const, null)
const setupState = atom({ plugin: 'readalong', key: 'setup' } as const, null)

/** Shows what went wrong in a box under reply `id`: the install is offered where that mends it. */
export async function showProblem($: $, s: Settings, id: string, { code, error }: Problem) {
  if (code === 'not-installed' || code === 'no-model') return offerInstall($, id, !isOwnServer(s, await place($)))
  noteProblem($, code, error)
  await update($, troubleState, () => ({ id, name: code, report: null }))
}

/** Takes the box away: closed, or something was heard since. */
export async function clearProblem($: $) {
  await update($, troubleState, () => null)
}

/** Shows the report of a problem, or of none in particular, under reply `id`. */
export async function openReport($: $, s: Settings, id: string, name: ProblemName | null, surface: RenderSurface) {
  const report = await makeReport($, s, name, surface)
  await update($, troubleState, () => ({ id, name, report }))
}

/**
 * The page where a report becomes an issue, its form filled in: the person reads it there, and posts it or not.
 * A terminal may write the whole address out, so there it is the form alone, for the copied report.
 */
export function issueLink(name: ProblemName | null, report: string, surface: RenderSurface): string {
  const form = 'https://github.com/ibouftini/readalong/issues/new?template=problem.yml'
  if (surface === 'terminal') return form
  const title = name === null ? '' : `&title=${encodeURIComponent(`${entryOf(name).code}: ${entryOf(name).what}`)}`
  return `${form}${title}&report=${encodeURIComponent(report)}`
}

async function makeReport($: $, s: Settings, name: ProblemName | null, surface: RenderSurface): Promise<string> {
  const p = await place($)
  const [now, own, wanted, claude] = [await settingsNow($, s), await hasOwnServer($, s), await versionIn($, p, $.plugin.root, '.claude-plugin', 'plugin.json'), (await $.session.version()).version]
  const setup = await read($, setupState)
  const isOn = (is: boolean) => (is ? 'on' : 'off')
  const again = [...met].filter(([other, times]) => other !== name || times > 1)
  return [
    `readalong ${wanted}, ${name === null ? 'no problem code' : `problem ${entryOf(name).code} (${name})`}`,
    `Claude Code ${versionOf(claude)}, ${SURFACES[surface] ?? 'another surface'}, ${await systemOf($, p)}`,
    `Voice: ${await voiceOf($, p, wanted)}`,
    ...(setup?.phase === 'failed' ? [`Install: stopped at step ${setup.step} of ${setup.steps}`] : []),
    `Settings: ${[
      `auto-read ${now.autoRead ? (now.readUpdates ? 'all' : 'answers') : 'off'}`,
      `chime ${now.chime}`,
      `alert ${isOn(now.alert)}`,
      `microphone pause ${isOn(now.micPause)}`,
      `voice ${VOICES.find(voice => voice.id === now.voice)?.option ?? 'other'}`,
      `speed ${now.speed}`,
      `player ${s.player}`,
      `own server ${own ? 'yes' : 'no'}`,
    ].join(', ')}`,
    ...(again.length > 0 ? [`Earlier in this session: ${again.map(([other, times]) => `${entryOf(other).code}, ${times === 1 ? 'once' : `${times} times`}`).join('; ')}`] : []),
  ].join('\n')
}

const SURFACES: Partial<Record<RenderSurface, string>> = { vscode: 'VS Code', terminal: 'terminal', desktop: 'desktop app' }

const versionOf = (said: unknown) => /^\d+\.\d+\.\d+$/.exec(String(said))?.[0] ?? 'unknown'

/** The version a JSON file names, which is a plugin's or the voice's own. */
async function versionIn($: $, p: Place, ...path: string[]): Promise<string> {
  const text = await $.fs.read(join(p.sep, ...path)).catch(() => '')
  return versionOf(/"version": *"([^"]*)"/.exec(String(text))?.[1])
}

/** The system and its processor: only those known by name. */
async function systemOf($: $, p: Place): Promise<string> {
  if (p.isWindows) return `Windows ${/^(?:AMD64|ARM64|x86)$/.exec((await $.env.get('PROCESSOR_ARCHITECTURE')) ?? '')?.[0] ?? ''}`.trim()
  const { stdout } = await $.process.run(['uname', '-sm'], { timeoutMs: 5_000 }).catch(() => ({ stdout: '' }))
  const known = /^(?:Linux|Darwin) (?:x86_64|aarch64|arm64|armv7l|i686|riscv64)$/.exec(stdout.trim())?.[0] ?? 'another system'
  return `${known}${(await $.env.get('WSL_DISTRO_NAME')) === undefined ? '' : ', WSL'}`
}

/** A look at the voice, as asked for: is it here, of this version, answering, can it be heard, and does this computer make speech as fast as it is said. */
async function voiceOf($: $, p: Place, wanted: string): Promise<string> {
  const status = await voiceStatus($)
  const { state } = status
  const pace = status.state === 'running' ? status.pace : undefined
  const isHere = await $.fs.exists(p.python)
  if (!isHere) return `not installed${state === 'other' ? ', another program has its port' : ''}`
  const installed = await versionIn($, p, p.home, 'ready.json')
  // The one that times words alone stays once it works, the other where it cannot be used.
  const hasModel = (await $.fs.exists(join(p.sep, p.home, 'kokoro-v1.0.timed.onnx'))) || (await $.fs.exists(join(p.sep, p.home, 'kokoro-v1.0.onnx')))
  const { exitCode: heard } = await $.process.run([p.python, '-I', join(p.sep, p.home, 'server', 'serve.py'), 'sound'], { timeoutMs: 20_000 }).catch(() => ({ exitCode: -1 }))
  return [
    `installed ${installed}`,
    installed === wanted ? 'up to date' : `needs ${wanted}`,
    state === 'running' ? 'answers' : state === 'other' ? 'another program has its port' : 'does not answer',
    `model ${hasModel ? 'yes' : 'no'}`,
    `sound ${heard === 0 ? 'yes' : heard === 1 ? 'no' : 'unknown'}`,
    ...(pace === undefined ? [] : [pace === null ? 'speed not measured yet' : `makes speech ${Number(pace.toFixed(1))} times as fast as it is said`]),
  ].join(', ')
}
