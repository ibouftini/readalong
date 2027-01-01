import { expect, mock, test } from 'claude-code/testing'

import { entryOf, isProblem, PROBLEMS } from '../hooks/problems'
import type { ProblemName } from '../hooks/problems'

const SLOW = { timeoutMs: 30_000 }
const NAMES = Object.keys(PROBLEMS) as ProblemName[]
/** Words GOV.UK's guide to error messages leaves out, and those that blame. */
const LEFT_OUT = /\b(?:please|sorry|oops|valid|invalid|illegal|forbidden|you forgot|missed|must|failed to|unable)\b/i

test('every problem has a number of its own, says what happened, and what to do where that can be done here', SLOW, () => {
  const codes = NAMES.map(name => PROBLEMS[name].code)
  expect(new Set(codes).size).toBe(codes.length)
  for (const name of NAMES) {
    const { code, what, todo } = entryOf(name)
    expect([name, /^RA-[1-9][1-9]$/.test(code), /^[a-z][a-z-]+$/.test(name)]).toEqual([name, true, true])
    // Claude Code itself says what to do about most of Claude's own.
    expect([name, what === '', todo === '' && !code.startsWith('RA-6')]).toEqual([name, false, false])
    for (const said of `${what} ${todo}`.trim().split(/(?<=\.) /)) {
      expect([said, said.length <= 90, said.endsWith('.')]).toEqual([said, true, true])
      // No path, no address, nothing of Python's or a shell's.
      expect([said, /[/\\:]|\d|Error|\bnull\b/.test(said.replace(/^Claude stopped:/, '')), LEFT_OUT.test(said)]).toEqual([said, false, false])
    }
  }
  expect([isProblem('toString'), isProblem(undefined), isProblem('no-player')]).toEqual([false, false, true])
})

