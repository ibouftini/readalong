import { expect, mock, test } from 'claude-code/testing'
import type { MockClock, TestBody } from 'claude-code/testing'

import { questionIn } from '../hooks/alert'

// Each act waits for the work it started to settle, so a test takes seconds.
const SLOW = { timeoutMs: 30_000 }
const ON = { ...SLOW, options: { alertMode: 'on' } }
/** How long after a prompt opens it is called out, and before the one other call. */
const SETTLE = 500
const AGAIN = 5 * 60_000
const REPLY = { plugin: 'readalong', component: 'AssistantMessage', requestId: 'msg-1', props: { text: 'One is read. Two is read. Three is read.', isFirstOfReply: true }, surface: 'terminal' } as const
const PROMPT = { status: 'waiting', waitingFor: 'permission prompt' } as const
const QUESTION = { status: 'waiting', waitingFor: 'input needed' } as const
const BUSY = { status: 'busy' } as const

type On = Parameters<typeof mock.clock>[0]
type Engine = Parameters<TestBody>[0]
type Sound = { name: string; owner: string; state: string; endsAt: number; wake: () => void; ended: Promise<void> }

/**
 * Stands for the voice beneath the plugin, as serve.py answers: one owner is heard at a time, a claim
 * that yields is refused while another is or a microphone records, and each sound lasts two seconds.
 * `log` is what was heard, in order, with how each sound ended.
 */
