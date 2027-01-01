import { expect, test } from 'claude-code/testing'

import { inline, markOf, parse, piecesOf, sayable, splitNested, splitSentences, terminalMarker, wordsOf } from '../hooks/text'

const said = (markdown: string) => parse(markdown).sentences.map(s => s.speech)

test('a paragraph is read sentence by sentence', () => {
  expect(said('It works. Does it? Yes! Fine…\nAnother line here.')).toEqual([
    'It works.',
    'Does it?',
    'Yes!',
    'Fine…',
    'Another line here.',
  ])
})

test('abbreviations, decimals, file names and lowercase do not end a sentence', () => {
  expect(said('See e.g. Python 3.12 in register.tsx. Dr. Smith said no. it goes on.')).toEqual([
    'See for example Python 3.12 in register dot tsx.',
    'Dr. Smith said no. it goes on.',
  ])
})

test('abbreviations of the law, of numbers and of names do not end a sentence', () => {
  expect(said('See Hadley v. Baxendale, Amendment No. 4 and the U.S. Supreme Court. It is in the U.S. The rest is not. The answer is no. Then we go.')).toEqual([
    'See Hadley versus Baxendale, Amendment number 4 and the U.S. Supreme Court.',
    'It is in the U.S.',
    'The rest is not.',
    'The answer is no.',
    'Then we go.',
  ])
  // "No." answers a question; before a count of things it is no number.
  expect(said('Does this break anything? No. 214 tests pass.')).toEqual(['Does this break anything?', 'No.', '214 tests pass.'])
  expect(said('No. 5: the last one.')).toEqual(['number 5: the last one.'])
  expect(said('Open the app. 3 files changed.')).toEqual(['Open the app.', '3 files changed.'])
  expect(said('Das ist neu, z. B. Müller hat es auf S. 10 im Buch gezeigt.')).toEqual(['Das ist neu, zum Beispiel Müller hat es auf S. 10 im Buch gezeigt.'])
})

test('what is said of what is skipped adds no sentence and moves none', () => {
  const where = (markdown: string, saysSkips: boolean) => parse(markdown, undefined, saysSkips).sentences.map(s => [s.block, s.start, s.end, s.language])
  for (const markdown of [
    // An address and a hash: nothing is said of the line without the cues.
    '- https://x.org/1841 (b96ef01)\n- See https://x.org/1841 (b96ef01)',
    '![a picture](x.png) 637ce7e\n\nThe rest.',
    '- [x] https://x.org\n- [ ] Second\n\n```\ncode\n```\n\nLe fichier est ici : https://x.org et il est prêt.',
  ]) {
    expect(where(markdown, true)).toEqual(where(markdown, false))
  }
})

test('a word that ends in a letter of two units is lit whole', () => {
  const [block] = parse('The word a𝕏 (𝕏) ends.').blocks
  const [sentence] = parse('The word a𝕏 (𝕏) ends.').sentences
  const text = block!.runs.map(r => r.text).join('')
  expect(wordsOf(block!, sentence!).map(([from, to]) => text.slice(from, to))).toEqual(['The', 'word', 'a𝕏', '𝕏', 'ends'])
})

test('code blocks, tables, rules and display maths are drawn but never read', () => {
  const reading = parse(['Before.', '', '```ts', 'const x = 1. Not read.', '```', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '---', '', '$$', 'x = 1', '$$', '', 'After.'].join('\n'))
  expect(reading.sentences.map(s => s.speech)).toEqual(['Before.', 'After.'])
  expect(reading.blocks.map(b => b.kind)).toEqual(['text', 'silent', 'silent', 'silent', 'silent', 'text'])
})

