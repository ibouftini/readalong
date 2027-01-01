// A reply's Markdown, cut into the blocks it draws as and the sentences it is read in.
//
// Each sentence keeps where it lies (its block, and its offsets in that block's plain text), so
// the sentence being read can be highlighted where it stands. Code blocks, tables, rules and
// display maths are kept as blocks to draw but have no sentences, so they are never read; the
// sentence before one says what is left out, "3 lines of Python", unless the settings say not to.
// Each sentence also keeps the language it is read in, told in language.ts; what it says is
// made easy to say in that language in speech.ts, its equations and code names in English.

import { clausesIn, isSpoken, labelIn, labelledIn, languageOf, LONE_GREEK, QUOTED, spokenIn, UNREAD } from './language'
import type { Spoken } from './language'
import { codeIn, hold, isFileLike, KEY_SIGNS, markSecrets, nameGreek, say, sayable, sayCode, sayOptions, shielded, twinsOf, withoutMaths } from './speech'
import type { CodeIn, Twins } from './speech'
import { MONTH_AFTER_DAY, WORDS } from './words'

export { sayable }

export type Style = {
  isBold?: true
  isItalic?: true
  isCode?: true
  isStruck?: true
  isLink?: true
}

/** A stretch of a block's plain text in one style; a silent run (a URL, an image) is drawn, not read. */
export type Run = { text: string; style: Style; isSilent?: true }

export type Block = {
  /** `text` blocks are read; `silent` ones (code, tables, rules, maths) are only drawn. */
  kind: 'text' | 'silent'
  /** The block's first line in the reply, and the line after its last. */
  from: number
  to: number
  /** Spaces before the block's first line: a nested list item's depth. */
  indent: number
  /** What the reply draws before the text: `• `, `2. `, `☐ `, or nothing. */
  marker: string
  isHeading: boolean
  isQuote: boolean
  runs: Run[]
  /** What a silent block holds, how many lines or rows of it, and what its code is, where its first line tells; undefined for a rule, which is only a line. */
  skipped?: { what: 'code' | 'table' | 'formula'; count: number; code?: CodeIn | undefined }
}

/** One unit of reading: a sentence, or a clause of a long one. */
export type Sentence = {
  block: number
  /** Offsets in the block's plain text (its runs joined). */
  start: number
  end: number
  /** What is sent to the speech server. */
  speech: string
  /** The same as the reply shows it, for a person to read: what is sent may be spelled for the voice alone, "Uze". */
  shown: string
  /** The language it is read in, which picks the voice and how the words are pronounced. */
  language: Spoken
  /** The words of `speech` said in English in a sentence of another language: [from, to) pairs among them. */
  english: Array<[number, number]>
}

export type Reading = { lines: string[]; blocks: Block[]; sentences: Sentence[] }

/** Above this many characters a sentence is cut at a clause, so its audio comes sooner. */
const LONGEST = 160
/** The same for a reply's first sentence, which is waited for in silence. */
const LONGEST_FIRST = 80
/** Fewest characters in each of its two pieces: two seconds of speech or so, the time it takes to make the next one. */
const FEWEST_FIRST = 30

const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+#-]*)/
const MATH = /^\s*\$\$/
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/
const QUOTE = /^\s{0,3}>\s?/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

/** The replies cut last, by their text and language: a reply is drawn again at every word read. */
const cut = new Map<string, Reading>()
const CUT_KEPT = 40

/**
 * A reply cut into blocks and sentences. Each sentence is read in the language it is written
 * in: the reply's to begin with, where readalong reads it, then the language of the sentence
 * before, until a sentence is clearly in another.
 *
 * For a speech server of the user's `own`, which reads in the one voice they named, every
 * sentence is English and nothing is left out, as before readalong read other languages.
 *
 * With `saysSkips`, what is drawn and not read is said to be there: a code block or a table by
 * the sentence before it, an address by "link", and a list item by its number or its box. The
 * sentences are the same without; only what they say changes.
 */
export function parse(markdown: string, voice: 'readalong' | 'own' = 'readalong', saysSkips = false): Reading {
  const key = `${voice} ${saysSkips}\n${markdown}`
  const kept = cut.get(key)
  if (kept !== undefined) return kept
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  parseLines(lines, 0, false, blocks)
  const sentences: Sentence[] = []
  const reply = languageOf(markdown).code
  const before: Spoken = isSpoken(reply) ? reply : 'en'
  // The languages read so far in this reply: of two a sentence could be in, the one already heard.
  const told: Told = { before, seen: new Set<Spoken>([before]) }
  const twins = twinsOf(markdown)
  // What comes before the first sentence is said by it, for want of one before.
  const opening: Block[] = []
  blocks.forEach((block, index) => {
    if (block.kind === 'silent') {
      const last = sentences.pop()
      if (last !== undefined) sentences.push(saysSkips ? followedBy(last, cueOf(block, last.language)) : last)
      else opening.push(block)
      return
    }
    const [first, ...rest] = sentencesOf(onOneLine(block), index, sentences.length === 0, twins, saysSkips, voice === 'own' ? undefined : told)
    if (first === undefined) return
    const cues = [...opening.splice(0).map(b => cueOf(b, first.language)), markerCue(block.marker, first.language)]
    sentences.push(saysSkips ? ledBy(first, cues) : first, ...rest)
  })
  const reading = { lines, blocks, sentences }
  if (cut.size >= CUT_KEPT) cut.delete(cut.keys().next().value ?? '')
  cut.set(key, reading)
  return reading
}

/** A block as it is said: its line breaks, which are drawn, read as the spaces between words they are. No offset changes. */
function onOneLine(block: Block): Block {
  if (!block.runs.some(run => run.text.includes('\n'))) return block
  return { ...block, runs: block.runs.map(run => ({ ...run, text: run.text.replace(/\n/g, ' ') })) }
}