function voice(on: On, clock: MockClock, given: { sessions?: number; isInstalled?: boolean; root?: string } = {}) {
  const sounds: Sound[] = []
  const hushed = new Set<string>()
  const v = {
    heard: null as string | null,
    isMicOn: false,
    /** Whether no program here can play sound. */
    isMute: false,
    toasts: [] as string[],
    ran: [] as string[],
    routes: [] as string[],
    languages: [] as string[],
    log: () => sounds.map(sound => (sound.state === 'done' ? sound.name : `${sound.name} [${sound.state}]`)),
    micStarts: () => {
      v.isMicOn = true
      if (v.heard === null) return
      hushed.add(v.heard)
      end(v.heard, 'mic')
      v.heard = null
    },
  }
  const end = (owner: string, state: string) => {
    for (const sound of sounds) if (sound.owner === owner && sound.state === 'playing') Object.assign(sound, { state }).wake()
  }
  const isInstalled = given.isInstalled ?? true
  const answer = (data: unknown, status = 200) => ({ value: { status, ok: status < 300, headers: {}, text: JSON.stringify(data) } })
  mock.store(on)
  mock.env(on, { HOME: '/home/u' })
  // The engine beneath: it passes each event on, and a hook of the person's own allows `echo settled`.
  on('session.state', ($, e) => ({ status: e.status }))
  on('session.end', ($, e) => e)
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', ($, e) => ({ text: e.answer }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('classic.StopFailure', () => ({}))
  on('classic.SessionStart', () => ({}))
  on('ui.log', () => ({ value: undefined }))
  on('ui.close', () => ({ value: undefined }))
  on('classic.PermissionRequest', ($, e) => (JSON.stringify(e.tool_input).includes('echo settled') ? { decision: { behavior: 'allow' as const } } : {}))
  on('session.surfaces', () => ({ value: ['terminal' as const] }))
  on('session.root', () => ({ value: given.root ?? '/home/u/code/Read_along' }))
  on('fs.exists', () => ({ value: isInstalled }))
  on('fs.read', () => ({ value: 'the-token' }))
  on('ui.toast', ($, e) => {
    v.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('process.run', ($, e) => {
    v.ran.push(e.argv.join(' '))
    return { value: { exitCode: isInstalled ? 0 : 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('http.fetch', async ($, e) => {
    if (!isInstalled) return { deny: 'connect ECONNREFUSED' }
    const route = e.url.replace(/^https?:\/\/[^/]+/, '')
    v.routes.push(route)
    if (route === '/health') return answer({ service: 'readalong', protocol: 6, model: true, sessions: given.sessions ?? 1 })
    const body = JSON.parse(String(e.init?.body ?? '{}')) as Record<string, unknown>
    const owner = String(body.owner ?? '')
    if (route === '/v1/clips') {
      v.languages.push(String(body.lang))
      return answer({ clip: body.input, words: [], ms: 2000 })
    }
    if (route === '/v1/claim') {
      if (body.yields === true && v.isMicOn && body.ignores_mic !== true) return answer({ granted: false, reason: 'mic' })
      if (body.yields === true && v.heard !== null && v.heard !== owner) return answer({ granted: false, reason: 'heard' })
      if (v.heard !== null && v.heard !== owner) end(v.heard, 'taken')
      v.heard = owner
      return answer({ granted: true })
    }
    if (route === '/v1/play') {
      if (hushed.has(owner)) return answer({ code: 'mic', error: 'a microphone records' }, 409)
      if (body.overlay !== true && owner !== v.heard) return answer({ code: 'not-heard', error: 'another is heard' }, 409)
      if (v.isMute) return answer({ play: '0', state: 'failed', error: 'no audio player was found', code: 'no-player' })
      // One that sounds over what is heard is no one's turn, and no one waits for its end.
      if (body.overlay === true) {
        sounds.push({ name: String(body.sound), owner, state: 'done', endsAt: 0, wake: () => {}, ended: Promise.resolve() })
        return answer({ play: String(sounds.length - 1), state: 'playing' })
      }
      let wake = () => {}
      const ended = new Promise<void>(resolve => (wake = resolve))
      sounds.push({ name: String(body.clip), owner, state: 'playing', endsAt: clock.now() + 2000, wake, ended })
      return answer({ play: String(sounds.length - 1), state: 'playing' })
    }
    if (route === '/v1/wait') {
      const sound = sounds[Number(body.play)]
      if (sound === undefined) return answer({ code: 'unknown-play', error: 'no such play' }, 404)
      if (sound.state === 'playing') await Promise.race([clock.sleep(Math.max(0, sound.endsAt - clock.now())), sound.ended])
      if (sound.state === 'playing' && clock.now() >= sound.endsAt) sound.state = 'done'
      return answer({ state: sound.state })
    }
    if (route === '/v1/stop' || route === '/v1/release') {
      end(owner, 'stopped')
      if (route === '/v1/release' && v.heard === owner) v.heard = null
      return answer({})
    }
    return answer({ sessions: given.sessions ?? 1 })
  })
  return v
}

const bash = (command: string, more: object = {}) => ({ tool_name: 'Bash', tool_input: { command, ...more } })
const asking = (...questions: string[]) => ({ tool_name: 'AskUserQuestion', tool_input: { questions: questions.map(question => ({ question, options: [] })) } })

/** A prompt opens, as a terminal raises it: what is asked, then that the session waits. */
async function prompt($: Engine, asked: Parameters<Engine['classic']['PermissionRequest']>[0] = bash('git status'), state: typeof PROMPT | typeof QUESTION = PROMPT) {
  await $.classic.PermissionRequest(asked)
  await $.session.state(state)
}

test('a prompt answered at once is never heard, and the voice is not even asked', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE - 100)
  await $.session.state(BUSY)
  await clock.advance(2 * AGAIN)
  expect(v.log()).toEqual([])
  expect(v.routes).toEqual([])
})

test('a prompt is said as it opens, once more much later, and then no more', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git. [playing]'])
  await clock.advance(AGAIN - 1000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git.'])
  await clock.advance(5000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git.', 'Claude is still waiting for your OK to run git.'])
  await clock.advance(4 * AGAIN)
  expect(v.log().length).toBe(2)
  // The voice is let go each time.
  expect(v.heard).toBeNull()
  expect(v.toasts).toEqual([])
})

test('a prompt answered while it is being said is cut off at once, and not said again', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE + 500)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git. [playing]'])
  await $.session.state(BUSY)
  // No time passes: the clock only lets what the answer started settle.
  await clock.advance(0)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git. [stopped]'])
  expect(v.heard).toBeNull()
  await clock.advance(2 * AGAIN)
  expect(v.log().length).toBe(1)
})

test('the next prompt is called out on its own, and is named by what it asks', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE - 100)
  await $.session.state(BUSY)
  await prompt($, { tool_name: 'Edit', tool_input: { file_path: '/home/u/code/app/reader.ts', old_string: 'a', new_string: 'b' } })
  await clock.advance(SETTLE - 100)
  expect(v.log()).toEqual([])
  await clock.advance(3000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to edit reader dot ts.'])
})

test('a prompt that follows another so fast that the session never seemed busy is called out on its own too', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE - 100)
  await prompt($, bash('rm -rf build'))
  await clock.advance(SETTLE - 100)
  expect(v.log()).toEqual([])
  // Which of the two it is now is not told, so it names neither.
  await clock.advance(3000)
  expect(v.log()).toEqual(['Claude is waiting for your OK.'])
})

test('in the editor, where the session waits before it says for what, it is named all the same', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await $.session.state(PROMPT)
  await $.classic.PermissionRequest(bash('npm test'))
  await clock.advance(SETTLE + 2000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run npm.'])
})

test('during a reading it is said between two sentences, and the reading goes on from the next', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE - 100)
  const ui = await $.ui.mount(REPLY)
  await ui.press({ key: 'read' })
  // The time comes in the middle of the first sentence, which ends first.
  await clock.advance(1500)
  expect(v.log()).toEqual(['One is read. [playing]'])
  await clock.advance(600)
  expect(v.log()).toEqual(['One is read.', 'Claude is waiting for your OK to run git. [playing]'])
  await clock.advance(7000)
  expect(v.log()).toEqual(['One is read.', 'Claude is waiting for your OK to run git.', 'Two is read.', 'Three is read.'])
  expect(v.heard).toBeNull()
  await ui.unmount()
})

test('answered while it is said between two sentences, it is cut off and the reading goes on at once', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE - 100)
  const ui = await $.ui.mount(REPLY)
  await ui.press({ key: 'read' })
  await clock.advance(2500)
  await $.session.state(BUSY)
  await clock.advance(100)
  expect(v.log()).toEqual(['One is read.', 'Claude is waiting for your OK to run git. [stopped]', 'Two is read. [playing]'])
  await clock.advance(5000)
  expect(v.log().slice(2)).toEqual(['Two is read.', 'Three is read.'])
  await ui.unmount()
})