test('what is skipped is named, in the language read, by the sentence before it', () => {
  const reply = [
    '![a diagram](x.png)', '', 'To finish, run this:', '', '```bash', 'npm install', 'npm test', '```', '', 'See https://x.org now.',
    '', '| a | b |', '|---|---|', '| 1 | 2 |', '| 3 | 4 |', '', '---', '', '1. First', '2. [x] Second', '3. [ ] Third', '', '$$', 'x = 1', '$$',
  ].join('\n')
  const told = parse(reply, undefined, true)
  expect(told.sentences.map(s => s.speech)).toEqual([
    'To finish, run this: Commands to run, 2 lines.',
    'See link now. Table, 2 rows.',
    '1: First',
    '2: Done: Second',
    '3: To do: Third. Formula.',
  ])
  // Only what is said changes: the sentences lit, and their number, stay the same.
  const silent = parse(reply)
  expect(silent.sentences.map(s => s.speech)).toEqual(['To finish, run this:', 'See now.', 'First', 'Second', 'Third'])
  expect(told.sentences.map(s => [s.block, s.start, s.end])).toEqual(silent.sentences.map(s => [s.block, s.start, s.end]))

  const speech = (markdown: string) => parse(markdown, undefined, true).sentences.map(s => s.speech)
  // Before the first sentence, what is skipped is named by that one.
  expect(speech('```\nok\n```\n\nIt returns one.')).toEqual(['Code, 1 line. It returns one.'])
  expect(speech('Voici le résultat de la commande que vous avez demandée\n\n```\nok\n```')).toEqual([
    'Voici le résultat de la commande que vous avez demandée. Code, 1 ligne.',
  ])
  // Nothing but code: nothing to read, so nothing to say.
  expect(speech('```\nok\n```')).toEqual([])
})

test('a code block is named by its language, and a shell\'s as commands to run', () => {
  const cue = (mark: string, code = 'a\nb\nc', before = 'See this:') => parse(`${before}\n\n\`\`\`${mark}\n${code}\n\`\`\``, undefined, true).sentences[0]!.speech.slice(before.length + 1)
  expect(cue('ts')).toBe('3 lines of TypeScript.')
  expect(cue('python title="a.py"', 'x = 1')).toBe('1 line of Python.')
  expect(cue('c++')).toBe('3 lines of C++.')
  for (const mark of ['', 'text', 'diff', 'mermaid']) expect(cue(mark)).toBe('Code, 3 lines.')
  // A comment, and a line that goes on from the one before, are no commands of their own.
  expect(cue('bash', 'npm test')).toBe('A command to run.')
  expect(cue('sh', '# First\n\ndocker run \\\n  --rm app')).toBe('A command to run.')
  expect(cue('bash')).toBe('Commands to run, 3 lines.')
  expect(cue('bash', '#!/bin/bash\nset -e')).toBe('2 lines of shell.')

  const french = 'Voici le résultat de la commande que vous avez demandée:'
  expect(cue('ts', undefined, french)).toBe('3 lignes de TypeScript.')
  expect(cue('bash', 'npm test', french)).toBe('Une commande à lancer.')
  expect(cue('ts', undefined, 'Hier ist die Datei, die ich für dich geändert habe:')).toBe('3 Zeilen TypeScript.')
})

test('lines with bars and no rule under them are text, not a table', () => {
  expect(said('|x| is the size of x.')).toEqual(['|x| is the size of x.'])
})

test('headings, list items and quotes are blocks of their own, with their markers', () => {
  const reading = parse('## Title\n\n- one\n- two **bold**\n  3. nested\n- [x] done\n\n> quoted')
  expect(reading.blocks.map(b => [b.marker, b.indent, b.isHeading, b.isQuote])).toEqual([
    ['', 0, true, false],
    ['• ', 0, false, false],
    ['• ', 0, false, false],
    ['3. ', 2, false, false],
    ['• ☑ ', 0, false, false],
    ['', 0, false, true],
  ])
  expect(reading.sentences.map(s => s.speech)).toEqual(['Title', 'one', 'two bold', 'nested', 'done', 'quoted'])
})

