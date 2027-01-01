// What the reader is doing, held in session state so every reply draws its controls from it.

/** Starting the speech server, waiting for a sentence's audio, playing it, or holding still. */
export type Phase = 'starting' | 'loading' | 'playing' | 'paused'

/**
 * The reply block being read: its id, a mark of its text, the sentence reached and how many there
 * are, and the word of that sentence being said: its index among the sentence's spoken words, null
 * while none is timed (nothing playing, or a server that gives no word timings).
 */
export type Player = {
  id: string
  mark: string
  index: number
  count: number
  phase: Phase
  word: number | null
  /** Where the voice is thought to be in a sentence whose words are not timed, by how long its sound is: a word, as above. Nothing is lit by it. */
  guess?: number | null
  /** Whether the server has timed the words of a sentence of this reading. */
  isTimed: boolean
} | null

/**
 * The install of the voice, offered under a reply, by its block id, or in the /readalong panel, by the panel's: offered, running (its step,
 * and how far along it is in percent where that is known), or stopped, with why. `withModel`
 * false installs the service alone, for a speech server of the user's own.
 */
export type Setup = {
  id: string
  phase: 'offer' | 'installing' | 'failed'
  /** What it is doing; or, stopped, the name of the problem in hooks/problems.ts. */
  text: string
  percent: number | null
  /** Megabytes downloaded and in all, while a download reports them. */
  mb: { done: number; total: number } | null
  /** Which step of the install runs, from 1, and how many there are. */
  step: number
  steps: number
  /** Seconds since the install started. */
  seconds: number
  withModel: boolean
  /** Whether it stopped because nothing played on this computer would be heard: it can go on all the same. */
  isSilent: boolean
  /** Whether the reply it was offered under is read once the voice is ready. */
  isReadAfter: boolean
} | null

/**
 * A reply not read without asking because readalong has no voice for its language: its block id,
 * the language it looks to be in, and whether it has sentences in a language that is read.
 */
export type Notice = { id: string; language: string; hasRest: boolean } | null

/**
 * What went wrong, shown in a box under a reply, by its block id, or in the /readalong panel, by the
 * panel's; '' shows under the reply whose menu is open. Its name in hooks/problems.ts, null for a report asked of
 * nothing in particular; and the report to paste, once asked for.
 */
export type Trouble = { id: string; name: string | null; report: string | null } | null

/** The answer that finished last: its block id, as drawn, and its text. */
export type LastReply = { id: string; text: string } | null

/** The voice as /readalong last saw it: running (since when, in seconds since the epoch, for how many sessions), or not. */
export type Service = {
  state: 'running' | 'stopped' | 'not-installed' | 'other'
  since: number
  sessions: number
  port: number
  home: string
} | null

/**
 * What is in force of the settings a person picks in the gear menu, the /readalong panel or the
 * player: each as last picked, or as configured where none was. Spelled out here, as this file may
 * import nothing; hooks/picks.ts has a line for each.
 */
export type Now = {
  speed: number
  voice: string
  /** How the sentence being read is marked. */
  highlight: 'marker' | 'underline' | 'off'
  /** A colour's name or `#RRGGBB`. */
  highlightColor: string
  follow: 'sentence' | 'word'
  /** How the text not read yet is drawn. */
  unread: 'dim' | 'plain'
  autoRead: boolean
  /** With `autoRead`, whether what Claude writes in the middle of its work is read too. */
  readUpdates: boolean
  /** Whether a permission prompt or a question that opens is said aloud. */
  alert: boolean
  chime: 'rise' | 'ripple' | 'chord' | 'off'
  micPause: boolean
  cues: boolean
  /** Whether play and pause come first in the player, before the previous sentence. */
  playFirst: boolean
  /** How a long reply is shown while read. Kept as last switched, in the player or a terminal's settings: no `/config` value stands behind it. */
  view: 'window' | 'whole'
}

declare module 'claude-code' {
  interface PluginState {
    'readalong': {
      /** The reply being read aloud; null while silent. */
      player: Player
      /** The settings picked in the menu, the panel or the player; one not picked is as configured. */
      picked: Partial<Now>
      /** Whether the /readalong panel was opened to type a colour's code, so that field is brought into view. */
      codeAsked: boolean
      /** The loading spinner's frame, advanced while a sentence is being synthesised. */
      frame: number
      /** Whether the Advanced settings are unfolded, in the menu and the panel alike. */
      advanced: boolean
      /** The reply whose settings menu is open, by its block id; null while none is. */
      menu: string | null
      /** The install of the voice, offered or running under a reply; null while none is. */
      setup: Setup
      /** A reply not read because readalong has no voice for its language, by its block id, and the language it looks to be in. */
      notice: Notice
      /** What went wrong last, until it is closed or something is heard. */
      trouble: Trouble
      /** The answer that finished last in this session, for /readalong to read: its block id and text. */
      lastReply: LastReply
      /** What the voice was doing when /readalong last looked; null before it has. */
      service: Service
    }
  }
}