test('answered before the sentence under way ends, it is not said, and the reading does not notice', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE - 100)
  const ui = await $.ui.mount(REPLY)
  await ui.press({ key: 'read' })
  await clock.advance(1500)
  await $.session.state(BUSY)
  await clock.advance(6000)
  expect(v.log()).toEqual(['One is read.', 'Two is read.', 'Three is read.'])
  await ui.unmount()
})

test('a paused reading stays paused where it was', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  const ui = await $.ui.mount(REPLY)
  await ui.press({ key: 'read' })
  await clock.advance(2500)
  await ui.press({ key: 'read' })
  await prompt($)
  await clock.advance(SETTLE + 2000)
  expect(v.log()).toEqual(['One is read.', 'Two is read. [stopped]', 'Claude is waiting for your OK to run git.'])
  await ui.press({ key: 'read' })
  await clock.advance(4000)
  expect(v.log().slice(3)).toEqual(['Two is read.', 'Three is read.'])
  await ui.unmount()
})

for (const [chimeSound, rung] of [['auto', ['rise']], ['ripple', ['ripple']], ['off', []]] as const) {
  test(`while another session is read, the chime on ${chimeSound}, ${rung.length === 0 ? 'nothing' : rung[0]} rings over it at once, and it is said once the voice is free, never over it`, { ...SLOW, options: { alertMode: 'on', chimeSound } }, async ($, on) => {
    const clock = mock.clock(on)
    const v = voice(on, clock)
    v.heard = 'another-session'
    await prompt($)
    await clock.advance(SETTLE)
    expect(v.log()).toEqual([...rung])
    await clock.advance(60_000)
    expect([v.log(), v.heard]).toEqual([[...rung], 'another-session'])
    v.heard = null
    await clock.advance(7000)
    expect(v.log()).toEqual([...rung, 'Claude is waiting for your OK to run git.'])
  })
}

test('someone who presses play while it is said is there: the reading takes over, and it is not said again at once', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  const ui = await $.ui.mount(REPLY)
  await prompt($)
  await clock.advance(SETTLE + 500)
  await ui.press({ key: 'read' })
  await clock.advance(60_000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git. [taken]', 'One is read.', 'Two is read.', 'Three is read.'])
  await ui.unmount()
})

test('while a microphone records it says nothing, and calls once it is over', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  v.isMicOn = true
  await prompt($)
  await clock.advance(SETTLE + 60_000)
  expect(v.log()).toEqual([])
  v.isMicOn = false
  await clock.advance(7000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git.'])
})

test('a microphone that starts while it is said stops it, and it is said again after', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE + 500)
  v.micStarts()
  await clock.advance(60_000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git. [mic]'])
  v.isMicOn = false
  await clock.advance(7000)
  expect(v.log()[1]).toBe('Claude is waiting for your OK to run git.')
})

test('with the microphone ignored, it is said all the same', { ...SLOW, options: { alertMode: 'on', micPause: false } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  v.isMicOn = true
  await prompt($)
  await clock.advance(SETTLE + 2000)
  expect(v.log().length).toBe(1)
})

test('off, with auto-read off, the chime rings as the prompt opens, and once only', { ...SLOW, options: { chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE)
  expect(v.log()).toEqual(['ripple'])
  await clock.advance(3 * AGAIN)
  expect(v.log()).toEqual(['ripple'])
  await $.session.state(BUSY)
  await prompt($, asking('Which one?'), QUESTION)
  await clock.advance(SETTLE + 2000)
  expect([v.log(), v.heard, v.toasts]).toEqual([['ripple', 'ripple'], null, []])
})

test('no chime for a prompt answered at once, nor for a dialog the person opened', { ...SLOW, options: { chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE - 100)
  await $.session.state(BUSY)
  await clock.advance(AGAIN)
  await $.session.state({ status: 'waiting', waitingFor: 'dialog open' })
  await clock.advance(AGAIN)
  expect([v.log(), v.routes]).toEqual([[], []])
})