test('inline marks become styles; link texts are read, URLs and images are not', () => {
  const runs = inline('A **bold** `code` [link](https://x.org) https://y.org ![alt](i.png) snake_case end')
  expect(runs.map(r => [r.text, Object.keys(r.style).join(','), r.isSilent === true])).toEqual([
    ['A ', '', false],
    ['bold', 'isBold', false],
    [' ', '', false],
    ['code', 'isCode', false],
    [' ', '', false],
    ['link', 'isLink', false],
    [' ', '', false],
    ['https://y.org', 'isLink', true],
    [' ', '', false],
    ['alt', '', true],
    [' snake_case end', '', false],
  ])
  expect(said('Read [the guide](https://x.org) at https://y.org now.')).toEqual(['Read the guide at now.'])
})

test('a long sentence is cut at the clause nearest its middle', () => {
  const long =
    'This sentence is long enough to be split because it keeps going for quite a while, and then it goes on further still with more and more words until it is too long to wait for.'
  const parts = splitSentences(long).map(([a, b]) => long.slice(a, b))
  expect(parts).toEqual([
    'This sentence is long enough to be split because it keeps going for quite a while,',
    'and then it goes on further still with more and more words until it is too long to wait for.',
  ])
})

test('the first sentence of a reply, when it is long, is read in two pieces, lit one after the other', () => {
  const pieces = (markdown: string, voice?: 'own', saysSkips?: boolean) => {
    const { blocks, sentences } = parse(markdown, voice, saysSkips)
    return sentences.map(s => blocks[s.block]!.runs.map(run => run.text).join('').slice(s.start, s.end))
  }
  const long = 'I looked at the cache and found two separate problems, and both of them come from last week.'
  const cut = ['I looked at the cache and found two separate problems,', 'and both of them come from last week.']
  expect(pieces(`${long} ${long}`)).toEqual([...cut, long])
  // The same where what is skipped is said, and with a voice of one's own.
  expect(pieces(`${long} ${long}`, undefined, true)).toEqual([...cut, long])
  expect(pieces(`${long} ${long}`, 'own')).toEqual([...cut, long])
  expect(said(long)).toEqual(cut)
  expect(pieces(`# Result\n\n${long}`)).toEqual(['Result', long])

  const { blocks, sentences } = parse(long)
  const lights = sentences.map(s => wordsOf(blocks[0]!, s).map(([from, to]) => long.slice(from, to)).join(' '))
  expect(lights).toEqual(['I looked at the cache and found two separate problems', 'and both of them come from last week'])
})

