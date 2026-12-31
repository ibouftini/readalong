// While a reply is read, no line of it moves: whichever sentence or word is being read, however it
// is marked, every block is drawn alike, at gaps the reply alone decides.

import type { RenderInput, RenderSurface } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { drawWhole, drawWindow, penOf } from '../hooks/reply'
import { parse, wordsOf } from '../hooks/text'
import type { Reading } from '../hooks/text'
import { breaksOf, ELEMENTS, elementsOf, gapAbove, silentHeight, TEXT_LINES, textOf, windowOf } from '../hooks/window'

type UI = Parameters<typeof drawWhole>[0]
type Now = Parameters<typeof penOf>[2]
type ReplyEvent = RenderInput<'AssistantMessage'>
type Place = Parameters<typeof drawWhole>[2]
/** An element as the drawing makes it, before the surface draws it. */
type Node = string | { type: string; props?: Record<string, unknown>; children?: Node[] }

/** One of every kind of block, and the kinds that follow one another most. */
const REPLY = `# The fix

The file is **emptied** before it is written, so a [reader](https://example.org) sees nothing. It is in \`src/auth/session.ts\`, near the end.
A line right under it. And one more sentence.

## What to change
Straight after a heading. Then a list:
- Write to \`a.tmp\` first. Then rename it.
- Test on Windows.
  - A nested item. With two sentences.

1. First step.

   \`\`\`sh
   npm test
   \`\`\`

2. Second step, after a gap.

> A rename is atomic. So nobody sees half a file.

| a | b |
|---|---|
| 1 | 2 |

---

\`\`\`ts
await rename(a, b)
\`\`\`

- [ ] A task to do.

The end. Really.`

/** Every way of reading: marked or not, what is not read yet dim or not. */
const LOOKS = ['marker', 'underline', 'off'].flatMap(highlight => ['dim', 'plain'].map(unread => ({ highlight, highlightColor: '#F9C74F', unread }) as unknown as Now))

const eventOn = (surface: RenderSurface, text: string, columns = 60) =>
  ({ plugin: 'readalong', component: 'AssistantMessage', requestId: 'msg-1', props: { text, isFirstOfReply: true }, surface, viewport: { columns, rows: 40 } }) as unknown as ReplyEvent

/** The elements a surface draws with: their names are all a drawing needs. */
const UI_TABLE = { Box: 'Box', Text: 'Text', Markdown: 'Markdown' } as unknown as UI

/** Every place a reading passes through: each sentence, and each word of each. */
function placesIn(reading: Reading) {
  return reading.sentences.flatMap(sentence => {
    const block = reading.blocks[sentence.block]
    if (block === undefined) return []
    const spans: Array<readonly [number, number]> = [[sentence.start, sentence.end], ...wordsOf(block, sentence)]
    return spans.map(lit => ({ reading, sentence, block, lit }))
  })
}

/**
 * Whether an element is the mark of a heading being read, and takes no room: a column of no width, as
 * tall as the heading beside it. It holds no words, and of its own is under a line tall and the air
 * under a heading, which the heading beside it has too.
 */