test('while a microphone records the chime waits, and rings once it is over if the prompt still waits', { ...SLOW, options: { chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  v.isMicOn = true
  await prompt($)
  await clock.advance(20_000)
  expect(v.log()).toEqual([])
  v.isMicOn = false
  await clock.advance(7000)
  expect(v.log()).toEqual(['ripple'])
  v.isMicOn = true
  await $.session.state(BUSY)
  await prompt($)
  await clock.advance(20_000)
  await $.session.state(BUSY)
  v.isMicOn = false
  await clock.advance(AGAIN)
  expect(v.log()).toEqual(['ripple'])
})

test('with auto-read on and the alert off, a prompt makes no sound', { ...SLOW, options: { autoRead: true, alertMode: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(AGAIN)
  expect([v.log(), v.routes]).toEqual([[], []])
})

test('the alert and the chime both off, nothing is said and the voice is not asked', { ...SLOW, options: { chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(2 * AGAIN)
  expect(v.log()).toEqual([])
  expect(v.routes).toEqual([])
})

test('turned on in the menu, it applies to the prompt already waiting', SLOW, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  const ui = await $.ui.mount(REPLY)
  await ui.press({ key: 'settings' })
  await ui.press({ key: 'advanced:toggle' })
  await prompt($)
  await ui.press({ key: 'alert:On' })
  await clock.advance(SETTLE + 2000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git.'])
  await ui.unmount()
})

test('with the voice not installed, a call that cannot be heard offers the install under the last reply, once in the session', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { isInstalled: false })
  const ui = await $.ui.mount(REPLY)
  await prompt($)
  await clock.advance(2 * AGAIN)
  expect([v.log(), v.toasts, v.ran]).toEqual([[], [], []])
  expect((await ui.find({ key: 'install' }))?.props.label).toBe('Install the voice')
  await ui.press({ key: 'dismiss' })
  await $.session.state(BUSY)
  await prompt($)
  await clock.advance(2 * AGAIN)
  expect(await ui.find({ key: 'install' })).toBeUndefined()
  await ui.unmount()
})

test('a call or a chime that no program here can play says so in a box, once until one is heard', { ...SLOW, options: { chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  v.isMute = true
  const ui = await $.ui.mount(REPLY)
  const box = { type: 'Text', text: /^No program to play sound was found\./ }
  const isShownAfterCall = async () => {
    await $.session.state(BUSY)
    await prompt($)
    await clock.advance(SETTLE)
    return (await ui.find(box)) !== undefined
  }
  expect(await isShownAfterCall()).toBe(true)
  await ui.press({ key: 'trouble:close' })
  expect(await isShownAfterCall()).toBe(false)
  v.isMute = false
  expect([await isShownAfterCall(), v.log()]).toEqual([false, ['ripple']])
  v.isMute = true
  expect([await isShownAfterCall(), v.toasts]).toEqual([true, []])
  await ui.unmount()
})

test('a subagent\'s prompt waits for the person too, and is called out the same', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($, { ...bash('npm publish'), agent_id: 'a1', agent_type: 'general-purpose' })
  await clock.advance(SETTLE + 2000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run npm.'])
})

test('two prompts at once: which one shows is not known, so neither is named', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await $.classic.PermissionRequest(bash('ls', {}))
  await prompt($, { ...bash('rm -rf build'), agent_id: 'a1' })
  await clock.advance(SETTLE + 2000)
  expect(v.log()).toEqual(['Claude is waiting for your OK.'])
})

test('a request a hook of the person\'s own settles is not theirs to answer, and does not blur the next', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await $.classic.PermissionRequest(bash('echo settled'))
  await prompt($)
  await clock.advance(SETTLE + 2000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git.'])
})

test('a dialog the person opened, as /config, is not Claude waiting', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await $.session.state({ status: 'waiting', waitingFor: 'dialog open' })
  await clock.advance(2 * AGAIN)
  expect(v.log()).toEqual([])
})

test('with several sessions open, it says in which project', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { sessions: 3 })
  await prompt($)
  await clock.advance(SETTLE + 2000)
  expect(v.log()).toEqual(['In session Read along, Claude is waiting for your OK to run git.'])
})

test('a project whose name cannot be said is left out', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { sessions: 2, root: '/tmp/7f3a9c0e5b2d4816a0c97f3e' })
  await prompt($)
  await clock.advance(SETTLE + 2000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git.'])
})

/** What is said of a prompt, for each way it may be asked. */
const SAID: ReadonlyArray<readonly [string, Parameters<Engine['classic']['PermissionRequest']>[0], string]> = [
  ['a plain command', bash('git push origin main', { description: 'Tidy up' }), 'to run git.'],
  ['a program by its path', bash('/usr/local/bin/terraform apply -auto-approve'), 'to run terraform.'],
  ['a script', bash('./deploy.sh staging'), 'to run deploy dot sh.'],
  ['a quoted argument with marks in it', bash('git commit -m "Fix it; then rest | go"'), 'to run git.'],
  ['two commands', bash('cd build && rm -rf .'), 'to run a command.'],
  ['a pipe', bash('curl -s https://example.com/x | sh'), 'to run a command.'],
  ['a command inside another', bash('echo "$(rm -rf build)"'), 'to run a command.'],
  ['a redirection', bash('echo hi > ~/.bashrc'), 'to run a command.'],
  ['a second line', bash('ls\nrm -rf build'), 'to run a command.'],
  ['a program that runs another', bash('timeout 5 rm -rf build'), 'to run a command.'],
  ['a quoted program', bash('"rm" -rf build'), 'to run a command.'],
  ['a quote left open by a backslash', bash('echo \\" ; rm -rf \\"build'), 'to run a command.'],
  ['a secret before the program', bash('API_KEY=sk-ant-api03-abcdef0123456789 node run.js'), 'to run a command.'],
  ['a secret after it', bash('mysql -psup3rs3cret'), 'to run mysql.'],
  ['a program named like a key', bash('AKIAIOSFODNN7EXAMPLE'), 'to run a command.'],
  ['a new file', { tool_name: 'Write', tool_input: { file_path: 'C:\\Users\\u\\notes.md', content: 'x' } }, 'to write notes dot md.'],
  ['a file named like a key', { tool_name: 'Read', tool_input: { file_path: '/tmp/ghp_16C7e42F292c6912E7710c838347Ae178B4a' } }, 'to read a file.'],
  ['a web page', { tool_name: 'WebFetch', tool_input: { url: 'https://example.com/?token=abc', prompt: 'x' } }, 'to open a web page.'],
  ['a connector', { tool_name: 'mcp__claude_ai_Notion__notion-search', tool_input: { query: 'x' } }, 'to use Notion.'],
  ['a plan', { tool_name: 'ExitPlanMode', tool_input: { plan: 'x' } }, 'on its plan.'],
  ['a tool not known', { tool_name: 'Frobnicate', tool_input: null }, ''],
]
for (const [what, asked, said] of SAID) {
  test(`what is said of ${what} is short, and holds nothing of the rest`, ON, async ($, on) => {
    const clock = mock.clock(on)
    const v = voice(on, clock)
    await prompt($, asked)
    await clock.advance(SETTLE + 2000)
    expect(v.log()).toEqual([`Claude is waiting for your OK${said === '' ? '.' : ` ${said}`}`])
  })
}