test('a first sentence stays whole where it is short, or has no good place to be cut', () => {
  for (const text of [
    'I looked at the cache, and both of the problems come from last week.',
    // No pause at all; one that leaves too short a piece; and those within brackets, quotation marks, code and a date.
    'I looked at the cache and found two separate problems and both of them come from last week.',
    'Done, and both of the separate problems that I found in the cache come from the last week.',
    'I looked at the cache of the page (the old one, the new one and the shared one) for problems.',
    'I looked at the cache and it says “the page is old, so it is made again” for both problems.',
    'I looked at the cache of the page and ran `check oldPage, newPage, sharedPage` for problems.',
    'Both of the problems come from the change of November 12, 2026 and from the one made after it.',
  ]) expect(parse(text).sentences.map(s => [s.start, s.end])).toEqual([[0, text.replace(/`/g, '').length]])
})

test('text is made easier to say', () => {
  expect(sayable('A → B & C, ~3 s, 2× faster 🎉')).toBe('A to B and C, about 3 seconds, 2 times faster')
})

test('a sentence is lit across the runs it spans, and nothing else', () => {
  const reading = parse('One **two. Three** four.')
  const [, second] = reading.sentences
  const block = reading.blocks[0]
  if (second === undefined || block === undefined) throw new Error('no second sentence')
  expect(piecesOf(block, second.start, second.end).map(p => [p.text, p.isLit])).toEqual([
    ['One ', false],
    ['two. ', false],
    ['Three', true],
    [' four.', true],
  ])
  // What comes before the lit sentence has been read; what comes after it is ahead.
  const [first] = reading.sentences
  if (first === undefined) throw new Error('no first sentence')
  expect(piecesOf(block, first.start, first.end).map(p => [p.text, p.isLit, p.isAhead])).toEqual([
    ['One ', true, false],
    ['two.', true, false],
    [' Three', false, true],
    [' four.', false, true],
  ])
})

test('the mark tells two texts apart and stays the same for one text', () => {
  expect(markOf('Hello there.')).toBe(markOf('Hello there.'))
  expect(markOf('Hello there.')).not.toBe(markOf('Hello here.'))
  // As it is drawn, and as Claude Code gives it when the turn ends.
  expect(markOf('Hello there.\n')).toBe(markOf('Hello there.'))
})

/** The shown word each spoken word of a sentence lights. */
function lights(markdown: string, index = 0): string[] {
  const reading = parse(markdown)
  const sentence = reading.sentences[index]!
  const block = reading.blocks[sentence.block]!
  const text = block.runs.map(r => r.text).join('')
  return wordsOf(block, sentence).map(([from, to]) => text.slice(from, to))
}

test('each spoken word lights the word it is shown as, without the marks around it', () => {
  expect(lights('It works, **really** well.')).toEqual(['It', 'works', 'really', 'well'])
  // Said "register dot tsx": the three words light the one file name.
  expect(lights('Open register.tsx, then read 42 lines (see e.g. [the docs](https://x.io/a)).')).toEqual([
    'Open', 'register.tsx', 'register.tsx', 'register.tsx', 'then', 'read', '42', 'lines', 'see', 'e.g', 'e.g', 'the', 'docs',
  ])
  // A URL is not read, so it is never lit.
  expect(lights('Read https://example.com/page now.')).toEqual(['Read', 'now'])
  expect(lights('Ranges like 1-3 work.')).toEqual(['Ranges', 'like', '1-3', '1-3', '1-3', 'work'])
  // The second sentence of a paragraph: offsets in the paragraph, not the sentence.
  expect(lights('One here. Two there.', 1)).toEqual(['Two', 'there'])
})

test('a formula keeps its marks: they are not Markdown\'s', () => {
  const shown = (markdown: string) => parse(markdown).blocks[0]!.runs.map(r => [r.text, Object.keys(r.style).join(',')])
  for (const text of ['The sum $x_{i}$ and $y_{j}$ here.', 'So $a*b*c$ works.', 'The norm $\\|x\\|$ is small.', 'Let $x<b$ and $c>d$ be.', 'Some H$_{2}$O and H$_{2}$O.']) {
    expect(shown(text)).toEqual([[text, '']])
  }
  // Markdown around one still works, and code, escapes and addresses win over it.
  expect(shown('**So $x_{i}$** and *$y_{j}$* end.')).toEqual([['So $x_{i}$', 'isBold'], [' and ', ''], ['$y_{j}$', 'isItalic'], [' end.', '']])
  expect(shown('Run `$a_b*$` or `$c_d*$` now.').map(([text]) => text)).toEqual(['Run ', '$a_b*$', ' or ', '$c_d*$', ' now.'])
  expect(shown('See [$x_1$ here](https://x.org/a_$b) now.')).toEqual([['See ', ''], ['$x_1$ here', 'isLink'], [' now.', '']])
  expect(said('We get $\\sum_{j} w_j x_{ij}$, where $\\mathbf{w}_j$ is a weight.')).toEqual(['We get the sum over j of w j x i j, where w j is a weight.'])
  expect(said('The norm $\\|x\\|$ and the set $\\{x_1, x_2\\}$.')).toEqual(['The norm the norm of x and the set x 1, x 2.'])
  expect(said('So $a*b*c$ works.')).toEqual(['So eh times b times c works.'])
  // One escaped for Markdown is given by Markdown.
  expect(said('So $J\\_T = \\\\int\\_0^T w$ here.')).toEqual(['So J T equals the integral from 0 to T of w here.'])
  // The sentence and the words lit are those of the text that is drawn.
  expect(lights('So $x_{i} + 1$ is *very* big.')).toEqual(['So', 'x_{i', 'x_{i', '+', '1', 'is', 'very', 'big'])
})

test('a sentence is not cut inside a formula', () => {
  const formula = '$f(x, y) = \\mathrm{softmax}(x, y), \\quad x > 0, \\quad y > 0! \\quad z_{i}$'
  const long = `For every step of the run, and for every model that we have tried in this project so far, ${formula}, which holds for all of them and for all of the others too.`
  expect(splitSentences(long).map(([a, b]) => long.slice(a, b)).every(part => (part.match(/\$/g) ?? []).length % 2 === 0)).toBe(true)
  const { blocks, sentences } = parse(`It works. ${long}`)
  const text = blocks[0]!.runs.map(r => r.text).join('')
  expect(sentences.map(s => text.slice(s.start, s.end)).join(' ')).toBe(text)
  expect(sentences.every(s => !/[\\$]/.test(s.speech))).toBe(true)
})

test('money and the shell\'s $ are not formulas, and the Markdown between them is read', () => {
  const text = (markdown: string) => parse(markdown).blocks[0]!.runs.map(r => r.text).join('')
  expect(text('It costs $5, *not* $6, and **$7** or _$8_.')).toBe('It costs $5, not $6, and $7 or $8.')
  expect(text('Set $HOME_DIR, *then* $PATH_TWO and $a*$b*$c.')).toBe('Set $HOME_DIR, then $PATH_TWO and $a$b$c.')
  expect(text('It is ~$5 *(was $9)* or ($3 + *$4*).')).toBe('It is ~$5 (was $9) or ($3 + $4).')
  expect(text('Use "$HOME/*.ts" and "$TMP"/*.js.')).toBe('Use "$HOME/.ts" and "$TMP"/.js.')
  expect(text('It is \\$x_{i} or _y_\\$ here.')).toBe('It is $x_{i} or y$ here.')
})

test('each sentence is read in its own language, the reply\'s to begin with', () => {
  const languages = (markdown: string, voice?: 'own') => parse(markdown, voice).sentences.map(s => `${s.language}: ${s.speech}`)
  const mixed = 'Here is the translation you asked for.\n\n> Bonjour à tous. Nous avons corrigé le problème et les tests passent.\n\n- Parfait.\n- Les fichiers sont prêts.\n\nLet me know if you want anything changed.'
  expect(languages(mixed)).toEqual([
    'en: Here is the translation you asked for.',
    'fr: Bonjour à tous.',
    'fr: Nous avons corrigé le problème et les tests passent.',
    // Too short to tell: the language before it.
    'fr: Parfait.',
    'fr: Les fichiers sont prêts.',
    'en: Let me know if you want anything changed.',
  ])
  // A French reply starts in French, short as its first sentence is.
  expect(languages("J'ai corrigé. Le lecteur attend maintenant la fin du clip avant de jouer le suivant, et les tests passent.")[0]).toBe("fr: J'ai corrigé.")
  // Code is said in English, and does not decide the language; a file's name is said in the sentence's.
  const coded = parse('Le test `a != b` passe maintenant dans `reader.ts:42` pour tous les cas.').sentences[0]
  expect(coded?.speech).toBe('Le test eh is not b passe maintenant dans reader point ts, ligne 42 pour tous les cas.')
  expect(coded?.english).toEqual([[2, 6]])
  // A speech server of the user's own: every sentence English, as it is.
  expect(languages(mixed, 'own').every(line => line.startsWith('en: '))).toBe(true)
})

test('a reply that changes between several languages is followed sentence by sentence', () => {
  const languages = (markdown: string) => parse(markdown).sentences.map(s => s.language)
  const reply = [
    'Here are the three translations you asked for.',
    '',
    '- French: Le fichier a été enregistré et les tests passent.',
    '- Spanish: El archivo se ha guardado y las pruebas pasan.',
    '- German: Die Datei wurde gespeichert und die Tests sind grün.',
    '- Italian: Il file è stato salvato e i test passano.',
    '',
    'Let me know if you need another language.',
  ].join('\n')
  // Each label is said in English, the words it names the language of in their own voice.
  expect(languages(reply)).toEqual(['en', 'en', 'fr', 'en', 'es', 'en', 'de', 'en', 'it', 'en'])
  // A sentence in Devanagari is Hindi, and English comes back after it.
  expect(languages('मैंने लूप बदल दिया है। The tests pass now.')).toEqual(['hi', 'en'])
  // Spanish and Portuguese, which share most short words: a level sentence keeps the one heard.
  expect(languages('Aquí está la versión que pediste para el proyecto. Todo está listo para continuar con la prueba.')).toEqual(['es', 'es'])
})

test('a script no voice reads is left out, and a sentence mostly in it is not read', () => {
  const said = (markdown: string) => parse(markdown).sentences.map(s => s.speech)
  expect(said('The word 日本 means Japan.')).toEqual(['The word means Japan.'])
  expect(said('ループを変更しました。 It works now.')).toEqual(['It works now.'])
  // German writes a date "15. November": its dot ends no sentence.
  expect(said('Wir haben das am 15. November behoben, und es läuft.')).toEqual(['Wir haben das am fünfzehnten November behoben, und es läuft.'])
  // Hindi ends a sentence with a danda.
  expect(said('यह ठीक है। यह भी ठीक है।')).toEqual(['यह ठीक है।', 'यह भी ठीक है।'])
})

test('a sentence that changes language at a comma is read in two parts, each in its own', () => {
  const units = (markdown: string) => parse(markdown).sentences.map(s => `${s.language}: ${s.speech}`)
  expect(units("My friend from Lyon leaned over and whispered, c'est plus facile que tu ne le crois. I laughed.")).toEqual([
    'en: My friend from Lyon leaned over and whispered,',
    "fr: c'est plus facile que tu ne le crois.",
    'en: I laughed.',
  ])
  // Short clauses go with the clause beside them: "Later, during lunch," with the English one.
  expect(units('Later, during lunch, our classmate joined us and added, la práctica hace al maestro, y nunca hay que rendirse.')).toEqual([
    'en: Later, during lunch, our classmate joined us and added,',
    'es: la práctica hace al maestro, y nunca hay que rendirse.',
  ])
  // Too few words to tell leave a sentence whole.
  expect(units('Entre nous, the vis-à-vis of the deus ex machina was a faux pas.')).toEqual(['en: Entre nous, the vis-à-vis of the deus ex machina was a faux pas.'])
})

test('words a sentence sets apart in another language are read in that language\'s voice', () => {
  const units = (markdown: string) => parse(markdown).sentences.map(s => `${s.language}: ${s.speech}`)
  // In quotation marks of any kind, parentheses, brackets, bold, italics.
  expect(units('The error says "le fichier est introuvable", which means the file was not found.')).toEqual([
    'en: The error says',
    'fr: "le fichier est introuvable"',
    'en: which means the file was not found.',
  ])
  expect(units('The placeholder reads „Bitte geben Sie Ihr Passwort ein“ on the login page.').map(u => u.slice(0, 2))).toEqual(['en', 'de', 'en'])
  expect(units('I kept the wording (el usuario no tiene permisos para ver esta página) as it was.').map(u => u.slice(0, 2))).toEqual(['en', 'es', 'en'])
  expect(units('The French message [Le mot de passe est incorrect, veuillez réessayer] is old.').map(u => u.slice(0, 2))).toEqual(['en', 'fr', 'en'])
  expect(units('The banner shows **No hay conexión a internet** when the probe fails.').map(u => u.slice(0, 2))).toEqual(['en', 'es', 'en'])
  expect(units("As the comment puts it, *C'est la vie, on ne peut rien y faire*, and the bug stayed.").map(u => u.slice(0, 2))).toEqual(['en', 'fr', 'en'])
  // A quotation alone in its sentence, a few words of comment after it.
  expect(units('1. "Je suis crevé." — familiar.')).toEqual(['fr: "Je suis crevé."', 'en: — familiar.'])
  // Two words set apart are a loanword or a name, said as the sentence is.
  expect(units('That felt like *déjà vu*, a real *tour de force*.')).toEqual(['en: That felt like déjà vu, a real tour de force.'])
  expect(units('He said "merci beaucoup" and left; she played "La Vie en rose".').map(u => u.slice(0, 2))).toEqual(['en'])
  expect(units('Click "Save all changes", then close the "Privacy and security" window.').map(u => u.slice(0, 2))).toEqual(['en'])
})

test('English set apart in a sentence of another language is said in its voice, by English rules', () => {
  const quoted = parse("L'erreur « Cannot read properties of undefined » vient de la ligne 42.").sentences
  expect(quoted.map(s => s.language)).toEqual(['fr'])
  expect(quoted[0]?.speech).toBe("L'erreur « Cannot read properties of undefined » vient de la ligne 42.")
  expect(quoted[0]?.english).toEqual([[2, 7]])
  const bold = parse('Cliquez sur **Save all changes**, puis fermez la fenêtre.').sentences
  expect(bold.map(s => [s.language, s.english])).toEqual([['fr', [[2, 5]]]])
})

test('a label naming a language says what the words after it are in', () => {
  const units = (markdown: string) => parse(markdown).sentences.map(s => `${s.language}: ${s.speech}`)
  expect(units('- **French:** Fichier introuvable\n- **Spanish:** Archivo no encontrado\n- `nl`: Bestand niet gevonden')).toEqual([
    'en: French:',
    'fr: Fichier introuvable',
    'en: Spanish:',
    'es: Archivo no encontrado',
    'en: nl:',
    'nl: Bestand niet gevonden',
  ])
  // A label in the reply's own language, before English.
  expect(units('Voici les traductions :\n\n- Anglais : File not found\n- Espagnol : Archivo no encontrado').map(u => u.slice(0, 2))).toEqual(['fr', 'fr', 'en', 'fr', 'es'])
  // A label that ends its sentence, or a heading, names the language of what comes after it.
  expect(units('### French\n\n- Fichier introuvable\n\n### German\n\n- Datei nicht gefunden\n\nBoth files are ready to commit.')).toEqual([
    'en: French',
    'fr: Fichier introuvable',
    'en: German',
    'de: Datei nicht gefunden',
    'en: Both files are ready to commit.',
  ])
  expect(units('Here is the Spanish version:\n\n> Tu pedido ha sido enviado.').map(u => u.slice(0, 2))).toEqual(['en', 'es'])
  // What reads as English after a label stays English: a status, not a translation.
  expect(units('- **French:** done\n- **German:** 12 strings missing').map(u => u.slice(0, 2))).toEqual(['en', 'en'])
  expect(units('French: the catalog is complete and all 240 strings are translated.').map(u => u.slice(0, 2))).toEqual(['en'])
})

test('the terminal marks list items as its Markdown does', () => {
  expect(terminalMarker('• ')).toBe('- ')
  expect(terminalMarker('• ☐ ')).toBe('- [ ] ')
  expect(terminalMarker('• ☑ ')).toBe('- [x] ')
  expect(terminalMarker('2. ')).toBe('2. ')
  expect(terminalMarker('3. ☐ ')).toBe('3. [ ] ')
  expect(terminalMarker('')).toBe('')
})

test('items nested under the one being read are cut off the rest, dedented, with their indent', () => {
  expect(splitNested('   - Heart\n     - Emma\n- [ ] Try it.\n\nDone.')).toEqual({
    nested: '- Heart\n  - Emma',
    indent: 3,
    rest: '- [ ] Try it.\n\nDone.',
    isGap: false,
  })
  // A blank line before the rest is kept, for the terminal's blank row.
  expect(splitNested('  - One\n\nAfter.')).toEqual({ nested: '- One', indent: 2, rest: 'After.', isGap: true })
  // Nested to the end of the reply: no rest.
  expect(splitNested('\t- Deep')).toEqual({ nested: '- Deep', indent: 4, rest: '', isGap: false })
  // Anything that does not open with a nested item is left whole: a paragraph, a top-level item,
  // a quote, a table, a paragraph indented a little.
  for (const after of ['Next paragraph.', '- Top item', '> Quote', '| a | b |', '  Indented text.']) {
    expect(splitNested(after)).toEqual({ nested: '', indent: 0, rest: after, isGap: false })
  }
})