const SECRET = 'Zanzibar'
const REPLY = {
  plugin: 'readalong',
  component: 'AssistantMessage',
  requestId: 'msg-1',
  props: { text: `The ${SECRET} plan is ready.`, isFirstOfReply: true },
  surface: 'terminal',
} as const
const PANEL = {
  plugin: 'readalong',
  component: 'Pane',
  requestId: 'readalong',
  props: { title: 'readalong', isFocused: true, bodyColumns: 100, placement: 'inline', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  surface: 'terminal',
} as const

type On = Parameters<typeof mock.clock>[0]
type Given = { health?: object; lacks?: RegExp; cannotSay?: string; protocol?: number; updated?: string; play?: object; clip?: object; uname?: string; code?: string; version?: string; claude?: string }

/** A computer whose every name, path, address and message holds the secret word; `given` is how its voice stands. */
function computer(on: On, given: Given = {}) {
  const c = { logged: [] as string[], copied: [] as string[], toasts: [] as string[], ran: [] as string[] }
  const json = (data: object, status = 200) => ({ value: { status, ok: status < 300, headers: {}, text: JSON.stringify(data) } })
  const ran = (exitCode: number, stdout = '', stderr = '') => ({ value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } })
  mock.clock(on)
  mock.store(on)
  mock.env(on, { HOME: `/home/${SECRET}` })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: `/home/${SECRET}/${SECRET}` }))
  on('session.info', () => ({ value: { transcriptPath: `/home/${SECRET}/1.jsonl` } as never }))
  on('fs.stat', () => ({ value: { size: 1000 } as never }))
  on('session.version', () => ({ value: { version: given.claude ?? '2.1.358' } }))
  on('session.surfaces', () => ({ value: ['terminal' as const] }))
  on('classic.UserPromptSubmit', () => ({}))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('fs.exists', ($, e) => ({ value: !given.lacks?.test(e.path) }))
  on('fs.read', ($, e) => ({
    value: e.path.endsWith('ready.json') ? `{"version": "${given.version ?? '0.3.1'}", "who": "${SECRET}"}` : e.path.endsWith('plugin.json') ? `{"version": "${given.version ?? '0.4.0'}"}` : e.path.endsWith('.jsonl') ? `{"type":"custom-title","customTitle":"${SECRET}"}` : SECRET,
  }))
  on('process.run', ($, e) => {
    c.ran.push(e.argv.join(' '))
    if (e.argv[0] === 'uname') return ran(0, given.uname ?? 'Linux x86_64\n')
    if (e.argv.includes('--update')) return ran(0, given.updated ?? '{"state": "current"}')
    return ran(e.argv.includes('sound') ? 1 : 0, '', `no player for ${SECRET}`)
  })
  on('process.spawn', async function* ($, e) {
    c.ran.push(e.argv.join(' '))
    yield { stream: 'stdout' as const, text: `{"step":"packages","text":"Installing"}\n{"step":"failed","error":"/home/${SECRET} is full","code":"${given.code ?? ''}"}\n` }
    return { value: { code: 1, signal: null } }
  })
  on('http.fetch', ($, e) => {
    const route = new URL(e.url).pathname
    if (route === '/health') return json({ service: 'readalong', protocol: given.protocol ?? 6, model: true, since: 0, sessions: 2, ...given.health })
    if (route === '/v1/clips' && given.cannotSay !== undefined && String(e.init?.body).includes(given.cannotSay)) return json({ code: 'sentence-failed', error: 'synthesis failed (ValueError)' }, 500)
    if (route === '/v1/clips') return given.clip === undefined ? json({ clip: 'c', words: [], ms: 1000 }) : json(given.clip, 502)
    if (route === '/v1/play') return json(given.play ?? { play: 'p', state: 'done' })
    return json({ granted: true, sessions: 2 })
  })
  on('ui.log', ($, e) => {
    c.logged.push(e.text)
    return { value: undefined }
  })
  on('ui.copy', ($, e) => {
    c.copied.push(e.text)
    return { value: { isCopied: true as const } }
  })
  on('ui.toast', ($, e) => {
    c.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return c
}

const OWN = { server: `http://${SECRET}.example:8880`, voice: 'other', otherVoice: SECRET, chimeSound: 'ripple', startCommand: `run ${SECRET}` }
test('the report says what is needed to help, and nothing of the person: not a word of theirs, a name, a path or an address', { ...SLOW, options: OWN }, async ($, on) => {
  const c = computer(on, { play: { play: 'p', state: 'failed', error: `cannot open /home/${SECRET}`, code: 'no-player' } })
  await $.classic.UserPromptSubmit({ prompt: SECRET, session_title: SECRET })
  const terminal = await $.ui.mount(REPLY)
  for (const key of ['read', 'trouble:mend']) await terminal.press({ key })
  await terminal.unmount()
  const ui = await $.ui.mount({ ...REPLY, surface: 'vscode' })
  expect(await ui.find({ type: 'Text', text: 'No program to play sound was found. Install PipeWire or FFmpeg, then press Try again.' })).toBeDefined()
  await ui.press({ key: 'trouble:report' })
  await ui.press({ key: 'trouble:copy' })
  expect(c.copied).toEqual([
    [
      'readalong 0.4.0, problem RA-41 (no-player)',
      'Claude Code 2.1.358, VS Code, Linux x86_64',
      'Voice: installed 0.3.1, needs 0.4.0, answers, model yes, sound no',
      'Settings: auto-read off, chime ripple, alert off, microphone pause on, voice other, speed 1, player auto, own server yes',
      'Earlier in this session: RA-41, 2 times',
    ].join('\n'),
  ])
  // What is copied is what is shown, and what the form on GitHub is filled in with.
  for (const line of c.copied[0]?.split('\n') ?? []) expect(await ui.find({ type: 'Text', text: line })).toBeDefined()
  const link = new URL(String((await ui.find({ type: 'Link' }))?.props.href))
  expect([link.origin + link.pathname, link.searchParams.get('template')]).toEqual(['https://github.com/ibouftini/readalong/issues/new', 'problem.yml'])
  expect([link.searchParams.get('title'), link.searchParams.get('report')]).toEqual(['RA-41: No program to play sound was found.', c.copied[0]])
  expect(link.href.length < 2048).toBe(true)
  expect(JSON.stringify([c.copied, link.href, c.toasts]).includes(SECRET)).toBe(false)
  await ui.press({ key: 'trouble:close' })
  expect(await ui.find({ key: 'trouble:copy' })).toBeUndefined()
  await ui.unmount()
})

test('what a file or a system says is reported only where it is a value expected of it', SLOW, async ($, on) => {
  const c = computer(on, { uname: `${SECRET} x86_64`, version: `${SECRET} 1.2.3`, claude: SECRET })
  const panel = await $.ui.mount(PANEL)
  await panel.press({ key: 'panel:report' })
  await panel.press({ key: 'trouble:copy' })
  expect(c.copied[0]?.split('\n').slice(0, 3)).toEqual([
    'readalong unknown, no problem code',
    'Claude Code unknown, terminal, another system',
    'Voice: installed unknown, up to date, answers, model yes, sound no',
  ])
  expect(c.copied[0]?.includes(SECRET)).toBe(false)
  // A terminal without links writes the address out: the form alone, not the whole report once more.
  expect((await panel.find({ type: 'Link' }))?.props.href).toBe('https://github.com/ibouftini/readalong/issues/new?template=problem.yml')
  await panel.unmount()
})

const VOICE_LINE = 'Voice: installed 0.4.0, up to date, answers, model yes, sound no'
for (const [what, given, said] of [
  ['how fast speech is made is in the report', { health: { pace: 3.2 } }, `${VOICE_LINE}, makes speech 3.2 times as fast as it is said`],
  ['before any is made, the report says it is not measured', { health: { pace: null } }, `${VOICE_LINE}, speed not measured yet`],
  ['a voice that tells no speed has none in the report', {}, VOICE_LINE],
  ['what is no number is no speed', { health: { pace: SECRET } }, VOICE_LINE],
  ['the model that times words is the model, alone', { lacks: /v1\.0\.onnx$/ }, VOICE_LINE],
  ['the model that times no words is one too', { lacks: /timed\.onnx$/ }, VOICE_LINE],
  ['with neither, there is no model', { lacks: /\.onnx$/ }, VOICE_LINE.replace('model yes', 'model no')],
] as const) {
  test(what, { ...SLOW, options: { autoRead: true } }, async ($, on) => {
    const c = computer(on, { version: '0.4.0', ...given })
    const panel = await $.ui.mount(PANEL)
    await panel.press({ key: 'panel:report' })
    await panel.press({ key: 'trouble:copy' })
    const lines = c.copied[0]?.split('\n') ?? []
    // The alert goes with auto-read: what is in force is what is reported.
    expect([lines[2], lines[3]?.slice(0, 51)]).toEqual([said, 'Settings: auto-read answers, chime rise, alert on, '])
    await panel.unmount()
  })
}

test('a sentence passed over in a reading is counted in the report, and logged without its words', SLOW, async ($, on) => {
  const c = computer(on, { cannotSay: 'Second' })
  const ui = await $.ui.mount({ ...REPLY, props: { text: `First of ${SECRET}. Second of ${SECRET}. Third of ${SECRET}.`, isFirstOfReply: true } })
  await ui.press({ key: 'read' })
  const panel = await $.ui.mount(PANEL)
  await panel.press({ key: 'panel:report' })
  await panel.press({ key: 'trouble:copy' })
  expect(c.copied[0]?.split('\n').at(-1)).toBe('Earlier in this session: RA-31, once')
  expect([c.logged, c.copied[0]?.includes(SECRET)]).toEqual([['RA-31 sentence-failed: synthesis failed (ValueError) [sentence-failed]'], false])
  for (const drawn of [panel, ui]) await drawn.unmount()
})

test('a sentence that cannot be said is logged by its number, with neither the sentence nor the name of the session', { ...SLOW, options: { autoRead: true, alertMode: 'on' } }, async ($, on) => {
  const c = computer(on, { clip: { code: 'sentence-failed', error: 'synthesis failed (ValueError)' } })
  await $.classic.UserPromptSubmit({ prompt: 'x', session_title: SECRET })
  const ui = await $.ui.mount(REPLY)
  await ui.press({ key: 'read' })
  expect(await ui.find({ type: 'Text', text: /^The voice could not say this sentence\./ })).toBeDefined()
  expect(c.logged).toEqual(['RA-31 sentence-failed: synthesis failed (ValueError) [sentence-failed]'])
  await ui.unmount()
})

for (const [what, protocol, box, button] of [
  ['older', 5, 'The voice is too old for this version of readalong. Press Update the voice.', 'Update the voice'],
  ['newer', 7, 'readalong was updated after this session began. Start a new session.', undefined],
] as const) {
  test(`a voice ${what} than the plugin says so when it is next needed, with the button that mends it, if one does`, SLOW, async ($, on) => {
    const c = computer(on, { protocol, updated: '{"state": "stale"}', code: 'download-failed' })
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    // An update that could not be made is only logged: the voice may work as it is.
    expect(c.logged).toEqual(['the voice was not updated: {"state": "stale"}'])
    const ui = await $.ui.mount(REPLY)
    await ui.press({ key: 'read' })
    expect(await ui.find({ type: 'Text', text: box })).toBeDefined()
    expect((await ui.find({ key: 'trouble:mend' }))?.props.label).toBe(button)
    if (button !== undefined) {
      // The update is an install, which may stop too: that is reported from its own box.
      await ui.press({ key: 'trouble:mend' })
      expect(c.ran.at(-1)).toContain('bootstrap.sh')
      expect(await ui.find({ type: 'Text', text: /^The voice could not be downloaded\./ })).toBeDefined()
      await ui.press({ key: 'report' })
      expect(await ui.find({ type: 'Text', text: 'Install: stopped at step 2 of 4' })).toBeDefined()
      await ui.press({ key: 'dismiss' })
    }
    expect(JSON.stringify(c.toasts).includes(SECRET)).toBe(false)
    await ui.unmount()
  })
}