/** What is said for a block that is drawn and not read: "3 lines of Python.", "A command to run.", "Code, 3 lines."; nothing for a rule. */
function cueOf(block: Block, language: Spoken): string {
  if (block.skipped === undefined) return ''
  const { what, count, code } = block.skipped
  const w = WORDS[language]
  if (what === 'formula' || count === 0) return `${w.cues[what]}.`
  const [one, several] = what === 'code' ? [w.line, w.lines] : w.cues.row
  const counted = `${count} ${w.isPlural(String(count)) ? several : one}`
  if (code !== undefined && 'name' in code) return `${[counted, w.cues.in, code.name].filter(word => word !== '').join(' ')}.`
  if (code?.commands === 'one') return `${w.cues.run[0]}.`
  return `${code === undefined ? w.cues[what] : w.cues.run[1]}, ${counted}.`
}

/** What is said for a list item's marker: its number, and whether its box is ticked; nothing for a bullet. */
function markerCue(marker: string, language: Spoken): string {
  const { done, todo } = WORDS[language].cues
  const number = /^\d+/.exec(marker)
  return [number === null ? '' : `${number[0]}:`, marker.includes('☑') ? `${done}:` : marker.includes('☐') ? `${todo}:` : ''].filter(cue => cue !== '').join(' ')
}

/** A sentence that also says `cue`, after its own words. */
function followedBy(sentence: Sentence, cue: string): Sentence {
  if (cue === '') return sentence
  const isEnded = /[.!?…:;,।]["'”’»)\]]*$/u.test(sentence.speech)
  return { ...sentence, speech: `${sentence.speech}${isEnded ? '' : '.'} ${cue}` }
}

/** A sentence that says `cues` first; its English words are counted on from them. */
function ledBy(sentence: Sentence, cues: readonly string[]): Sentence {
  const said = cues.filter(cue => cue !== '').join(' ')
  if (said === '') return sentence
  const by = said.split(' ').length
  return { ...sentence, speech: `${said} ${sentence.speech}`, english: sentence.english.map(([from, to]) => [from + by, to + by]) }
}

/** Whether a table starts at line `i`: its header, then the rule under it. A line with bars alone is text, "|x| is the size of x". */
function isTable(lines: readonly string[], i: number): boolean {
  const line = lines[i] ?? ''
  const below = lines[i + 1]
  return line.includes('|') && below !== undefined && below.includes('|') && TABLE_RULE.test(below)
}

function startsBlock(lines: readonly string[], i: number): boolean {
  const line = lines[i] ?? ''
  return (
    line.trim() === '' ||
    FENCE.test(line) ||
    MATH.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    ITEM.test(line) ||
    QUOTE.test(line) ||
    isTable(lines, i)
  )
}

/** The line after the paragraph or list item that starts at `i`: its lazy continuation lines. */
function continued(lines: readonly string[], i: number): number {
  let j = i + 1
  while (j < lines.length && !startsBlock(lines, j)) j += 1
  return j
}

/** The first line at or after `from` that `test` accepts, or the end. */
function seek(lines: readonly string[], from: number, test: (line: string) => boolean): number {
  let j = from
  while (j < lines.length && !test(lines[j] ?? '')) j += 1
  return j
}

function parseLines(lines: readonly string[], offset: number, isQuote: boolean, out: Block[]) {
  const block = (kind: Block['kind'], from: number, to: number, text = '', extra: Partial<Block> = {}) =>
    out.push({
      kind,
      from: offset + from,
      to: offset + Math.min(to, lines.length),
      indent: 0,
      marker: '',
      isHeading: false,
      isQuote,
      runs: kind === 'text' ? inline(text) : [],
      ...extra,
    })
  const trimmed = (from: number, to: number) => lines.slice(from, to).map(l => l.trim())

  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const [, fence, mark = ''] = FENCE.exec(line) ?? []
    const heading = HEADING.exec(line)
    const item = ITEM.exec(line)
    if (line.trim() === '') {
      i += 1
    } else if (fence !== undefined) {
      const close = new RegExp(`^\\s*${fence.startsWith('`') ? '`' : '~'}{${fence.length},}\\s*$`)
      const j = seek(lines, i + 1, l => close.test(l))
      block('silent', i, j + 1, '', { skipped: { what: 'code', count: j - i - 1, code: codeIn(mark, lines.slice(i + 1, j)) } })
      i = j + 1
    } else if (MATH.test(line)) {
      // `$$ x $$` on one line, or a `$$` line, the formula, and a closing `$$`.
      const j = line.trim().slice(2).includes('$$') ? i : seek(lines, i + 1, l => l.includes('$$'))
      block('silent', i, j + 1, '', { skipped: { what: 'formula', count: 1 } })
      i = j + 1
    } else if (RULE.test(line)) {
      block('silent', i, i + 1)
      i += 1
    } else if (isTable(lines, i)) {
      const j = seek(lines, i, l => l.trim() === '' || !l.includes('|'))
      // Its header and the rule under it are not rows.
      block('silent', i, j, '', { skipped: { what: 'table', count: j - i - 2 } })
      i = j
    } else if (heading !== null) {
      block('text', i, i + 1, heading[1] ?? '', { isHeading: true })
      i += 1
    } else if (QUOTE.test(line)) {
      const j = seek(lines, i, l => !QUOTE.test(l))
      parseLines(lines.slice(i, j).map(l => l.replace(QUOTE, '')), offset + i, true, out)
      i = j
    } else if (item !== null) {
      const [, lead = '', bullet = '-', task, first = ''] = item
      const checkbox = task === undefined ? '' : task === ' ' ? '☐ ' : '☑ '
      const marker = (/\d/.test(bullet) ? `${bullet.slice(0, -1)}. ` : '• ') + checkbox
      const j = continued(lines, i)
      const text = [first, ...trimmed(i + 1, j)].join('\n')
      block('text', i, j, text, { marker, indent: lead.replace(/\t/g, '    ').length })
      i = j
    } else {
      const j = continued(lines, i)
      block('text', i, j, trimmed(i, j).join('\n'), { indent: line.length - line.trimStart().length })
      i = j
    }
  }
}

