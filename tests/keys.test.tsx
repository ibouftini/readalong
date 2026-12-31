// The shortcut of a terminal session (hooks/keys.ts).
//
// The test kit has no way to press a key, and lets no test touch the plugin's state. So the plugin
// is registered here once more, by these tests, and its own `ui.key` hooks are called as Claude Code
// calls them, with a stand-in for the engine and the voice. The keys are spelled as Claude Code
// 2.1.337 and 2.1.357 were seen to spell them.

import { expect, test } from 'claude-code/testing'
import type { EngineInterface, On, UiKeyInput } from 'claude-code'

import { shortcut } from '../hooks/keys'
import { step } from '../hooks/reader'
import { register } from '../hooks/register'

type Hook = ($: EngineInterface, e: unknown, next: (e: unknown) => Promise<unknown>) => Promise<unknown>
type Key = Pick<UiKeyInput, 'key' | 'ctrl' | 'action' | 'plugin'>

const hooks: Array<{ event: string; matcher: Record<string, unknown>; hook: Hook }> = []
const collect = (event: string, ...rest: [Hook] | [Record<string, unknown>, Hook]) => {
  hooks.push(rest.length === 1 ? { event, matcher: {}, hook: rest[0] } : { event, matcher: rest[0], hook: rest[1] })
}
register(collect as unknown as On, { chimeSound: 'off' })

const hookOn = (event: string) => hooks.find(h => h.event === event)!.hook

/** ctrl+space, as most terminals send it (the byte ctrl+` sends too), and as those that spell keys out do. */
const CTRL_SPACE: Key[] = [
  { key: '`', ctrl: true },
  { key: 'space', ctrl: true },
]
const CHORD: Key = { key: 'ctrl+x l' }

/** Lets the work a press began go as far as it can. */
async function settle() {
  for (let i = 0; i < 300; i += 1) await Promise.resolve()
}

/**
 * A terminal session, its voice up unless `isDown`, when it is up once `voiceStarts` is called. The
 * voice says a sentence until it is stopped; one that `isStuck` never answers when told to stop.
 */