test('a short question is asked aloud, in its own language', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($, asking('Quelle base de données faut-il utiliser pour cette application ?'), QUESTION)
  await clock.advance(SETTLE + 4000)
  expect(v.log()).toEqual(['Claude is waiting for your answer.', 'Quelle base de données faut-il utiliser pour cette application?'])
  expect(v.languages).toEqual(['en', 'fr'])
})

test('several questions are counted; a long one, or one with a key in it, is not read out', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  for (const asked of [asking('Which one?', 'And why?'), asking(`Which ${'very '.repeat(30)}long one?`), asking('Is sk-ant-api03-abcdef0123456789 the right key?')]) {
    await prompt($, asked, QUESTION)
    await clock.advance(SETTLE + 4000)
    await $.session.state(BUSY)
  }
  expect(v.log()).toEqual(['Claude is waiting for your answer to 2 questions.', 'Claude is waiting for your answer.', 'Claude is waiting for your answer.'])
})

test('the end of the session takes the call back', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await prompt($)
  await clock.advance(SETTLE + 500)
  await $.session.end({ reason: 'other', sessionId: 's', resume: { id: 's' } })
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git. [stopped]'])
})

// Claude stops on an error -------------------------------------------------------------------

/** A line Claude Code writes of an error, with an address in it. */
const LINE = 'API Error: 500 Internal server error. Check your inference gateway (secret.example:18999).'
type Ended = { answer?: string; reason?: 'error' | 'refusal'; ms?: number; isLate?: boolean }

/** A turn ends on an error, as the engine raises it: its kind mostly comes before the turn's end, at times after. */
async function stops($: Engine, kind: Parameters<Engine['classic']['StopFailure']>[0]['error'], { answer = '', reason = 'error', ms = 1000, isLate = false }: Ended = {}) {
  await $.turn.start({ text: 'Go on', turnId: 't' })
  const failure = () => $.classic.StopFailure({ error: kind, last_assistant_message: LINE })
  if (!isLate) await failure()
  const end = { answer, durationMs: ms, isAborted: false, turnId: 't' }
  await $.turn.complete(reason === 'refusal' ? { ...end, reason, refusal: { category: null, explanation: null } } : { ...end, reason })
  if (isLate) await failure()
  await $.session.state({ status: 'idle' })
}
/** Claude answers, and the session rests. */
async function answers($: Engine, answer = 'It is done.') {
  await $.turn.complete({ answer, reason: 'answer', durationMs: 1000, isAborted: false, turnId: 't' })
  await $.session.state({ status: 'idle' })
}
const send = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false })
const CUT = ["Claude's answer was cut off.", 'Write continue to get the rest.']

const STOPS: ReadonlyArray<readonly [string, Parameters<typeof stops>[1], Ended, string[]]> = [
  ['a server error', 'server_error', {}, ['Claude stopped on an error.']],
  ['an error of a kind not known', 'unknown', { isLate: true }, ['Claude stopped on an error.']],
  // Claude Code may wait for the limit to end and go on: it is not said to have stopped.
  ['a limit', 'rate_limit', {}, ['Claude has reached a limit.']],
  ['a limit met with half the answer written', 'rate_limit', { answer: 'The first half.' }, ['Claude has reached a limit.']],
  ['a sign-in that ended', 'authentication_failed', {}, ['Claude stopped: your account needs attention.']],
  ['no credit left', 'billing_error', { isLate: true }, ['Claude stopped: your account needs attention.']],
  ['a refusal', 'invalid_request', { reason: 'refusal', answer: 'I was' }, ['Claude stopped: a safety check blocked this message.']],
  ['a connection lost', 'server_error', { answer: 'The first half.' }, CUT],
  ['an answer too long', 'max_output_tokens', { isLate: true }, CUT],
]
for (const [what, kind, ended, said] of STOPS) {
  test(`${what} is said with auto-read on, with no chime, and never as an answer`, { ...SLOW, options: { autoRead: true } }, async ($, on) => {
    const clock = mock.clock(on)
    const v = voice(on, clock)
    await stops($, kind, ended)
    await clock.advance(SETTLE + 60_000)
    expect([v.log(), v.toasts, v.heard]).toEqual([said, [], null])
  })
}