// One alternation, tried left to right at each position; named groups say which matched.
const INLINE = new RegExp(
  [
    String.raw`\\(?<escaped>[\\\x60*_{}\[\]()#+\-.!|~<>$])`,
    String.raw`(?<ticks>\x60+)(?<code>[^\x60]|[^\x60][\s\S]*?[^\x60])\k<ticks>(?!\x60)`,
    String.raw`!\[(?<alt>[^\]]*)\]\([^)]*\)`,
    String.raw`\[(?<label>[^\]]+)\]\([^)]*\)`,
    String.raw`<(?<autolink>https?:\/\/[^>\s]+)>`,
    String.raw`(?<url>https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]])`,
    String.raw`(?<stars>\*\*|__)(?=\S)(?<bold>[\s\S]*?\S)\k<stars>`,
    String.raw`~~(?=\S)(?<struck>[\s\S]*?\S)~~`,
    String.raw`\*(?=[^\s*])(?<em>[\s\S]*?[^\s*])\*`,
    String.raw`(?<![\p{L}\p{N}_])_(?=\S)(?<under>[\s\S]*?\S)_(?![\p{L}\p{N}_])`,
    String.raw`<\/?[A-Za-z][^>]*>`,
  ].join('|'),
  'gu',
)

/**
 * A block's inline Markdown as styled runs of plain text; whitespace collapsed outside code, a line
 * break kept as one, as replies show it. Its marks are looked for in `marked`, the source with its
 * formulas blanked, and the text is taken from the source: a formula is drawn as it is written.
 */
export function inline(source: string, style: Style = {}, marked = withoutMaths(source)): Run[] {
  const runs: Run[] = []
  const push = (text: string, runStyle: Style, isSilent = false) => {
    if (text === '') return
    runs.push(isSilent ? { text, style: runStyle, isSilent: true } : { text, style: runStyle })
  }
  const plain = (text: string) => push(text.replace(/\s+/g, space => (space.includes('\n') ? '\n' : ' ')), style)
  let last = 0
  for (const m of marked.matchAll(INLINE)) {
    const g = m.groups ?? {}
    const at = m.index ?? last
    /** A group of the match that begins `lead` characters into it, as the source has it. */
    const text = (group: string, lead: number) => source.slice(at + lead, at + lead + group.length)
    const styled = (group: string, lead: number, by: Style) => runs.push(...inline(text(group, lead), { ...style, ...by }, group))
    plain(source.slice(last, at))
    last = at + m[0].length
    if (g.escaped !== undefined) push(g.escaped, style)
    else if (g.code !== undefined) push(text(g.code, g.ticks!.length).replace(/\n/g, ' ').replace(/^ (.*) $/s, '$1'), { ...style, isCode: true })
    else if (g.alt !== undefined) push(text(g.alt, 2), style, true)
    else if (g.label !== undefined) styled(g.label, 1, { isLink: true })
    else if (g.autolink !== undefined) push(text(g.autolink, 1), { ...style, isLink: true }, true)
    else if (g.url !== undefined) push(text(g.url, 0), { ...style, isLink: true }, true)
    else if (g.bold !== undefined) styled(g.bold, 2, { isBold: true })
    else if (g.struck !== undefined) styled(g.struck, 2, { isStruck: true })
    else if (g.em !== undefined) styled(g.em, 1, { isItalic: true })
    else if (g.under !== undefined) styled(g.under, 1, { isItalic: true })
    // An HTML tag draws nothing and is not read.
  }
  plain(source.slice(last))
  return trimRuns(runs)
}

/** Drops the spaces the line joins and dropped tags leave at a block's two ends. */
function trimRuns(runs: Run[]): Run[] {
  const isBlank = (run: Run | undefined) => run !== undefined && !run.style.isCode && run.text.trim() === ''
  while (isBlank(runs[0])) runs.shift()
  while (isBlank(runs[runs.length - 1])) runs.pop()
  const first = runs[0]
  if (first !== undefined && !first.style.isCode) runs[0] = { ...first, text: first.text.trimStart() }
  const last = runs[runs.length - 1]
  if (last !== undefined && !last.style.isCode) runs[runs.length - 1] = { ...last, text: last.text.trimEnd() }
  return runs
}

/** Words a period follows without ending the sentence, lowercased and without their dots. */
const ABBREVIATIONS = new Set([
  'eg', 'ie', 'vs', 'cf', 'al', 'approx', 'fig', 'figs', 'eq', 'dr', 'mr', 'mrs', 'prof', 'jr', 'sr',
  'v', 'vol', 'pp', 'ca', 'resp', 'viz', 'ex', 'env', 'ej', 'aprox', 'bzw', 'ggf', 'zb', 'dh', 'vgl', 'ua', 'bijv', 'bv', 'dwz', 'oa',
  'incl', 'sra', 'srta', 'dra',
])