function session(options: { isDown?: boolean; isStuck?: boolean; env?: Record<string, string> } = {}) {
  const state = new Map<string, { value: unknown; version: number }>()
  const store = new Map<string, unknown>()
  /** What is heard: each sentence played, and `(quiet)` as it is let go of. */
  const heard: string[] = []
  /** What the plugin wrote in the prompt box. */
  const typed: string[] = []
  let isUp = options.isDown !== true
  let voiceStarts = () => {}
  const started = new Promise<void>(resolve => (voiceStarts = resolve))
  let hush = () => {}
  const answers: Record<string, (body: Record<string, unknown>) => unknown> = {
    '/v1/clips': body => ({ clip: body.input, words: [] }),
    '/v1/claim': () => ({ granted: true }),
    '/v1/play': body => {
      heard.push(String(body.clip))
      return { play: 'play', state: 'playing' }
    },
    '/v1/wait': () => new Promise(resolve => (hush = () => resolve({ state: 'stopped' }))),
    '/v1/stop': () => hush(),
    '/v1/release': () => {
      heard.push('(quiet)')
      hush()
      return options.isStuck === true ? new Promise(() => {}) : undefined
    },
  }
  const $ = {
    state: {
      get: async ({ key }: { key: string }) => state.get(key) ?? { value: undefined, version: 0 },
      set: async ({ key }: { key: string }, value: unknown) => {
        state.set(key, { value, version: (state.get(key)?.version ?? 0) + 1 })
        return { isSet: true }
      },
    },
    store: { get: async (key: string) => store.get(key), set: async (key: string, value: unknown) => void store.set(key, value) },
    env: { get: async (name: string) => ({ HOME: '/home/u', ...options.env })[name] },
    fs: { read: async () => 'the-token', exists: async () => true },
    clock: { after: () => ({ cancel: () => {} }), every: () => ({ cancel: () => {} }) },
    process: {
      run: async () => {
        await started
        isUp = true
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    },
    http: {
      fetch: async (url: string, init?: { body: string }) => {
        if (!isUp) throw new Error('connect ECONNREFUSED')
        const route = new URL(url).pathname
        const said = route === '/health' ? { service: 'readalong', protocol: 6, model: true } : await answers[route]?.(JSON.parse(init?.body ?? '{}'))
        return { status: 200, ok: true, headers: {}, text: JSON.stringify(said ?? {}) }
      },
    },
    prompt: { fill: async ({ text }: { text: string }) => void typed.push(text) },
    ui: { toast: () => {}, close: async () => undefined },
    plugin: { root: '/plugin' },
  } as unknown as EngineInterface
  const player = () => state.get('player')?.value as { phase: string; index: number } | null | undefined

  return {
    $,
    heard,
    typed,
    voiceStarts: () => voiceStarts(),
    phase: () => player()?.phase ?? 'silent',
    /** Which sentence is being read, from 1. */
    sentence: () => (player()?.index ?? -1) + 1,
    /** Claude's answer ends, with nothing reading it. */
    answer: (text: string) => hookOn('turn.complete')($, { reason: 'answer', answer: text }, async () => ({ text })),
    send: async (text: string) => {
      await hookOn('prompt.submit')($, { text, origin: { kind: 'composer' } }, async () => ({ text }))
      await settle()
    },
    /** Presses a key as Claude Code raises it: 'taken', or 'went on' from the plugin's hook, or 'unheard' by any. */
    press: async (key: Key) => {
      const e: Record<string, unknown> = { component: 'Prompt', requestId: 'site:prompt', ...key }
      const takes = (wanted: unknown, given: unknown) => (Array.isArray(wanted) ? wanted.includes(given) : wanted === given)
      // A hook that names no plugin hears the keys of its own panel and of the prompt; one that names '*', every panel's.
      const isNear = (matcher: Record<string, unknown>) => matcher.plugin === '*' || key.plugin === undefined || key.plugin === 'readalong'
      const heardBy = hooks.filter(
        h => h.event === 'ui.key' && isNear(h.matcher) && Object.entries(h.matcher).every(([name, wanted]) => name === 'plugin' || takes(wanted, e[name])),
      )
      if (heardBy.length === 0) return 'unheard'
      expect(heardBy).toHaveLength(1)
      let did = 'taken'
      await heardBy[0]!.hook($, e, async () => {
        did = 'went on'
        return {}
      })
      await settle()
      return did
    },
    /** The session ends, and any reading with it: the next test's would find it under way. */
    end: () => hookOn('session.end')($, {}, async () => ({})),
  }
}

test('ctrl+space reads the last answer, pauses it and goes on, however the terminal sends it; so does ctrl+x l', async () => {
  for (const key of [...CTRL_SPACE, CHORD]) {
    const on = session()
    const first = `Read by ${key.key === '`' ? 'a byte' : key.key} first.`
    await on.answer(`${first} Then this.`)
    expect(on.phase()).toBe('silent')

    expect(await on.press(key)).toBe('taken')
    expect(on.phase()).toBe('playing')
    expect(on.heard).toHaveLength(1)

    expect(await on.press(key)).toBe('taken')
    expect(on.phase()).toBe('paused')
    expect(on.heard.slice(1)).toEqual(['(quiet)'])

    expect(await on.press(key)).toBe('taken')
    expect(on.phase()).toBe('playing')
    expect(on.heard).toEqual([on.heard[0]!, '(quiet)', on.heard[0]!])
    // The draft in the prompt box is never written over.
    expect(on.typed).toEqual([])
    await on.end()
  }
})

test('the keys work from the /readalong panel, and from another plugin\'s', async () => {
  for (const plugin of ['readalong', 'another']) {
    for (const key of [...CTRL_SPACE, CHORD]) {
      const on = session()
      await on.answer(`Read from the panel of ${plugin}.`)
      expect(await on.press({ ...key, plugin })).toBe('taken')
      expect(on.phase()).toBe('playing')
      await on.end()
    }
  }
})

test('with no answer to read, the key goes on to Claude Code', async () => {
  const on = session()
  for (const key of [...CTRL_SPACE, CHORD]) expect(await on.press(key)).toBe('went on')
  expect(on.phase()).toBe('silent')
  expect(on.heard).toEqual([])
})

test('while the voice starts, the key is answered at once and pauses: nothing is heard until the next press', async () => {
  const on = session({ isDown: true })
  await on.answer('An answer to a voice asleep. Then more.')
  expect(await on.press(CTRL_SPACE[0]!)).toBe('taken')
  expect(on.phase()).toBe('starting')
  expect(await on.press(CTRL_SPACE[0]!)).toBe('taken')
  expect(on.phase()).toBe('paused')
  on.voiceStarts()
  await settle()
  expect(on.phase()).toBe('paused')
  expect(on.heard).toEqual([])
  expect(await on.press(CTRL_SPACE[0]!)).toBe('taken')
  expect(on.heard).toEqual(['An answer to a voice asleep.'])
  await on.end()
})

test('the key never waits for the voice, even one that does not answer: the person is typing', async () => {
  const on = session({ isStuck: true })
  await on.answer('An answer to a voice that is stuck.')
  await on.press(CTRL_SPACE[0]!)
  expect(on.heard).toHaveLength(1)
  let did = 'waits'
  void on.press(CTRL_SPACE[0]!).then(done => (did = done))
  for (let i = 0; i < 3; i += 1) await settle()
  expect(did).toBe('taken')
  void on.end()
})

test('a reading that a message ended is read on from its place', async () => {
  const on = session()
  await on.answer('The first of three. The second of three. The third of three.')
  await on.press(CHORD)
  await step(on.$, 1)
  await settle()
  expect(on.sentence()).toBe(2)
  await on.send('And then?')
  expect(on.phase()).toBe('silent')
  await on.press(CHORD)
  expect(on.sentence()).toBe(2)
  await on.end()
})

test('a space typed never waits for the plugin, and a key the person has bound is left to what they bound it to', async () => {
  const on = session()
  await on.answer('An answer there is to read.')
  const typed: Key[] = [{ key: 'space', action: 'voice:pushToTalk' }, { key: 'space' }, { key: '`' }, { key: 'l' }, { key: 'l', ctrl: true }]
  for (const key of typed) expect(await on.press(key)).toBe('unheard')
  for (const key of CTRL_SPACE) expect(await on.press({ ...key, action: 'chat:newline' })).toBe('went on')
  expect(on.phase()).toBe('silent')
})

test('the shortcut shown is one that works in that terminal', async () => {
  /** The keys that reach Claude Code there, by the name shown for them: VS Code keeps ctrl+space, for its terminal's suggestions. */
  const reach = (terminal: string): Record<string, Key[]> => ({ 'ctrl+x l': [CHORD], ...(terminal === 'vscode' ? {} : { 'ctrl+space': CTRL_SPACE }) })
  for (const terminal of ['', 'iTerm.app', 'vscode']) {
    const on = session({ env: { TERM_PROGRAM: terminal } })
    await on.answer(`An answer in the terminal ${terminal}.`)
    const keys = reach(terminal)[await shortcut(on.$)] ?? []
    expect(keys).not.toEqual([])
    for (const key of keys) expect(await on.press(key)).toBe('taken')
    await on.end()
  }
})