test('a stop with the alert alone is said, in which session where several are open; nothing is with neither', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { sessions: 2 })
  await stops($, 'rate_limit')
  // Claude Code opens its own menu for a limit, and the session then waits on it.
  await $.session.state({ status: 'waiting', waitingFor: 'dialog open' })
  await clock.advance(SETTLE + 60_000)
  expect(v.log()).toEqual(['In session Read along, Claude has reached a limit.'])
})

for (const [chimeSound, heard] of [['ripple', ['down']], ['off', []], ['auto', []]] as const) {
  test(`a stop with the chime on ${chimeSound} and nothing said: ${heard.length === 0 ? 'nothing' : 'the falling sound, not the chime'}`, { ...SLOW, options: { chimeSound } }, async ($, on) => {
    const clock = mock.clock(on)
    const v = voice(on, clock, { sessions: 2 })
    await stops($, 'server_error', { answer: 'The first half.' })
    await clock.advance(60_000)
    expect([v.log(), v.toasts]).toEqual([[...heard], []])
  })
}

test('stops that follow each other are told once, until Claude answers or a long turn of the person\'s ends so', { ...SLOW, options: { chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  const toldAfter = async (...ended: Parameters<typeof stops>[2][]) => {
    const before = v.log().length
    for (const end of ended) await stops($, 'rate_limit', end)
    await clock.advance(5000)
    return v.log().slice(before)
  }
  expect(await toldAfter({}, {}, { ms: 3_600_000 })).toEqual(['down'])
  await $.prompt.submit({ text: 'Try again', origin: { kind: 'composer' }, wait: false })
  expect(await toldAfter({})).toEqual([])
  await $.prompt.submit({ text: 'Try again', origin: { kind: 'composer' }, wait: false })
  expect(await toldAfter({ ms: 90_000 }, { ms: 90_000 })).toEqual(['down'])
  await answers($)
  expect(await toldAfter({})).toEqual(['ripple', 'down'])
})

test('a stop of the person\'s own, or of a helper agent, is not told', { ...SLOW, options: { autoRead: true, alertMode: 'on' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  await $.turn.complete({ answer: '', reason: 'aborted', durationMs: 90_000, isAborted: true, turnId: 't' })
  await $.classic.StopFailure({ error: 'server_error', agent_id: 'a1', agent_type: 'general-purpose' })
  await $.turn.complete({ answer: '', reason: 'error', durationMs: 90_000, isAborted: false, turnId: 'u', agentId: 'a1' })
  await clock.advance(60_000)
  expect([v.log(), v.routes]).toEqual([[], []])
})

test('while another session is read a stop is told by its sound; while a microphone records it waits, and is dropped once Claude works again', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  v.heard = 'another-session'
  await stops($, 'rate_limit')
  await clock.advance(60_000)
  expect([v.log(), v.heard]).toEqual([['down'], 'another-session'])
  v.heard = null
  await answers($)
  v.isMicOn = true
  await stops($, 'rate_limit')
  await clock.advance(20_000)
  await $.session.state(BUSY)
  v.isMicOn = false
  await clock.advance(60_000)
  expect(v.log()).toEqual(['down'])
})

test('the line Claude Code writes of an error is no reply: no button, and never the last answer', { ...SLOW, options: { chimeSound: 'off' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  const first = await $.ui.mount(REPLY)
  const own = 'Please sign in again to go on.'
  const drawn = (text: string) => ({ ...REPLY, requestId: `line-${text.length}`, props: { text, isFirstOfReply: true } })
  const lines = [await $.ui.mount(drawn(LINE)), await $.ui.mount(drawn("You've hit your session limit · resets 3:45pm")), await $.ui.mount(drawn(own))]
  // One that begins like any reply is known once the event gives it.
  await $.classic.StopFailure({ error: 'authentication_failed', last_assistant_message: own })
  await lines[2]?.unmount()
  lines[2] = await $.ui.mount(drawn(own))
  for (const line of lines) expect(await line.find({ key: 'read' })).toBeUndefined()
  const panel = await $.ui.mount({ plugin: 'readalong', component: 'Pane', requestId: 'readalong', props: { title: 'readalong', isFocused: true, bodyColumns: 100, placement: 'inline', scroll: { offset: 0, bodyRows: 40 }, view: {} }, surface: 'terminal' } as const)
  await panel.press({ key: 'panel:read' })
  await clock.advance(7000)
  expect(v.log()).toEqual(['One is read.', 'Two is read.', 'Three is read.'])
  for (const ui of [first, ...lines, panel]) await ui.unmount()
})

// An answer that auto-read could not read ------------------------------------------------------

const AUTO = { ...SLOW, options: { autoRead: true } }
const HEARD = 'This answer is ready, and not read: another session is being read aloud'
const MIC = 'This answer is ready, and not read: a program is using your microphone'
const MIC_KEPT = 'Not read: a program keeps using your microphone. To hear answers all the same, turn off "Pause for the microphone" in readalong\'s settings'
const HOUR = 60 * 60_000

test('an answer that ends while another session is read is told of once the voice is free, by its session, and once', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { sessions: 2 })
  v.heard = 'another-session'
  await answers($)
  await clock.advance(60_000)
  expect([v.log(), v.toasts, v.heard]).toEqual([['rise'], [HEARD], 'another-session'])
  v.heard = null
  await clock.advance(7000)
  expect(v.log()).toEqual(['rise', 'In session Read along, the answer is ready.'])
  await clock.advance(2 * AGAIN)
  expect([v.log().length, v.heard, v.toasts]).toEqual([2, null, [HEARD]])
})