function isMark(node: Node): node is Exclude<Node, string> {
  if (typeof node === 'string' || node.type !== 'Box' || node.props?.width !== 0) return false
  const heights = allOf(node, 'Box').map(box => Number(box.props?.height ?? 0) + Number(box.props?.minHeight ?? 0))
  return lettersOf(node) === '' && heights.reduce((a, b) => a + b) < 1 && allOf(node, 'Markdown').every(found => /^#+\n\n>$/.test(String(found.props?.text)))
}

/** What of a Text changes the room its letters take. */
const SHAPES = ['weight', 'bold', 'italic', 'mono', 'size', 'maxLines', 'wrap']

/**
 * What decides where the lines of a drawing fall: its boxes and Markdown, and its text letter by
 * letter with the styles that change a letter's width. Colours, where a text is cut to colour it,
 * and the mark of a heading are left out: they move nothing.
 */
function layoutOf(node: Node, inherited: Record<string, unknown> = {}): unknown {
  if (typeof node === 'string') return [[inherited, node]]
  const { type, props = {}, children = [] } = node
  if (type !== 'Text') {
    const { dimColor: _, ...placed } = props
    return { type, props: placed, children: children.filter(child => !isMark(child)).map(child => (typeof child === 'string' ? child : layoutOf(child))) }
  }
  const shape = { ...inherited, ...Object.fromEntries(Object.entries(props).filter(([name]) => SHAPES.includes(name))) }
  const runs = children.flatMap(child => layoutOf(child, shape) as Array<[Record<string, unknown>, string]>)
  const joined: Array<[string, string]> = []
  for (const [style, text] of runs) {
    const key = typeof style === 'string' ? style : JSON.stringify(style)
    const last = joined[joined.length - 1]
    if (last?.[0] === key) last[1] += text
    else joined.push([key, text])
  }
  return joined
}

/** How many elements a drawing has, its texts among them, and how deep they nest. */
function sizeOf(node: Node): { count: number; depth: number } {
  if (typeof node === 'string') return { count: 1, depth: 1 }
  const inside = (node.children ?? []).map(sizeOf)
  return { count: 1 + inside.reduce((sum, child) => sum + child.count, 0), depth: 1 + Math.max(0, ...inside.map(child => child.depth)) }
}

/** Every element of one type in a drawing. */
function allOf(node: Node, type: string): Array<Exclude<Node, string>> {
  if (typeof node === 'string') return []
  return [...(node.type === type ? [node] : []), ...(node.children ?? []).flatMap(child => allOf(child, type))]
}

/** All the letters of a drawing's Text. */
const lettersOf = (node: Node): string => (typeof node === 'string' ? node : (node.children ?? []).map(lettersOf).join(''))

/** The parts of a whole drawing, one a block, each as what decides where its lines fall. A block drawn once and shown again is worked out once. */
const known = new WeakMap<object, string>()
function layoutsOf(drawn: Node): string[] {
  if (typeof drawn === 'string') return [drawn]
  return [JSON.stringify([drawn.type, drawn.props]), ...(drawn.children ?? []).map(part => {
    if (typeof part === 'string') return part
    const layout = known.get(part) ?? JSON.stringify(layoutOf(part))
    known.set(part, layout)
    return layout
  })]
}

for (const surface of ['vscode', 'terminal', 'desktop'] as const) {
  test(`a reply read whole is laid out the same at every sentence and word, marked or not, dim or not: ${surface}`, () => {
    const reading = parse(REPLY)
    const event = eventOn(surface, REPLY)
    const places = placesIn(reading)
    expect(places.length).toBeGreaterThan(90)
    const first = layoutsOf(drawWhole(UI_TABLE, event, places[0] as Place, penOf(UI_TABLE, surface === 'terminal', LOOKS[0] as Now)) as unknown as Node)
    expect(first).toHaveLength(reading.blocks.length + 1)
    for (const now of LOOKS) {
      const pen = penOf(UI_TABLE, surface === 'terminal', now)
      const moved = places.filter(place => layoutsOf(drawWhole(UI_TABLE, event, place, pen) as unknown as Node).join('\n') !== first.join('\n'))
      expect(moved.map(place => place.lit)).toEqual([])
    }
  })
}

test('the blocks around the one being read are kept from word to word, and drawn again when a setting, the surface or the width changes', () => {
  const reading = parse(REPLY)
  const places = placesIn(reading)
  const place = places[Math.floor(places.length / 2)] as Place
  const draw = (at: Place, now: Now, surface: RenderSurface, columns: number) => drawWhole(UI_TABLE, eventOn(surface, REPLY, columns), at, penOf(UI_TABLE, surface === 'terminal', now)) as unknown as Exclude<Node, string>
  const [dim, plain] = LOOKS as [Now, Now]
  const ways: Array<[Now, RenderSurface, number]> = [[dim, 'vscode', 60], [plain, 'vscode', 60], [dim, 'vscode', 60], [dim, 'terminal', 60], [plain, 'terminal', 60], [plain, 'desktop', 60], [dim, 'vscode', 60], [dim, 'vscode', 30], ...LOOKS.map((now): [Now, RenderSurface, number] => [now, 'vscode', 30])]
  for (const [now, surface, columns] of ways) {
    // A copy of the reading has nothing kept: what is drawn from it is drawn anew.
    const anew = draw({ ...place, reading: { ...reading } }, now, surface, columns)
    expect(JSON.stringify(draw(place, now, surface, columns))).toBe(JSON.stringify(anew))
  }
  // From one word to the next of a sentence, one block alone is drawn.
  const next = places.find(other => other.sentence === place.sentence && other.lit[0] > place.lit[0]) as Place
  const [before, after] = [draw(place, dim, 'vscode', 60), draw(next, dim, 'vscode', 60)]
  expect(after.children?.filter((block, i) => block !== before.children?.[i])).toHaveLength(1)
})

test('the air above a block follows from the reply: more above a heading, little between list items', () => {
  const gapsOf = (text: string) => {
    const reading = parse(text)
    return reading.blocks.map((_, i) => gapAbove(reading, i))
  }
  // Under a heading, a little on top of the air Markdown leaves there itself.
  expect(gapsOf('Text.\n\n# Heading\nUnder it.\n\n- One.\n- Two.\n\n- Three.\n\n---\n\nEnd.')).toEqual([0, 1, 0.2, 0.4, 0.1, 0.4, 0.4, 0])
  // More above code, but not between a heading and the code under it, or another heading.
  expect(gapsOf('Text.\n\n```\ncode\n```\n\n## One\n\n### Two\n\n```\ncode\n```')).toEqual([0, 0.7, 1, 0.2, 0.2])
  // In a quote a heading is drawn as text, which leaves no air of its own.
  expect(gapsOf('> ## Heading\n>\n> Quoted.')).toEqual([0, 0.4])
})

/** The blocks of a reply as drawn whole at one place of the reading, one part each. */
const partsOf = (place: Place, now: Now, surface: RenderSurface) =>
  (drawWhole(UI_TABLE, eventOn(surface, REPLY), place, penOf(UI_TABLE, surface === 'terminal', now)) as unknown as Exclude<Node, string>).children ?? []

/** The reply's blocks that are headings, by their place in it. */
const headingsOf = (reading: Reading) => reading.blocks.flatMap((block, i) => (block.isHeading ? [i] : []))

for (const surface of ['vscode', 'desktop'] as const) {
  test(`a heading is marked while it is read, and only then: a line under it, and with the marker a faint patch: ${surface}`, () => {
    const reading = parse(REPLY)
    const headings = headingsOf(reading)
    expect(headings).toHaveLength(2)
    for (const now of LOOKS) {
      for (const place of placesIn(reading)) {
        const parts = partsOf(place, now, surface)
        const marks = parts.flatMap((part, i) => allOf(part, 'Box').filter(isMark).map(mark => ({ i, mark })))
        const isMarked = headings.includes(place.sentence.block) && now.highlight !== 'off'
        expect(marks.map(({ i }) => i)).toEqual(isMarked ? [place.sentence.block] : [])
        for (const { i, mark } of marks) {
          // The patch takes the height the empty heading leaves, and the line is at its foot.
          const [patch, foot] = mark.children as [Exclude<Node, string>, Exclude<Node, string>]
          expect(patch.props?.flexGrow).toBe(1)
          expect(patch.props?.justifyContent).toBe('flex-end')
          expect(patch.props?.backgroundColor).toBe(now.highlight === 'marker' ? '#F9C74F1F' : undefined)
          expect(patch.children?.map(line => typeof line !== 'string' && line.props?.backgroundColor)).toEqual(['#F9C74F'])
          // The heading's own depth, so its own air.
          expect(foot.props?.text).toBe(`${reading.lines[reading.blocks[i]?.from ?? 0]?.split(' ')[0]}\n\n>`)
          // It spills over the heading beside it, and is cut with it.
          const row = allOf(parts[i] as Node, 'Box').find(box => box.children?.includes(mark))
          expect(row?.props?.overflow).toBe('hidden')
          expect(row?.children).toHaveLength(2)
        }
      }
    }
  })
}

test('a heading not read yet is dim, unless the setting says plain; one read, or being read, never is', () => {
  const reading = parse(REPLY)
  for (const now of LOOKS) {
    for (const place of placesIn(reading)) {
      const parts = partsOf(place, now, 'vscode')
      const isDim = headingsOf(reading).map(i => allOf(parts[i] as Node, 'Markdown').some(found => found.props?.dimColor === true))
      expect(isDim).toEqual(headingsOf(reading).map(i => now.unread === 'dim' && i > place.sentence.block))
    }
  }
})

test('in a terminal a heading is text, as before: bold, the sentence or word read marked in it, dim before its turn', () => {
  const reading = parse(REPLY)
  for (const now of LOOKS) {
    for (const place of placesIn(reading)) {
      const parts = partsOf(place, now, 'terminal')
      for (const i of headingsOf(reading)) {
        const part = parts[i] as Node
        const words = textOf(reading.blocks[i] as Reading['blocks'][number])
        expect(allOf(part, 'Markdown')).toHaveLength(0)
        expect(lettersOf(part)).toBe(words)
        const [whole, ...pieces] = allOf(part, 'Text')
        expect(whole?.props).toEqual({ weight: 'bold' })
        const lit = pieces.filter(piece => piece.props?.backgroundColor !== undefined || piece.props?.underline !== undefined)
        const isLit = i === place.sentence.block && now.highlight !== 'off'
        expect(lit.map(lettersOf)).toEqual(isLit ? [words.slice(...place.lit)] : [])
        if (i !== place.sentence.block) expect(pieces.map(piece => piece.props)).toEqual(i > place.sentence.block && now.unread === 'dim' ? [{ dimColor: true }] : [])
      }
    }
  }
})

test('in the editor a text takes what its marker leaves, whatever its words: no marker squeezed, no word wider than the panel let out', () => {
  const reading = parse(REPLY)
  const holds = (surface: RenderSurface) =>
    partsOf(placesIn(reading)[0] as Place, LOOKS[0] as Now, surface).flatMap((part, i) => {
      const block = reading.blocks[i]
      if (block?.kind !== 'text' || (block.isHeading && surface !== 'terminal')) return []
      const { flexGrow, flexDirection, width } = allOf(part, 'Box').at(-1)?.props ?? {}
      return [JSON.stringify([flexGrow, flexDirection, width])]
    })
  expect(new Set(holds('vscode'))).toEqual(new Set(['[1,"column",0]']))
  expect(new Set(holds('terminal'))).toEqual(new Set(['[1,null,null]']))
})

test('code in a sentence is on a grey ground in the editor, under the marker where it is read; in a terminal it is as before', () => {
  const reading = parse('Run `a.ts` now.')
  const place = { ...(placesIn(reading)[0] as Place), lit: [0, 3] as const }
  const codeOf = (surface: RenderSurface, lit: readonly [number, number]) => {
    const drawn = drawWhole(UI_TABLE, eventOn(surface, 'Run `a.ts` now.'), { ...place, lit }, penOf(UI_TABLE, surface === 'terminal', LOOKS[0] as Now)) as unknown as Node
    return allOf(drawn, 'Text').filter(found => lettersOf(found) === 'a.ts').at(-1)?.props
  }
  // Ahead of the word read, then the word read.
  expect(codeOf('vscode', [0, 3])).toEqual({ color: 'text', mono: true, backgroundColor: 'bashMessageBackgroundColor' })
  expect(codeOf('vscode', [4, 8])).toEqual({ color: '#1B1B1B', mono: true, backgroundColor: '#F9C74F' })
  expect(codeOf('terminal', [0, 3])).toEqual({ color: 'permission', mono: true })
})

test('in a terminal the air is whole rows, as its Markdown leaves them', () => {
  const reading = parse('Text.\n\n# Heading\nUnder it.\n- One.\n- Two.\n\n- Three.\n\nEnd.')
  // A row under a heading even where the reply has none; none between items, even where it has one.
  expect(reading.blocks.map((_, i) => gapAbove(reading, i, true))).toEqual([0, 1, 1, 0, 0, 0, 1])
  // An item after code that stands in the item above goes on with the same list.
  const steps = parse('1. One.\n\n   ```\n   code\n   ```\n\n2. Two.')
  expect(steps.blocks.map((_, i) => gapAbove(steps, i, true))).toEqual([0, 1, 0])
})

test('a line break inside a paragraph is drawn, as in the reply not being read, and said as a space', () => {
  const reading = parse('**File:** a sentence that\ngoes on here. Then another.')
  const block = reading.blocks[0]
  if (block === undefined) throw new Error('no paragraph')
  expect(textOf(block)).toBe('File: a sentence that\ngoes on here. Then another.')
  expect(reading.sentences.some(sentence => sentence.speech.includes('\n'))).toBe(false)
  expect(reading.sentences.map(sentence => textOf(block).slice(sentence.start, sentence.end).replace('\n', ' '))).toEqual([
    'File: a sentence that goes on here.',
    'Then another.',
  ])
})

test('a reply is drawn block by block only while it fits in what the editor draws, and one way throughout', () => {
  const pen = penOf(UI_TABLE, false, LOOKS[0] as Now)
  const draw = (reading: Reading, place: ReturnType<typeof placesIn>[number], text: string) => drawWhole(UI_TABLE, eventOn('vscode', text), place, pen) as unknown as Node
  // The count made beforehand is never short of what is drawn, wherever the reading is.
  const reading = parse(REPLY)
  for (const place of placesIn(reading)) expect(sizeOf(draw(reading, place, REPLY)).count).toBeLessThanOrEqual(elementsOf(reading))

  // As long as is still drawn so, and then past it.
  const dense = (n: number) => Array.from({ length: n }, (_, i) => `- Item **${i}** has \`code\` in it. And a [link](https://example.org) too.`).join('\n')
  const [one, two] = [elementsOf(parse(dense(1))), elementsOf(parse(dense(2)))]
  const most = 1 + Math.floor((ELEMENTS - one) / (two - one))
  expect(elementsOf(parse(dense(most)))).toBeLessThanOrEqual(ELEMENTS)
  const sentencesAt = (text: string) => {
    const long = parse(text)
    return [0, Math.floor(long.sentences.length / 2), long.sentences.length - 1].map(i => {
      const sentence = long.sentences[i]
      const block = long.blocks[sentence?.block ?? -1]
      if (sentence === undefined || block === undefined) throw new Error('no sentence')
      return draw(long, { reading: long, sentence, block, lit: [sentence.start, sentence.end] }, text)
    })
  }
  for (const drawn of sentencesAt(dense(most))) {
    expect(allOf(drawn, 'Markdown')).toHaveLength(0)
    expect(sizeOf(drawn).count).toBeLessThan(2000)
    expect(sizeOf(drawn).depth).toBeLessThan(32)
  }
  for (const text of [dense(most + 1), dense(400)]) {
    for (const drawn of sentencesAt(text)) {
      expect(allOf(drawn, 'Markdown').length).toBeGreaterThan(0)
      expect(sizeOf(drawn).count).toBeLessThan(100)
    }
  }
})

test('in the window, the last paragraph is cut between two words, at the lines counted, so none moves as the rest comes in', () => {
  // Paths longer than a line, which goes in whole, and longer than many, which comes in line by line.
  const paths = [`lab/${'folder/'.repeat(8)}`, `lab/${'folder/'.repeat(40)}`]
  const text = Array.from({ length: 8 }, (_, i) => `Paragraph ${i} is long enough to take a few lines. ${paths[i - 4] ?? ''} ${'Some more words follow it here. '.repeat(5).trim()}`).join('\n\n')
  const reading = parse(text)
  const whole = reading.blocks.map(textOf)
  const ends = placesIn(reading).map(place => {
    const view = windowOf(reading, place.sentence.block, place.lit, 40, false)
    if (view.kind !== 'window') throw new Error('no window')
    // The panel's width, 6 of which its margins take.
    const drawn = drawWindow(UI_TABLE, eventOn('vscode', text, 46), place, penOf(UI_TABLE, false, LOOKS[0] as Now), view) as unknown as Node
    // Its text fills it from the top, however few lines the editor makes of it.
    if (!view.isAtTop) expect(allOf(drawn, 'Box').some(found => found.props?.minHeight === TEXT_LINES)).toBe(true)
    const letters = lettersOf(drawn).replace(/[▲▼]/g, '')
    const before = whole.slice(view.from, view.to).join('')
    expect(letters.startsWith(before)).toBe(true)
    const last = whole[view.to] ?? ''
    const shown = letters.slice(before.length)
    expect(last.startsWith(shown)).toBe(true)
    if (view.toLines === null || view.toLines === 0) return expect(shown).toBe(view.toLines === null ? last : '')
    const counted = breaksOf(last, 40)[view.toLines] ?? last.length
    expect(shown.length).toBeLessThanOrEqual(counted)
    if (shown.length === last.length || /\s$/.test(shown)) return expect(last.slice(shown.length, counted)).not.toMatch(/\s/)
    expect([shown.length, /\S{80,}$/.test(shown)]).toEqual([counted, true])
    return 'inside'
  })
  // Both kinds of end were met.
  expect(new Set(ends)).toEqual(new Set([undefined, 'inside']))
})

test('code the editor wraps in its frame is counted at the lines it takes there', () => {
  const reading = parse('```sh\nnpx playwright test tests/session.spec.ts --project=chromium\n```')
  const block = reading.blocks[0]
  if (block === undefined) throw new Error('no code')
  // Three lines, broken at the spaces, and one for the frame; cut every 30 letters it would be two.
  expect(silentHeight(block, reading.lines, 30, false)).toBe(4)
  expect(silentHeight(block, reading.lines, 30, true)).toBe(2)
})

test('in the window, code takes the lines counted for it: cut at the last while it comes in, then never fewer', () => {
  const text = `${Array.from({ length: 5 }, (_, i) => `Paragraph ${i}.`).join('\n\n')}\n\n\`\`\`\none\ntwo\nthree\n\`\`\`\n\n${Array.from({ length: 6 }, (_, i) => `Later ${i}.`).join('\n\n')}`
  const reading = parse(text)
  const heights = placesIn(reading).flatMap(place => {
    const view = windowOf(reading, place.sentence.block, place.lit, 60, false)
    if (view.kind !== 'window') throw new Error('no window')
    const drawn = drawWindow(UI_TABLE, eventOn('vscode', text), place, penOf(UI_TABLE, false, LOOKS[0] as Now), view) as unknown as Node
    const holders = allOf(drawn, 'Box').filter(box => (box.children ?? []).some(child => typeof child !== 'string' && child.type === 'Box' && (child.children ?? []).some(inner => typeof inner !== 'string' && inner.type === 'Markdown')))
    // Cut, not squeezed: what it holds keeps its own height.
    for (const holder of holders) for (const child of holder.children ?? []) if (typeof child !== 'string') expect(child.props?.flexShrink).toBe(0)
    return holders.map(({ props }) => (props?.minHeight === undefined ? `cut at ${String(props?.height)}` : `at least ${String(props.minHeight)}`))
  })
  expect(heights).toContain('at least 4')
  expect(heights.some(height => /^cut at [123]$/.test(height))).toBe(true)
  expect(heights.every(height => height === 'at least 4' || /^cut at [123]$/.test(height))).toBe(true)
})
