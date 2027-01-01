import { atom, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { cannotCall, lookAtMic, noteAsk, noteEnd, noteFailure, noteMessage, noteQuestion, noteRead, noteStart, noteState, questionIn, withdraw } from './alert'
import { beginAgain, isEngineLine, noteFinished, unreadLanguage, voiceOf, whyUnread } from './answers'
import { redrawInstall } from './install'
import { playOrPause, tellOfShortcut } from './keys'
import { nameToSay, sayOpen } from './naming'
import { drawPanel, openPanel, PANEL } from './panel'
import { restorePicks, settingNow } from './picks'
import { chimeReady, isOpen, makeName, noteNewest, reset, start, stop } from './reader'
import { drawReply } from './reply'
import { ensureUp, sayClosed, warmUp } from './service'
import { settingsFrom } from './state'
import type { Settings } from './state'
import { markOf, parse } from './text'
import { afterUpdate, beginTurn, dropUpdates, followStep, hearUpdate, moveOn } from './updates'

// The engine reads each file's state values off its source, so each file names its own.
const menuFor = atom({ plugin: 'readalong', key: 'menu' } as const, null)
const advancedState = atom({ plugin: 'readalong', key: 'advanced' } as const, false)
const noticeState = atom({ plugin: 'readalong', key: 'notice' } as const, null)
const troubleState = atom({ plugin: 'readalong', key: 'trouble' } as const, null)

/**
 * What a session's state holds as it begins, or begins again: the settings as last picked, each
 * unless its configured value changed since, and nothing of a reading, a menu or a notice.
 */
async function renew($: EngineInterface, s: Settings) {
  await reset($)
  await restorePicks($, s)
  await update($, menuFor, () => null)
  await update($, advancedState, () => false)
  await update($, noticeState, () => null)
  await update($, troubleState, () => null)
  // An install that was running ends with the module that ran it, and goes on otherwise.
  await redrawInstall($)
}

export const register: Register = (on, options) => {
  const s = settingsFrom(options)

  let beat: { cancel: () => void } | undefined

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    // Start the voice now, in the background, so the first press finds it ready; then say this
    // session is open, and keep saying so every 30 seconds.
    void warmUp($, s)
      .catch(() => undefined)
      .then(() => sayOpen($))
    beat?.cancel()
    beat = $.clock.every(30_000, () => void sayOpen($))
    void $.command
      .register({
        name: PANEL,
        description: 'Read the last reply aloud, and change the voice and the highlight, by keyboard',
        // Typed while Claude works, it opens then, not once the turn has ended.
        immediate: true,
      })
      .catch(() => undefined)
    await renew($, s)
    return started
  })

  // /clear, /resume and /branch end the session and empty its state, and start none: without this,
  // the speed, the voice and every other pick would go back to the configured ones, and the voice
  // would take this session for closed.
  on('classic.SessionStart', { source: ['clear', 'resume', 'fork'] }, async ($, e, next) => {
    // The last answer goes with the conversation it was in.
    beginAgain(e.source === 'clear')
    beat?.cancel()
    beat = $.clock.every(30_000, () => void sayOpen($))
    void sayOpen($)
    await renew($, s)
    return next(e)
  })

  // With auto-read or the chime on, the voice, which plays both, is made ready while the model
  // works, so it is heard as soon as the answer ends: a voice stopped by its idle timer takes
  // seconds to start, which a turn nearly always outlasts. Nothing when the voice is up, but a look at it.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      noteStart()
      beginTurn(e.turnId, update => hearUpdate($, s, update))
    }
    const started = await next(e)
    if (e.agentId === undefined) {
      void Promise.all([settingNow($, s, 'autoRead'), settingNow($, s, 'chime')])
        .then(async ([isRead, chime]) => {
          const isUp = (isRead || chime !== 'off') && (await ensureUp($, s)) === null
          // The name too, for an answer read next: the voice keeps it, so it is made while Claude works.
          if (isUp && isRead) await makeName($, s, nameToSay($, { always: true }))
          if (isUp) await lookAtMic($, s)
        })
        .catch(() => undefined)
    }
    return started
  })

  // With auto-read on All, what the model writes before a tool call is read too, as the call
  // begins. Each piece is passed on first, as it came: listening never holds up what Claude writes.
  on('turn.step', async function* ($, e, next) {
    const take = e.agentId === undefined ? followStep(e.turnId) : undefined
    for await (const chunk of next(e)) {
      yield chunk
      take?.(chunk)
    }
  })

  // Auto-read: when the model has answered, read the answer at once, in the block it is drawn in;
  // one not drawn yet in its final form is read all the same, and its block shows the player
  // once drawn. With auto-read off, the chime alone says that the answer is ready; with it on too,
  // of one that cannot be read: only code or tables, or in a language with no voice. Claude Code's
  // own line for a turn that ended with no words, as after a background task, is no answer.
  on('turn.complete', async ($, e, next) => {
    const ended = await next(e)
    if (e.agentId === undefined) dropUpdates()
    if (e.agentId !== undefined || e.reason === 'aborted') return ended
    // A turn that ended on an error is told, never taken for an answer; what was written of one is not read.
    noteEnd($, s, e.reason === 'answer' ? undefined : { isRefused: e.reason === 'refusal', isCut: e.answer.trim() !== '', ms: e.durationMs })
    if (e.reason !== 'answer' || e.answer.trim() === '' || isEngineLine(e.answer)) return ended
    noteNewest()
    const mark = markOf(e.answer)
    const id = await noteFinished($, e.answer)
    const now = await restorePicks($, s)
    const chime = () =>
      void chimeReady($, s, mark)
        .then(problem => cannotCall($, s, problem, id))
        .catch(() => undefined)
    if (!now.autoRead) {
      // With the alert on, a question it ends with is asked aloud instead, unless it is being read by hand.
      const question = now.alert && !isOpen(mark) ? questionIn(e.answer) : undefined
      if (question === undefined) chime()
      else noteQuestion($, s, question)
      return ended
    }
    // An answer in a language readalong has no voice for is not read with another's.
    const language = await unreadLanguage($, s, e.answer)
    if (language !== null) {
      $.ui.toast(`Not read aloud: this answer looks ${language.name}, and ${await whyUnread($, s)}`)
      chime()
      return ended
    }
    const speech = parse(e.answer, await voiceOf($, s), now.cues).sentences
    if (speech.length === 0) chime()
    else {
      // The chime picked first, unless it is off (assets/chimes holds them). While another answer
      // is being read, here or in another session, this one gives way: only its chime is heard, and
      // that it is ready once the other session's ends (alert.ts).
      // Not awaited: starting the voice can take seconds, which the turn's end should not wait for.
      void afterUpdate($, e.answer)
        .then(async isDue => (isDue ? noteRead($, s, mark, await start($, s, id, mark, speech, now.speed, now.voice, { chime: now.chime, yields: true })) : undefined))
        .catch(() => undefined)
    }
    return ended
  })

  on('session.end', async ($, e, next) => {
    beat?.cancel()
    // All at once: the session's end allows little time.
    await Promise.all([stop($).catch(() => undefined), withdraw($).catch(() => undefined), sayClosed($).catch(() => undefined)])
    return next(e)
  })

  // Claude waits for the person, or no longer does: a prompt that opens is called out
  // (alert.ts), whoever's call it is about, a subagent's too, as the person is waited for all the
  // same. Both only noted, so neither the prompt nor its answer is held up.
  on('session.state', ($, e, next) => {
    noteState($, s, e)
    return next(e)
  })
  on('classic.PermissionRequest', async ($, e, next) => {
    const forget = noteAsk({ tool: e.tool_name, input: e.tool_input })
    const answered = await next(e)
    // Settled by a hook of the person's own: it is not asked.
    if (answered?.decision !== undefined) forget()
    return answered
  })

  // Why a turn ended on an error, which `turn.complete` does not say: a helper's comes too, by its agent's id.
  on('classic.StopFailure', ($, e, next) => {
    if (e.agent_id === undefined) noteFailure(e.error, e.last_assistant_message)
    return next(e)
  })

  // /readalong: the panel, which takes the keyboard. In a terminal it is the way to read and to
  // change the settings without a mouse: the buttons under a reply are clicked, and the terminal
  // reports clicks only in its fullscreen layout.
  //
  // Where it shows is Claude Code's choice, made from its layout, which it picks as a session
  // starts: in the fullscreen layout, beside the conversation from 110 columns, else above the
  // prompt; in the classic layout, above the prompt, and clicks never reach it. The panel says
  // which, so the person knows why, and how to have the same layout in every session.
  on('command.run', { command: PANEL }, async ($, e) => {
    // The classic layout's panel holds three more rows: the lines that say clicks do not work there.
    const opened = await openPanel($, e.presentation.isFullscreen ? 24 : 27, false)
    return opened?.isPlaced === false ? { text: `readalong: the panel could not open (${opened.reason})` } : {}
  })

  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e) =>
    drawPanel($, s, $.ui.resolve(e), e.surface, e.surface === 'terminal' ? e.viewport?.isFullscreen : true),
  )

  // A message sent by the person, typed or from Remote Control, ends this session's reading, as
  // speaking does (the service stops a reading when a microphone starts recording): they have
  // moved on. A notification, another session's message or a schedule is not theirs, and leaves
  // it be. Not awaited, so the message is never held up.
  // The /readalong panel closes too: it is a dialog, and they have left it. Opening the panel
  // again is not moving on: it keeps the reading, and the panel open.
  on('prompt.submit', async ($, e, next) => {
    const isPerson = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    // Before the stop below, as it asks whether a reply is being read.
    if (isPerson) void tellOfShortcut($, e.text.trim().toLowerCase()).catch(() => undefined)
    const isPanel = /^\/readalong\b/.test(e.text.trim())
    if (isPerson && !isPanel) {
      noteMessage()
      void moveOn($).catch(() => undefined)
      void $.ui.close({ id: PANEL }).catch(() => undefined)
    }
    return next(e)
  })

  // The shortcut, in a terminal (keys.ts), wherever the keyboard is: the prompt, this panel or
  // another plugin's. Most terminals send ctrl+space as ctrl+` is sent, and it comes as that; `ctrl`
  // is asked for here, so a space typed never waits for this. One the person has bound is theirs.
  on('ui.key', { key: ['space', '`'], ctrl: true, plugin: '*' }, async ($, e, next) => (e.action === undefined && (await playOrPause($, s)) ? {} : next(e)))
  on('ui.key', { key: 'ctrl+x l', plugin: '*' }, async ($, e, next) => ((await playOrPause($, s)) ? {} : next(e)))

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const drawn = await next(e)
    // A summary, or Claude Code's own line for a prompt a hook dropped, is not a reply: it gets no
    // button, and is never "the last answer".
    if (e.props.isSummary || drawn === null || drawn === undefined || isEngineLine(e.props.text)) return drawn
    return drawReply($, s, e, drawn)
  })
}