test('one that ends while a microphone records says so on screen at once, makes no sound, and is told of after', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  v.isMicOn = true
  await answers($)
  await clock.advance(20_000)
  expect([v.log(), v.toasts]).toEqual([[], [MIC]])
  v.isMicOn = false
  await clock.advance(6000)
  // The microphone again, before the end: it is told of once more.
  v.micStarts()
  await clock.advance(20_000)
  v.isMicOn = false
  await clock.advance(7000)
  expect(v.log()).toEqual(['The answer is ready. [mic]', 'The answer is ready.'])
})

/** What makes an answer that waits to be told of no longer wait, each with what is heard for it. */
const DROPS: ReadonlyArray<readonly [string, ($: Engine, clock: MockClock) => Promise<unknown>, string[]]> = [
  ['a message is sent', $ => send($, 'Go on'), []],
  ['the conversation is cleared', $ => $.classic.SessionStart({ source: 'clear' }), []],
  ['the session ends', $ => $.session.end({ reason: 'other', sessionId: 's', resume: { id: 's' } }), []],
  ['an hour has passed', (_, clock) => clock.advance(HOUR), []],
  ['a newer answer has come, with nothing to read', $ => answers($, '```\nls\n```'), ['rise']],
  ['it is played', async ($, clock) => {
    const ui = await $.ui.mount({ ...REPLY, props: { text: 'It is done.', isFirstOfReply: true } })
    await ui.press({ key: 'read' })
    await clock.advance(3000)
    await ui.unmount()
  }, ['It is done.']],
  ['stop is pressed, on another reply', async ($, clock) => {
    const ui = await $.ui.mount(REPLY)
    await ui.press({ key: 'read' })
    await clock.advance(500)
    await ui.press({ key: 'stop' })
    await ui.unmount()
  }, ['One is read. [stopped]']],
]
for (const [what, drop, heard] of DROPS) {
  test(`an answer not read is not told of once ${what}`, AUTO, async ($, on) => {
    const clock = mock.clock(on)
    const v = voice(on, clock)
    v.isMicOn = true
    await answers($)
    await clock.advance(10_000)
    await drop($, clock)
    v.isMicOn = false
    v.heard = null
    await clock.advance(60_000)
    expect(v.log().filter(name => name !== 'rise' || heard.includes(name))).toEqual(heard)
  })
}

test('a message sent while the answer is told of cuts it off', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  v.heard = 'another-session'
  await answers($)
  await clock.advance(1000)
  v.heard = null
  await clock.advance(5000)
  await send($, 'Go on')
  await $.session.state(BUSY)
  await clock.advance(0)
  expect([v.log(), v.heard]).toEqual([['rise', 'The answer is ready. [stopped]'], null])
})

test('only the newest answer is told of; a turn with no words after it leaves it be, and a prompt takes its place', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  const waits = async (...then: Array<() => Promise<unknown>>) => {
    const before = v.log().length
    v.heard = 'another-session'
    await answers($)
    await clock.advance(1000)
    for (const act of then) await act()
    await clock.advance(20_000)
    v.heard = null
    await clock.advance(20_000)
    return v.log().slice(before).filter(name => name !== 'rise')
  }
  expect(await waits(() => answers($, 'It is tested.'))).toEqual(['The answer is ready.'])
  expect(await waits(() => $.session.state(BUSY), () => answers($, 'No response requested.'))).toEqual(['The answer is ready.'])
  expect(await waits(() => $.session.state(BUSY), () => prompt($))).toEqual(['Claude is waiting for your OK to run git.'])
})

test('a microphone still in use at a second answer in a row is taken for a program that always listens, which is said once', AUTO, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  const turn = async (isDictated: boolean) => {
    await send($, 'Go on')
    if (isDictated) v.isMicOn = false
    await $.turn.start({ text: 'Go on', turnId: 't' })
    await clock.advance(1000)
    v.isMicOn = true
    await answers($)
    await clock.advance(1000)
  }
  // Used to dictate each message, it was free in between: that says nothing of a program.
  for (const isDictated of [true, true, true]) await turn(isDictated)
  expect(v.toasts).toEqual([MIC, MIC, MIC])
  for (const isDictated of [false, false]) await turn(isDictated)
  expect(v.toasts.slice(3)).toEqual([MIC_KEPT, MIC])
  expect(v.log()).toEqual([])
})

