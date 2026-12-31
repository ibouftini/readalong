import { expect, mock, test } from 'claude-code/testing'
import type { MockClock, TestBody } from 'claude-code/testing'

// Each act waits for the work it started to settle, so a test takes seconds.
const SLOW = { timeoutMs: 30_000 }
const ON = { ...SLOW, options: { alert: true } }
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

test('while another session is read it waits for the voice, and never talks over it', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock)
  v.heard = 'another-session'
  await prompt($)
  await clock.advance(SETTLE + 60_000)
  expect(v.log()).toEqual([])
  expect(v.heard).toBe('another-session')
  v.heard = null
  await clock.advance(7000)
  expect(v.log()).toEqual(['Claude is waiting for your OK to run git.'])
})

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

test('with the microphone ignored, it is said all the same', { ...SLOW, options: { alert: true, micPause: false } }, async ($, on) => {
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

test('with auto-read on and the alert off, a prompt makes no sound', { ...SLOW, options: { autoRead: true } }, async ($, on) => {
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

test('with the voice not installed: silence, no toast, and no offer to install it', ON, async ($, on) => {
  const clock = mock.clock(on)
  const v = voice(on, clock, { isInstalled: false })
  const ui = await $.ui.mount(REPLY)
  await prompt($)
  await clock.advance(2 * AGAIN)
  expect(v.log()).toEqual([])
  expect(v.toasts).toEqual([])
  expect(v.ran).toEqual([])
  expect(await ui.find({ key: 'install' })).toBeUndefined()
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
  expect(v.log()).toEqual(['In Read_along, Claude is waiting for your OK to run git.'])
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