/** Words a period follows without ending the sentence where a number comes next: "Amendment No. 4", "Art. 5". */
const NUMBERED = new Set(['no', 'nos', 'nr', 'núm', 'art', 'arts', 'sec', 'ch', 'chap', 'cap', 'kap', 'cl', 'app', 'p', 'pág', 'pag', 'blz', 'par', 'para', 'abs', 'ziff'])
/** "No." as an answer, before a sentence that begins with a number: "No. 214 tests pass." */
const ANSWER = /^\s*["'“(]?No\.$/i
const COUNTED = /^\s*\d[\d.,]*\s+\p{L}/u
/** Those that are also plain words, where they end a sentence: "Open the app. 3 files changed." */
const PLAIN_WORD = /\s(?:an?|the|this|that|its|your|our|my|on)\s(?:app|cap|par)\.$/
/** German's abbreviations of two words, with a space after the first dot, and "S." before a page. */
const TWO_WORDS = /(?<![\p{L}.])(?:z\.\s?B|d\.\s?h|u\.\s?a|o\.\s?ä)\.$/u
const PAGE = /(?<![\p{L}.])S\.$/u
/** Initials with a period after each, "U.S.", and a word that begins a sentence after them. */
const INITIALS = /(?:^|[\s("“])(?:\p{Lu}\.){2,}$/u
const OPENER = /^(?:The|This|That|These|Those|It|Its|He|She|We|They|You|I|In|On|At|If|But|And|So|A|An|For|As|When|However|There|Here|No|Yes)(?!\p{L})/u

/** Sentence ranges of a plain text: [start, end) pairs, trimmed of their spaces. None begins or ends within a formula. */
export function splitSentences(source: string): Array<[number, number]> {
  const text = withoutMaths(source)
  const ranges: Array<[number, number]> = []
  let start = 0
  for (const m of text.matchAll(/[.!?…]+["'”’»)\]]*(?=\s|$)|[。！？।॥]+["'”’」』)]*/gu)) {
    const at = m.index ?? 0
    const end = at + m[0].length
    const next = /\S/u.exec(text.slice(end))?.[0]
    if (next !== undefined && /^[.!?…]/.test(m[0])) {
      // Not an end when lowercase follows, or when the period closes an abbreviation ("e.g.").
      if (/\p{Ll}/u.test(next)) continue
      const word = /([\p{L}.]+)\.$/u.exec(text.slice(start, at + 1))?.[1]
      const plain = word?.replace(/\./g, '').toLowerCase()
      if (m[0] === '.' && plain !== undefined && ABBREVIATIONS.has(plain)) continue
      const before = text.slice(start, at + 1)
      const after = text.slice(end)
      const isNumbered = plain !== undefined && NUMBERED.has(plain) && !PLAIN_WORD.test(before) && !(ANSWER.test(before) && COUNTED.test(after))
      if (m[0] === '.' && /\d/.test(next) && (isNumbered || PAGE.test(before))) continue
      if (m[0] === '.' && (TWO_WORDS.test(before) || TWO_WORDS.test(before + /^\s?B\./.exec(after)?.[0]))) continue
      if (m[0] === '.' && INITIALS.test(before) && !OPENER.test(after.trimStart())) continue
      // Nor a day's dot in a date as German writes it: "am 15. November".
      if (m[0] === '.' && /(?<![\d.])\d{1,2}$/.test(text.slice(start, at)) && MONTH_AFTER_DAY.test(after.trimStart())) continue
    }
    pushTrimmed(text, start, end, ranges)
    start = end
  }
  pushTrimmed(text, start, text.length, ranges)
  return ranges.flatMap(range => splitLong(text, range))
}

function pushTrimmed(text: string, start: number, end: number, out: Array<[number, number]>) {
  while (start < end && /\s/.test(text.charAt(start))) start += 1
  while (end > start && /\s/.test(text.charAt(end - 1))) end -= 1
  if (end > start) out.push([start, end])
}

/** Cuts a long sentence at the clause nearest its middle, then cuts the halves again if need be. */
function splitLong(text: string, [start, end]: [number, number]): Array<[number, number]> {
  if (end - start <= LONGEST) return [[start, end]]
  const middle = (start + end) / 2
  let best = -1
  for (const pattern of [/[;:—–](?=\s)/g, /,(?=\s)/g, /\s(?:and|but|so|which|because|while|where|then|et|mais|donc|puis|y|pero|porque|e|ma|perché|mas|und|aber|oder|weil|en|maar|omdat)\s/g]) {
    for (const m of text.slice(start, end).matchAll(pattern)) {
      // After the punctuation, or before the conjunction.
      const at = start + (m.index ?? 0) + (m[0].startsWith(' ') ? 0 : m[0].length)
      if (at - start < 40 || end - at < 40) continue
      if (best < 0 || Math.abs(at - middle) < Math.abs(best - middle)) best = at
    }
    if (best >= 0) break
  }
  if (best < 0) return [[start, end]]
  const parts: Array<[number, number]> = []
  pushTrimmed(text, start, best, parts)
  pushTrimmed(text, best, end, parts)
  return parts.flatMap(part => splitLong(text, part))
}

/** What a pause would break: an aside in brackets, a quotation, a formula. */
const UNBROKEN = /\([^()]*\)|\[[^[\]]*\]|\$[^$]+\$/g
/** Where a sentence pauses: after a comma, a semicolon, a colon or a dash. Not in "November 12, 2026", nor in a range. */
const PAUSE = /(?<!\.)[,;:](?=\s(?!\d))|[—–](?=\s)|—/g

/**
 * [start, end), the first sentence of a reply, in two where it is long: cut at the pause nearest
 * its middle, so that the voice has the second piece ready when the first one ends. Whole where no
 * pause leaves two pieces long enough, and not cut within code, brackets, quotation marks, maths,
 * nor within `kept`. What is not read, an address or an image, does not count.
 */
function inTwo(block: Block, text: string, start: number, end: number, kept: ReadonlyArray<[number, number]>): Array<[number, number]> {
  const length = (from: number, to: number) => readOf(block.runs, from, to).reduce((sum, [run, part]) => sum + (run.isSilent ? 0 : part.length), 0)
  const whole = length(start, end)
  if (whole <= LONGEST_FIRST) return [[start, end]]
  const blank = (part: string) => '_'.repeat(part.length)
  const open = block.runs.map(run => (run.style.isCode || run.isSilent ? blank(run.text) : run.text)).join('').slice(start, end).replace(UNBROKEN, blank).replace(QUOTED, blank)
  const cuts = [...open.matchAll(PAUSE)]
    .map(m => start + (m.index ?? 0) + m[0].length)
    .filter(at => length(start, at) >= FEWEST_FIRST && length(at, end) >= FEWEST_FIRST && !kept.some(([from, to]) => at > from && at < to))
  const fromMiddle = (at: number) => Math.abs(length(start, at) - whole / 2)
  const best = cuts.sort((a, b) => fromMiddle(a) - fromMiddle(b))[0]
  const pieces: Array<[number, number]> = []
  pushTrimmed(text, start, best ?? end, pieces)
  pushTrimmed(text, best ?? end, end, pieces)
  return pieces
}

/** Characters that stand for English held aside (speech.ts): a reply's own are left out. */
const PRIVATE = /[\ue000-\uf8ff]/g

/** The clauses of [start, end): cut after a comma, semicolon or colon, and before a dash between spaces. */
function clausesOf(text: string, start: number, end: number): Array<[number, number]> {
  const clauses: Array<[number, number]> = []
  let from = start
  for (const m of text.slice(start, end).matchAll(/[,;:](?=\s)|\s(?=[—–]\s)/g)) {
    const at = start + (m.index ?? 0) + m[0].length
    pushTrimmed(text, from, at, clauses)
    from = at
  }
  pushTrimmed(text, from, end, clauses)
  return clauses
}

/** What is known while a reply is read: the language of the sentence before, and the languages heard so far. */
type Told = { before: Spoken; seen: Set<Spoken> }

/** A stretch of a block's text and the language it is read in. */
type Part = [from: number, to: number, language: Spoken]

/**
 * Fewest words a quotation, an aside or words in bold need to be told on their own: two are
 * a loanword or a name, as "déjà vu", "tour de force" and "La Liga" are in an English sentence.
 */
const SET_APART_WORDS = 3

const DEVANAGARI = /\p{Script=Devanagari}/gu

/** Words in single quotation marks, an apostrophe inside a word left alone: 'Impossible d'ouvrir le fichier'. */
const SINGLE_QUOTED = /(?<![\p{L}\p{N}])'(?=\p{L})(?:[^'\n]|'(?=\p{L}))*?[\p{L}\p{N}.!?…]'(?![\p{L}\p{N}])/gu

/**
 * Where a sentence of [start, end) sets words apart, as it does when it quotes another language:
 * in quotation marks of any kind, in parentheses or brackets, in bold or italics, as a link's
 * text. Each [from, to) with its marks, and [from, to) of the words inside them.
 */
function setApart(block: Block, text: string, start: number, end: number): Array<[number, number, number, number]> {
  const found: Array<[number, number, number, number]> = []
  const add = (from: number, to: number) => {
    let inFrom = from
    let inTo = to
    while (inFrom < inTo && /[\s"“”„«»‘’'()[\]]/u.test(text.charAt(inFrom))) inFrom += 1
    while (inTo > inFrom && /[\s"“”„«»‘’'()[\]]/u.test(text.charAt(inTo - 1))) inTo -= 1
    if (inTo > inFrom) found.push([from, to, inFrom, inTo])
  }
  const part = text.slice(start, end)
  for (const pattern of [QUOTED, SINGLE_QUOTED, /\([^()]+\)/g, /\[[^[\]]+\]/g]) {
    for (const m of part.matchAll(pattern)) add(start + (m.index ?? 0), start + (m.index ?? 0) + m[0].length)
  }
  // Runs in bold, in italics or of a link: one stretch from the first to the last.
  let at = 0
  let from: number | undefined
  const close = (to: number) => {
    if (from !== undefined && Math.min(to, end) > Math.max(from, start)) add(Math.max(from, start), Math.min(to, end))
    from = undefined
  }
  for (const run of block.runs) {
    const isApart = run.style.isBold === true || run.style.isItalic === true || run.style.isLink === true
    if (isApart && from === undefined) from = at
    if (!isApart) close(at)
    at += run.text.length
  }
  close(at)
  return found
}

/** [start, end) without `taken`: the stretches between them. */
function between(start: number, end: number, taken: ReadonlyArray<readonly [number, number, ...unknown[]]>): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let from = start
  for (const [a, b] of [...taken].sort((x, y) => x[0] - y[0])) {
    if (a > from) out.push([from, Math.min(a, end)])
    from = Math.max(from, b)
  }
  if (end > from) out.push([from, end])
  return out
}

const overlaps = (a: readonly [number, number, ...unknown[]], b: readonly [number, number, ...unknown[]]) => a[0] < b[1] && b[0] < a[1]
/** Words and numbers: "3 archivos eliminados" is three. */
const wordCount = (prose: string) => (prose.match(/\p{L}+|\p{N}+/gu) ?? []).length

/**
 * The language each part of a sentence of [start, end) is read in, from `told`, which it then
 * brings up to date; and the stretches of English held in the voice of the part around them.
 *
 *   1. The sentence has a language, told from its words outside what it sets apart (`spokenIn`).
 *   2. A label that names a language ("French: Fichier introuvable", "Español: …") says what the
 *      words after it are in, unless they read as English or clearly as another (`labelledIn`);
 *      a label that ends the sentence ("### German", "The French version:") says it for the
 *      sentences after.
 *   3. Words set apart, three at least, clearly in another language than the sentence's, are
 *      read in that language's voice; English set apart in a sentence of another language is
 *      said in the sentence's voice, by English rules, as code is (`held`).
 *   4. The rest is read clause by clause (`clausesIn`).
 */
function partsOf(block: Block, text: string, start: number, end: number, proseOf: (from: number, to: number) => string, told: Told): { parts: Part[]; held: Array<[number, number]> } {
  const { seen } = told
  const proseBetween = (from: number, to: number, taken: ReadonlyArray<readonly [number, number, ...unknown[]]>) =>
    between(from, to, taken).map(([a, b]) => proseOf(a, b)).join(' ')
  const label = labelIn(text.slice(start, end))
  const labelAt = label === undefined ? end : start + label.at
  const labelEnd = label === undefined ? end : start + label.end
  const hasRest = label !== undefined && /\p{L}/u.test(proseOf(labelEnd, end))
  const apart = setApart(block, text, start, end).filter(([from, to]) => !hasRest || to <= labelAt)
  const unitMarks: Part[] = []
  const held: Array<[number, number]> = []

  // 1. The sentence's language, from the words around what it sets apart.
  // Too few words around what is set apart to tell: the language before, if a word is there to
  // say ("— familiar."); the whole sentence, if all of it is set apart ("« Fichier introuvable. »").
  const outside = proseBetween(start, end, [...apart, ...(hasRest ? [[labelEnd, end] as const] : [])])
  const around = (outside.match(/\p{L}{2,}/gu) ?? []).length
  const language = around >= 2 ? spokenIn(outside, told.before, seen) : around === 1 ? told.before : spokenIn(proseOf(start, end), told.before, seen)

  // 2. A label, and the words it names the language of.
  let after: Spoken | undefined
  if (label !== undefined) {
    const isAlone = !/\p{L}/u.test(proseOf(start, labelAt))
    if (isAlone) unitMarks.push([labelAt, labelEnd, label.said])
    if (hasRest) {
      after = labelledIn(proseOf(labelEnd, end), label.language, seen)
      if (isAlone || after !== language) unitMarks.push([labelEnd, end, after])
    } else after = label.language
  }

  // 3. Words set apart, the outermost first.
  for (const [from, to, inFrom, inTo] of [...apart].sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
    if ([...unitMarks, ...held].some(mark => overlaps(mark, [from, to]))) continue
    const inside = proseOf(inFrom, inTo)
    // Devanagari is Hindi, one word of it as many: a script is a sure sign, as a word is not.
    const isHindi = language !== 'hi' && (inside.match(DEVANAGARI) ?? []).length > (inside.match(/\p{Script=Latin}/gu) ?? []).length
    if (!isHindi && wordCount(inside) < SET_APART_WORDS) continue
    const found = isHindi ? 'hi' : spokenIn(inside, language, seen, 2)
    if (found === language) continue
    if (found === 'en') held.push([inFrom, inTo])
    else unitMarks.push([from, to, found])
  }

  // 4. Clause by clause, what is not read on its own.
  const open = withoutMaths(text)
  const clauses = between(start, end, unitMarks).flatMap(([from, to]) => clausesOf(open, from, to))
  const languages = clausesIn(clauses.map(([from, to]) => proseBetween(from, to, held)), language, seen)
  const parts: Part[] = [...clauses.map(([from, to], i): Part => [from, to, languages[i]!]), ...unitMarks].sort((a, b) => a[0] - b[0])
  for (const [, , spoken] of parts) seen.add(spoken)
  // The sentence after keeps the language this one is in: what it quotes, or what follows its
  // comma ("she whispered, c'est facile"), is not the language the reply goes on in. A sentence
  // all set apart, in quotation marks or in bold, is a quotation: the one after it keeps the
  // language before it ('"Je suis crevé." — familiar.').
  const isQuotation = around === 0 && apart.length > 0 && label === undefined
  told.before = after ?? (isQuotation ? told.before : (languages[0] ?? language))
  seen.add(told.before)
  return { parts, held }
}

/**
 * A block's sentences, each in the language told from its words, its clauses', and those it sets
 * apart (`partsOf`); without `told`, each in English as it stands. A sentence in two languages
 * or more is read as one unit per language, in order.
 *
 * Letters of a script no voice reads are left out of what is said, and a sentence that is mostly
 * such letters is not read. In a sentence of another language than English, code and English set
 * apart are said in English, held aside from the sentence's rules, unless a path or a file's name.
 *
 * The reply's first sentence, in a block that `isOpening`, may be two units of one language (`inTwo`).
 */
function sentencesOf(block: Block, index: number, isOpening: boolean, twins: Twins, saysSkips: boolean, told?: Told): Sentence[] {
  const text = block.runs.map(r => r.text).join('')
  // What is said is taken from the runs with their secrets marked; one may lie across two.
  const marked = markSecrets(text)
  let at = 0
  const runs = block.runs.map(run => ({ ...run, text: marked.slice(at, (at += run.text.length)) }))
  /** A silent run as it is said: an address as "link", an image as its description, where skips are said. */
  const silent = (run: Run, language: Spoken, isSaid: boolean) => {
    if (!isSaid) return ' '
    const { link, image } = WORDS[language].cues
    return run.style.isLink ? ` ${link} ` : ` ${image}: ${run.text} `
  }
  /** Whether any of [start, end) is read for itself: a line of addresses alone is not. */
  const isRead = (start: number, end: number) => readOf(block.runs, start, end).some(([run, part]) => !run.isSilent && /[\p{L}\p{N}]/u.test(part))
  /** What `sayIt` gives, with its silent runs said or not; undefined where nothing is said without them: a cue adds no sentence. */
  const cued = <T extends { speech: string }>(start: number, end: number, sayIt: (isSaid: boolean) => T): T | undefined => {
    const said = sayIt(false)
    if (!/[\p{L}\p{N}]/u.test(said.speech)) return undefined
    return saysSkips && readOf(block.runs, start, end).some(([run]) => run.isSilent) ? sayIt(true) : said
  }
  const legible = (part: string) => nameGreek(part.replace(PRIVATE, '')).replace(UNREAD, ' ')
  // Code is in no one's language: the words around it tell.
  const proseOf = (start: number, end: number) =>
    readOf(block.runs, start, end)
      .map(([run, part]) => (run.style.isCode ? ' ' : part))
      .join('')
      .replace(UNREAD, ' ')
  /** Code as it is said by English rules, but for those of rates and maths. */
  const codeAs = (code: string) => shielded(sayCode(code), 'en')
  let isFirst = isOpening
  /** What is read for itself, in one piece or, where it is the reply's first, in two. */
  const inPieces = (from: number, to: number, kept: ReadonlyArray<[number, number]> = []): Array<[number, number]> => {
    if (!isFirst || !isRead(from, to)) return [[from, to]]
    isFirst = false
    return inTwo(block, text, from, to, kept)
  }
  const ranges = splitSentences(text)
  return (told === undefined ? ranges.flatMap(([start, end]) => inPieces(start, end)) : ranges).flatMap(([start, end]): Sentence[] => {
    if (!isRead(start, end)) return []
    if (told === undefined) {
      const said = cued(start, end, isSaid =>
        say(
          readOf(runs, start, end)
            .map(([run, part]) => (run.isSilent ? silent(run, 'en', isSaid) : run.style.isCode ? codeAs(part) : nameGreek(part)))
            .join(''),
          'en',
          [],
          twins,
        ),
      )
      return said === undefined ? [] : [{ block: index, start, end, speech: said.speech, shown: text.slice(start, end), language: 'en', english: [] }]
    }
    const prose = readOf(block.runs, start, end).map(([run, part]) => (run.style.isCode ? ' ' : part)).join('').replace(LONE_GREEK, ' ')
    const unread = (prose.match(UNREAD) ?? []).length
    if (unread > 0 && unread * 2 > (prose.match(/\p{L}/gu) ?? []).length) return []
    const { parts, held: heldEnglish } = partsOf(block, text, start, end, proseOf, told)
    // One unit for each run of parts in one language.
    const units: Part[] = []
    for (const [from, to, language] of parts) {
      const last = units[units.length - 1]
      if (last !== undefined && last[2] === language) last[1] = to
      else units.push([from, to, language])
    }
    const pieces = units.flatMap(([from, to, language]) => inPieces(from, to, heldEnglish).map(([a, b]): Part => [a, b, language]))
    return pieces.flatMap(([from, to, language]): Sentence[] => {
      const said = cued(from, to, isSaid => {
        const held: string[] = []
        const read = (a: number, b: number) =>
          readOf(runs, a, b)
            .map(([run, part]) => {
              if (run.isSilent) return silent(run, language, isSaid)
              const read = legible(part)
              if (!run.style.isCode) return read
              if (language === 'en') return codeAs(read)
              return isFileLike(read) ? sayOptions(shielded(read, language), hold(held, 'dash')) : hold(held, sayable(codeAs(read), 'en', twins))
            })
            .join('')
        // English set apart, in a unit of another language: held aside, said by English rules.
        const english = language === 'en' ? [] : heldEnglish.filter(([a, b]) => a >= from && b <= to)
        const whole = [
          ...between(from, to, english).map(([a, b]): [number, string] => [a, read(a, b)]),
          ...english.map(([a, b]): [number, string] => [
            a,
            hold(held, sayable(readOf(runs, a, b).map(([run, part]) => (run.style.isCode ? codeAs(part) : legible(part))).join(''), 'en', twins)),
          ]),
        ]
          .sort((x, y) => x[0] - y[0])
          .map(([, said]) => said)
          .join('')
        return say(whole, language, held, twins)
      })
      return said === undefined ? [] : [{ block: index, start: from, end: to, speech: said.speech, shown: text.slice(from, to), language, english: said.english }]
    })
  })
}

/** What is read of [start, end): each run's part in it, a silent run's as a space. */
function readOf(runs: readonly Run[], start: number, end: number): Array<[Run, string]> {
  let at = 0
  const parts: Array<[Run, string]> = []
  for (const run of runs) {
    const from = Math.max(start, at)
    const to = Math.min(end, at + run.text.length)
    if (to > from) parts.push([run, run.isSilent ? ' ' : run.text.slice(from - at, to - at)])
    at += run.text.length
  }
  return parts
}

/**
 * Where each spoken word of a sentence is shown: a [start, end) range in its block's plain text,
 * one per word of `sentence.speech` split at spaces, the words the server times. Empty when the
 * sentence shows no word to light.
 *
 * What is said is not always what is shown ("register.tsx" is said "register dot tsx", "e.g."
 * "for example"), so the two are lined up: words that read alike are paired, in order, as many
 * as can be; the spoken words between two pairs light the shown words between them, shared out
 * in order, or else the shown word of the pair before ("dot tsx" lights "register.tsx").
 */
export function wordsOf(block: Block, sentence: Sentence): Array<[number, number]> {
  const shown = shownWords(block, sentence.start, sentence.end)
  const said = sentence.speech.split(' ').filter(word => word !== '')
  if (shown.length === 0 || said.length === 0) return []
  const text = block.runs.map(r => r.text).join('')
  const plainShown = shown.map(([from, to]) => plainWord(text.slice(from, to)))
  const plainSaid = said.map(plainWord)
  /** Whether a spoken word names a mark the shown word `j` begins with: the "dash" of "--verbose", the "Command" of "⌘V". */
  const isHeadOf = (word: string, j: number) => {
    const from = shown[j]?.[0] ?? 0
    if (word === 'dash') return text.charAt(from - 1) === '-'
    if (word === 'slash') return text.charAt(from - 1) === '/'
    return KEY_SIGNS.includes(text.charAt(from)) && [WORDS[sentence.language], WORDS.en].some(w => w.keys.includes(word))
  }

  // The pairing that matches the most: a weighted longest common subsequence.
  const n = said.length
  const m = shown.length
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const score = likeness(plainSaid[i]!, plainShown[j]!)
      best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, score > 0 ? score + best[i + 1]![j + 1]! : 0)
    }
  }
  const pairs: Array<[number, number]> = []
  for (let i = 0, j = 0; i < n && j < m; ) {
    const score = likeness(plainSaid[i]!, plainShown[j]!)
    if (score > 0 && best[i]![j] === score + best[i + 1]![j + 1]!) pairs.push([i++, j++])
    else if (best[i]![j] === best[i + 1]![j]) i += 1
    else j += 1
  }

  const lit = new Array<number>(n).fill(-1)
  const bounds: Array<[number, number]> = [[-1, -1], ...pairs, [n, m]]
  for (let k = 0; k + 1 < bounds.length; k += 1) {
    const [i0, j0] = bounds[k]!
    const [i1, j1] = bounds[k + 1]!
    if (i1 < n) lit[i1] = j1
    let head = i1
    while (j1 < m && head - 1 > i0 && isHeadOf(said[head - 1]!, j1)) lit[(head -= 1)] = j1
    const gap = head - i0 - 1
    const between = j1 - j0 - 1
    // "veet dot config dot ts" for "vite.config.ts": what comes before "config" is that name's too.
    const isBegun = i1 < n && plainShown[j1]!.indexOf(plainSaid[i1]!) > 0
    for (let g = 0; g < gap; g += 1) {
      lit[i0 + 1 + g] = between > 0 ? j0 + 1 + Math.floor((g * between) / gap) : j0 >= 0 && !isBegun ? j0 : Math.min(j1, m - 1)
    }
  }
  return lit.map(j => shown[j]!)
}

/** The shown words of [start, end): runs of non-space, without the marks around them; URLs left out. */
function shownWords(block: Block, start: number, end: number): Array<[number, number]> {
  const text = block.runs.map(r => r.text).join('')
  const silent: Array<[number, number]> = []
  let at = 0
  for (const run of block.runs) {
    if (run.isSilent) silent.push([at, at + run.text.length])
    at += run.text.length
  }
  const words: Array<[number, number]> = []
  for (const m of text.slice(start, end).matchAll(/\S+/gu)) {
    // "(see" lights "see", "carefully." lights "carefully"; "⌘V" is lit whole, as its sign is said.
    const core = /[\p{L}\p{N}⌘⌥⌃⇧](?:.*[\p{L}\p{N}⌘⌥⌃⇧↩])?/u.exec(m[0])
    const from = start + (m.index ?? 0) + (core?.index ?? 0)
    const to = from + (core?.[0] ?? m[0]).length
    if (!silent.some(([a, b]) => from >= a && to <= b)) words.push([from, to])
  }
  return words
}

function plainWord(word: string): string {
  return word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/** How alike a spoken and a shown word read: 3 the same, 1 one inside the other, else 0. */
function likeness(said: string, shown: string): number {
  if (said === '' || shown === '') return 0
  if (said === shown) return 3
  const shorter = said.length < shown.length ? said : shown
  return shorter.length >= 2 && (shown.includes(said) || said.includes(shown)) ? 1 : 0
}

/** A piece of a block to draw: lit (the sentence or word being read), or ahead of it (not read yet). */
export type Piece = Run & { isLit: boolean; isAhead: boolean }

/**
 * A block's runs cut where [start, end) begins and ends: the pieces to draw, the lit ones marked,
 * and those after `end`, not read yet, marked ahead.
 */
export function piecesOf(block: Block, start: number, end: number): Piece[] {
  const pieces: Piece[] = []
  let at = 0
  for (const run of block.runs) {
    const runEnd = at + run.text.length
    const litFrom = Math.min(Math.max(start, at), runEnd)
    const litTo = Math.min(Math.max(end, at), runEnd)
    const parts: Array<[number, number, boolean, boolean]> = [
      [at, litFrom, false, false],
      [litFrom, litTo, true, false],
      [litTo, runEnd, false, true],
    ]
    for (const [from, to, isLit, isAhead] of parts) {
      if (to > from) pieces.push({ ...run, text: run.text.slice(from - at, to - at), isLit, isAhead })
    }
    at = runEnd
  }
  return pieces
}

/** Pieces with the text from character `to` of their block on left out, as the window's last line cuts a block. */
export function piecesTo(pieces: readonly Piece[], to: number): Piece[] {
  const kept: Piece[] = []
  let at = 0
  for (const piece of pieces) {
    if (at >= to) break
    kept.push(at + piece.text.length <= to ? piece : { ...piece, text: piece.text.slice(0, to - at) })
    at += piece.text.length
  }
  return kept
}

/**
 * A list item's marker as the terminal's Markdown draws it: `- ` for a bullet, `[ ] ` and `[x] `
 * for a task's box, a number as it is. The editor keeps the marks `parse` gives (`• `, `☐ `).
 */
export function terminalMarker(marker: string): string {
  return marker.replace(/^• /, '- ').replace('☐ ', '[ ] ').replace('☑ ', '[x] ')
}

/** A line that opens a list item nested in another: indented, then a bullet or a number. */
const NESTED_ITEM = /^[ \t]+([-*+]|\d+[.)])[ \t]/

/**
 * The Markdown after the block being read, cut where a list nested under that block ends.
 *
 * Drawn alone, Markdown reads the first item of `after` as a list of its own, at the left
 * margin, so items nested under the one being read would jump left while it is read. The head
 * that is nested (the lines up to the first one back at the margin) comes back dedented, with
 * the indent to draw it at; `rest` is the remainder, and `isGap` says a blank line came
 * between the two. With no nested head, `nested` is empty and `rest` is `after`.
 */
export function splitNested(after: string): { nested: string; indent: number; rest: string; isGap: boolean } {
  const lines = after.split('\n')
  if (!NESTED_ITEM.test(lines[0] ?? '')) return { nested: '', indent: 0, rest: after, isGap: false }
  const end = lines.findIndex(line => line.trim() !== '' && !/^[ \t]/.test(line))
  const head = end === -1 ? lines : lines.slice(0, end)
  const rest = end === -1 ? [] : lines.slice(end)
  const widthOf = (line: string) => (line.match(/^[ \t]*/)?.[0] ?? '').replace(/\t/g, '    ').length
  const indent = Math.min(...head.filter(line => line.trim() !== '').map(widthOf))
  const nested = head
    .map(line => line.replace(/\t/g, '    ').slice(Math.min(indent, widthOf(line))))
    .join('\n')
    .replace(/\s+$/, '')
  const isGap = rest.length > 0 && head[head.length - 1]?.trim() === ''
  return { nested, indent, rest: rest.join('\n'), isGap }
}

/** A short mark of a reply's opening, so two blocks that share a message id are told apart. */
export function markOf(text: string): string {
  let hash = 5381
  // Trimmed: Claude Code gives a finished answer without the line break it may be drawn with.
  const head = text.trim().slice(0, 160)
  for (let i = 0; i < head.length; i += 1) hash = ((hash * 33) ^ head.charCodeAt(i)) >>> 0
  return hash.toString(36)
}