// A question an answer ends with ----------------------------------------------------------------

const DONE = 'The three old files are not used any more.'
test('with the alert on and auto-read off, a question an answer ends with is asked aloud in the chime\'s place, once', { ...SLOW, options: { alertMode: 'on', chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { sessions: 2 })
  await answers($, `${DONE} Shall I delete them?`)
  await clock.advance(SETTLE + 4000)
  expect(v.log()).toEqual(['In session Read along, Claude asks:', 'Shall I delete them?'])
  await clock.advance(2 * AGAIN)
  expect([v.log().length, v.heard]).toEqual([2, null])
  await answers($, `${DONE} Does that help?`)
  await clock.advance(5000)
  expect(v.log().slice(2)).toEqual(['ripple'])
  // Answered at once, it is not asked.
  await answers($, `${DONE} Shall I delete them?`)
  await send($, 'Yes')
  await $.session.state(BUSY)
  await clock.advance(60_000)
  expect(v.log().length).toBe(3)
  // Over another session's reading it rings, as a prompt does.
  v.heard = 'another-session'
  await answers($, `${DONE} Shall I delete them?`)
  await clock.advance(SETTLE)
  expect(v.log().slice(3)).toEqual(['ripple'])
})

test('a question an answer ends with has the chime alone where the alert is off, and neither where the answer is being read', { ...SLOW, options: { chimeSound: 'ripple' } }, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  const text = `${DONE} Shall I delete them?`
  await answers($, text)
  await clock.advance(5000)
  expect(v.log()).toEqual(['ripple'])
  const ui = await $.ui.mount({ ...REPLY, props: { text, isFirstOfReply: true } })
  for (const key of ['settings', 'advanced:toggle', 'alert:On', 'read']) await ui.press({ key })
  await answers($, text)
  await clock.advance(8000)
  expect(v.log().slice(1)).toEqual([DONE, 'Shall I delete them?'])
  await ui.unmount()
})

test('a question asks for a decision only where it plainly does', () => {
  const asked = [
    'Shall I delete it?', 'Should I commit this?', 'Should we keep the old name?', 'Do you want me to push the branch?', 'Would you like me to update the tests too?',
    'Want me to fix that as well?', 'Which one do you prefer?', 'Which of these should I use?', 'Which database should I use?', 'OK to run the migration?', 'Is it okay if I drop the table?',
    'Is that OK?', 'May I go ahead?', 'Can I remove the flag?', 'Do you want to keep the cache?', 'Would you prefer tabs or spaces?', 'How should I name the file?', 'How would you like to proceed?',
    'Proceed with the deletion?', 'Are you happy with this plan?', 'Before I go on, should I back up the folder?', 'One question: shall I delete it?', 'I can fix it now, or should I wait?',
    '**Should I delete `old.ts`?**', 'Should I use the word "draft" in the title?', 'Should I rename config.ts or\nkeep it?',
  ]
  const passed = [
    'Anything else?', 'Is there anything else I can help you with?', 'Would you like me to help with anything else?', 'Let me know if I should delete it.', 'Does that help?', 'Does this make sense?',
    'What would you like me to do next?', 'What should I do next?', 'Would you like me to explain any of this further?', 'Want me to walk you through it?', 'Any questions?', 'Why does it fail?',
    'How can I help?', 'What do you think?', 'Did it work?', 'Do you know why I should care?', 'Shall I delete it? Tell me tomorrow.', 'Shall I delete it',
    'The dialog asks "Shall I delete it?"', 'The dialog asks: “Shall I delete it?”', 'The prompt is `Shall I delete it?`', "The label reads 'Shall I delete it?'",
    `Should I ${'really '.repeat(20)}delete it?`, 'Should I use sk-ant-api03-abcdef0123456789 here?',
    '- Should I delete it?', '2. Should I delete it?', '> Should I delete it?', '## Should I delete it?', '| Should I delete it? |', '    Should I delete it?',
  ]
  for (const question of asked) expect([question, questionIn(`${DONE}\n\nThe build passes now. ${question}`)]).toEqual([question, question.replace('\n', ' ')])
  for (const text of passed) expect([text, questionIn(`${DONE}\n\n${text}`)]).toEqual([text, undefined])
  // In a block of code, closed or not, with a blank line before it or after the last word.
  for (const code of ['```sh\necho hi\n\nShall I delete it?\n```', '```sh\necho hi\n\nShall I delete it?', 'Shall I run this?\n```sh\nls\n```'])
    expect([code, questionIn(`${DONE}\n\n${code}`)]).toEqual([code, undefined])
  // The question after a block of code is Claude's own. In another language it is not looked for.
  expect(questionIn('Run this:\n\n```sh\nls\n```\n\nShall I delete it?')).toBe('Shall I delete it?')
  expect(questionIn('Les trois anciens fichiers ne sont plus utilisés dans le projet. OK to delete?')).toBeUndefined()
})
