import { expect, test } from 'claude-code/testing'

import { parse, wordsOf } from '../hooks/text'
import { markSecrets, say, sayable, sayCode, sayMath } from '../hooks/speech'

const said = (markdown: string) => parse(markdown).sentences.map(s => s.speech)

/** Each spoken word of a text's only sentence, and the shown word it lights. */
const lit = (markdown: string) => {
  const { blocks, sentences: [sentence] } = parse(markdown)
  const block = blocks[sentence!.block]!
  const text = block.runs.map(run => run.text).join('')
  const words = wordsOf(block, sentence!)
  return sentence!.speech.split(' ').map((word, i) => `${word} > ${text.slice(...words[i]!)}`)
}

test('paths are read as their file name, and file names with "dot"', () => {
  expect(said('Open `hooks/reader.ts` and setup.sh, not `.gitignore`.')).toEqual(['Open reader dot ts and setup dot sh, not dot gitignore.'])
  expect(sayable('Look in ~/.local/share/readalong today.')).toBe('Look in readalong today.')
  expect(sayable('It needs read/write access and/or both, 50/50.')).toBe('It needs read write access and or both, 50/50.')
})

test('a name too long to say becomes what a person would say: the file, the folder', () => {
  expect(said('Open `2026-11-12-session-export-final.json` now.')).toEqual(['Open the JSON file now.'])
  expect(sayable('I edited the read-button-player-controls.tsx file and text.ts.')).toBe('I edited the TypeScript file and text dot ts.')
  expect(sayable('It is in ~/.vscode/extensions/anthropic.claude-code-2.1.322-linux-x64/ today.')).toBe('It is in the folder today.')
  expect(sayable('Keep read-button.test.tsx as is.')).toBe('Keep read-button dot test dot tsx as is.')
  expect(sayable('Session 9db4eb03-5c5e-4f8f-93bb-04381d594df2 ended.')).toBe('Session ended.')
})

test('a file reference says its line', () => {
  expect(sayable('See reader.ts:307 for the wait.')).toBe('See reader dot ts, line 307 for the wait.')
  expect(sayable('Edit register.tsx:70-80 next.')).toBe('Edit register dot tsx, lines 70 to 80 next.')
})

test('numbers: ranges, dates, units, speed-ups, money, powers of ten', () => {
  expect(sayable('Use 2-3 minutes, about 10–20 ms.')).toBe('Uze 2 to 3 minutes, about 10 to 20 milliseconds.')
  expect(sayable('The date is 2026-11-12.')).toBe('The date is November 12, 2026.')
  expect(sayable('It takes 1 s and 830 MB.')).toBe('It takes 1 second and 830 megabytes.')
  expect(sayable('From 0.5x to 2x on a 1920x1080 screen.')).toBe('From 0.5 times to 2 times on a 1920 by 1080 screen.')
  expect(sayable('It costs $5, or $1.')).toBe('It costs 5 dollars, or 1 dollar.')
  expect(sayable('The rate is 1e-4.')).toBe('The rate is 1 times 10 to the minus 4.')
})

test('a capital A after the first word is the letter, not the article', () => {
  expect(said('Let A be the matrix. Pick option A. A new file was added.')).toEqual([
    'Let eh be the matrix.',
    'Pick option eh.',
    'A new file was added.',
  ])
})

test('abbreviations, complexity, issue numbers and commit hashes', () => {
  expect(sayable('Compare A vs. B, w.r.t. speed.')).toBe('Compare eh versus B, with respect to speed.')
  expect(sayable('It runs in O(n log n), not O(n^2).')).toBe('It runs in big O of n log n, not big O of n squared.')
  expect(sayable('See issue #42; commit 637ce7e is pushed.')).toBe('See issue number 42; commit is pushed.')
})

test('an aside in parentheses is said between commas', () => {
  expect(sayable('The voice (Kokoro) runs locally.')).toBe('The voice, Kokoro, runs locally.')
  expect(sayable('It is local (see below).')).toBe('It is local, see below.')
})

test('code spans: operators as words, calls by name, a variable a as the letter', () => {
  expect(sayCode('a == b')).toBe('eh equals b')
  expect(sayCode('a != b && c || d')).toBe('eh is not b and c or d')
  expect(sayCode('warmUp()')).toBe('warmUp')
  expect(sayCode('x -> y')).toBe('x to y')
  expect(sayCode('claude plugin test .')).toBe('claude plugin test dot')
  expect(sayable('In the 1990s it took 10s.')).toBe('In the 1990s it took 10s.')
})

test('inline maths is read as a lecturer would', () => {
  expect(said('Then $x^2 + 1$ appears.')).toEqual(['Then x squared plus 1 appears.'])
  expect(sayMath('\\frac{1}{n}\\sum_{i=1}^{n} x_i \\le \\alpha')).toBe('1 over n the sum from i equals 1 to n of x i is at most alpha')
  expect(sayMath('\\sqrt{a+b}')).toBe('the square root of eh plus b')
  expect(sayMath('f(x) = e^{-x}')).toBe('f of x equals e to the minus x')
  expect(sayable('It costs $5 and $10 today.')).toBe('It costs 5 dollars and 10 dollars today.')
})

test('in a French sentence, the marks are said in French words', () => {
  const fr = (text: string) => sayable(text, 'fr')
  expect(fr('Voir reader.ts:42 et register.tsx:70-80 dans hooks/reader.ts.')).toBe('Voir reader point ts, ligne 42 et register point tsx, lignes 70 à 80 dans reader point ts.')
  expect(fr("J'ai modifié le read-button-player-controls.tsx et le fichier session-export-final-v3.json.")).toBe("J'ai modifié le fichier TypeScript et le fichier JSON.")
  expect(fr("C'est dans ~/.vscode/extensions/anthropic.claude-code-2.1.322-linux-x64/ aujourd'hui.")).toBe("C'est dans le dossier aujourd'hui.")
  expect(fr('Le 2026-11-15, il faut 2-3 minutes, environ 10–20 ms et 830 MB.')).toBe('Le 15 novembre 2026, il faut 2 à 3 minutes, environ 10 à 20 millisecondes et 830 méga-octets.')
  expect(fr('Le 2025-03-01, 1 s et 1,5 Go.')).toBe('Le 1er mars 2025, 1 seconde et 1,5 giga-octet.')
  expect(fr('De 0.5x à 2x sur un écran 1920x1080, soit ~3 s (voir ci-dessous).')).toBe('De 0.5 fois à 2 fois sur un écran 1920 par 1080, soit environ 3 secondes, voir ci-dessous.')
  // An equation is English in every sentence: "big O of n squared".
  expect(fr('Comparer A vs. B, p. ex. en O(n^2), c.-à-d. lent ; ticket #42, cf. le README.')).toBe("Comparer A contre B, par exemple en big O of n squared, c'est-à-dire lent; ticket numéro 42, voir le README.")
  expect(fr('Le taux est 1e-4, et A → B & C.')).toBe('Le taux est 1 times 10 to the minus 4, et A vers B et C.')
  // French writes no decades as "the 1990s": 10s is ten seconds.
  expect(fr('Cela a pris 10s.')).toBe('Cela a pris 10 secondes.')
})

test('equations are said in English in every sentence, and the sentence says which words they are', () => {
  expect(say('Si $x^2 + y^2 = r^2$, alors c\'est un cercle.', 'fr')).toEqual({
    speech: "Si x squared plus y squared equals r squared, alors c'est un cercle.",
    english: [[1, 9]],
  })
  expect(say('Le coût est en O(n^2) et 1e-4 par appel.', 'fr')).toEqual({
    speech: 'Le coût est en big O of n squared et 1 times 10 to the minus 4 par appel.',
    english: [[4, 9], [10, 17]],
  })
  // In an English sentence nothing is held aside: all of it is English.
  expect(say('If $x^2 = 4$, then x is 2.')).toEqual({ speech: 'If x squared equals 4, then x is 2.', english: [] })
  expect(sayMath('\\frac{a}{b}')).toBe('eh over b')
})

test('in a Spanish, Italian, Portuguese, German or Dutch sentence, the marks are said in its words', () => {
  expect(sayable('Mira reader.ts:42 y el 2026-11-15, unos 830 MB en 2-3 s.', 'es')).toBe('Mira reader punto ts, línea 42 y el 15 de noviembre de 2026, unos 830 megabytes en 2 a 3 segundos.')
  expect(sayable('Vedi reader.ts:42 e il 2026-11-01, circa 1 s, p.es. 10 px.', 'it')).toBe('Vedi reader punto ts, riga 42 e il primo novembre 2026, circa 1 secondo, per esempio 10 pixel.')
  expect(sayable('Veja reader.ts:42 em 2026-11-15, uns $5.', 'pt')).toBe('Veja reader ponto ts, linha 42 em 15 de novembro de 2026, uns 5 dólares.')
  expect(sayable('Siehe reader.ts:42-48, z.B. am 2026-11-15, 1920x1080 und 3 s.', 'de')).toBe('Siehe reader Punkt ts, Zeilen 42 bis 48, zum Beispiel am fünfzehnten November 2026, 1920 mal 1080 und 3 Sekunden.')
  // German writes a date "15. November": its day said as German says it, after "am" or not.
  expect(sayable('Am 15. November und am 1. März.', 'de')).toBe('Am fünfzehnten November und am ersten März.')
  expect(sayable('Zie reader.ts:42, bijv. 10 ms of 2 uur.', 'nl')).toBe('Zie reader punt ts, regel 42, bijvoorbeeld 10 milliseconden of 2 uur.')
  // A name too long to say: the file of its kind, in the sentence's words.
  expect(sayable('Ich habe read-button-player-controls.tsx geändert.', 'de')).toBe('Ich habe die TypeScript-Datei geändert.')
  expect(sayable('He cambiado el read-button-player-controls.tsx hoy.', 'es')).toBe('He cambiado el archivo TypeScript hoy.')
})

test('code is said in English words, whatever the sentence', () => {
  expect(sayCode('a != b && c || d')).toBe('eh is not b and c or d')
  expect(sayCode('claude plugin test .')).toBe('claude plugin test dot')
})

test('an equation written without $ is read as maths, in English, and its unit in the sentence language', () => {
  expect(sayable('Then v = d / t = 120 / 2 = 60 km/h.')).toBe('Then v equals d over t equals 120 over 2 equals 60 kilometers per hour.')
  expect(sayable('If x > 0 and y >= 2, then x + y > 2.')).toBe('If x is greater than 0 and y is at least 2, then x plus y is greater than 2.')
  expect(say('Alors v = 120 / 4 = 30 km/h.', 'fr')).toEqual({ speech: 'Alors v equals 120 over 4 equals 30 kilomètres par heure.', english: [[1, 7]] })
  // Without an equals sign or a comparison, it is not one: a range, a date, a ratio.
  expect(sayable('It takes 2-3 days, from 2026-11-15, at 120/2 or so.')).toBe('It takes 2 to 3 days, from November 15, 2026, at 120/2 or so.')
})

test('marks between words that are not maths are left as they are', () => {
  // Menus, arrows, types, code names and a slash between numbers.
  expect(sayable('Open Settings > Privacy > Microphone.')).toBe('Open Settings > Privacy > Microphone.')
  expect(sayable('It returns Array<string> here.')).toBe('It returns Array<string> here.')
  expect(sayable('Set n_items = 5 first.')).toBe('Set n_items = 5 first.')
  expect(sayable('Two words - like this - are an aside.')).toBe('Two words - like this - are an aside.')
  // A longer name may be a requirement or code: left as written. Names of one letter are maths.
  expect(sayable('It needs Python >= 3.12 to run.')).toBe('It needs Python >= 3.12 to run.')
  expect(sayable('Check that count != 0 first.')).toBe('Check that count != 0 first.')
  expect(sayable('So a^2 + b^2 = c^2, always.')).toBe('So eh squared plus b squared equals c squared, always.')
  expect(sayable('Here x1 = 2 * x0 - 1.')).toBe('Here x1 equals 2 times x0 minus 1.')
})

test('vs is said as versus; VS in capitals, as in VS Code, is spelled by the voice', () => {
  expect(sayable('Cats vs dogs.')).toBe('Cats versus dogs.')
  expect(sayable('Cats vs. dogs.')).toBe('Cats versus dogs.')
  expect(sayable('Vs. last year, it is faster.')).toBe('versus last year, it is faster.')
  expect(sayable('Open the reply in VS Code.')).toBe('Open the reply in VS Code.')
  expect(sayable('The VS Code extension draws it.')).toBe('The VS Code extension draws it.')
  expect(sayable('Les chats vs les chiens.', 'fr')).toBe('Les chats contre les chiens.')
  expect(sayable('Ouvrez-le dans VS Code.', 'fr')).toBe('Ouvrez-le dans VS Code.')
})

test('amounts of money: thousands, millions, ranges, and by the month', () => {
  expect(sayable('It costs $1,250,000 or $1.4M, down from $5-10 and $20K.')).toBe(
    'It costs 1,250,000 dollars or 1.4 million dollars, down from 5 to 10 dollars and 20 thousand dollars.',
  )
  expect(sayable('It raised $1.4 million, and US$3B in all.')).toBe('It raised 1.4 million dollars, and 3 billion dollars in all.')
  expect(sayable('Pay $5/month or $1.2M/year.')).toBe('Pay 5 dollars per month or 1.2 million dollars per year.')
  expect(sayable('El presupuesto es de $1.250.000 o $2 millones.', 'es')).toBe('El presupuesto es de 1.250.000 dólares o 2 millones de dólares.')
  // The currency named after it is the one that is said.
  expect(sayable('Son $50.000 COP.', 'es')).toBe('Son 50.000 pesos.')
  expect(sayable('Soit $1.5M pour les deux.', 'fr')).toBe('Soit 1,5 million de dollars pour les deux.')
})

test('an amount is said in the marks of its sentence, which its voice reads', () => {
  // "3,000" in a French sentence is three, and three noughts after the comma.
  expect(sayable('Soit $3,000, ou $1,250,000, ou $0.003.', 'fr')).toBe('Soit 3.000 dollars, ou 1.250.000 dollars, ou 0,003 dollar.')
  expect(sayable('São $1.4M, e R$1.200,00 ou R$ 1,5.', 'pt')).toBe('São 1,4 milhões de dólares, e 1.200,00 reais ou 1,5 reais.')
  expect(sayable('Het is $1.4M of $3,000.', 'nl')).toBe('Het is 1,4 miljoen dollar of 3.000 dollar.')
  expect(sayable('It is $50.000 COP, or $3.499 a gallon.')).toBe('It is 50,000 pesos, or 3.499 dollars a gallon.')
  // "mille dollars", without the "one" of English.
  expect(sayable('Soit $1K.', 'fr')).toBe('Soit mille dollars.')
  expect(sayable('It is $1K.')).toBe('It is 1 thousand dollars.')
})

test('an amount keeps its range, its count, and what it is for', () => {
  expect(sayable('Pay $5K–$10K, $1M-2M or $500K-1M.')).toBe('Pay 5 to 10 thousand dollars, 1 to 2 million dollars or 500 thousand to 1 million dollars.')
  expect(sayable('So 3 × $450.00, or $450 × 3.')).toBe('So 3 times 450.00 dollars, or 450 dollars times 3.')
  expect(sayable('Pay $75/hr, $5/mo or $5/user/month.')).toBe('Pay 75 dollars per hour, 5 dollars per month or 5 dollars per user per month.')
  // "real" names a currency in Portuguese alone.
  expect(sayable('We saved $5 real money.')).toBe('We saved 5 dollars real money.')
  expect(sayable('Soit 60 $/an, ou 1,4 M$ en tout.', 'fr')).toBe('Soit 60 dollars par an, ou 1,4 million de dollars en tout.')
})

test('the $ of the shell and of awk is neither maths nor money', () => {
  expect(said('Run `$HOME/$USER` and `PATH=$HOME/bin:$PATH`.')).toEqual(['Run $HOME $USER and PATH=$HOME bin:$PATH.'])
  expect(said("Use `awk '{print $1, $2}'` here.")).toEqual(["Uze awk '{print dollar 1, dollar 2}' here."])
})

test('a date in figures is said when its order is certain, and left as written when it is not', () => {
  expect(sayable('Due 03/15/2027, not 15/04/2027.')).toBe('Due March 15, 2027, not April 15, 2027.')
  expect(sayable('Due 03/04/2027.')).toBe('Due 03/04/2027.')
  expect(sayable('Para el 03/04/2027.', 'es')).toBe('Para el 3 de abril de 2027.')
})

test('scores, references and letters between slashes are not paths', () => {
  expect(sayable('I gave it 4.5/5, for invoice NW/2026/014.')).toBe('I gave it 4.5/5, for invoice NW 2026 014.')
  expect(sayable('It runs over TCP/UDP/IP.')).toBe('It runs over TCP UDP IP.')
  expect(sayable('See INV/2026-11/0042.')).toBe('See INV 2026 11 0042.')
  expect(sayable('It binds PD-1/PD-L1.')).toBe('It binds PD-1 PD-L1.')
  expect(sayable('The value 0x1F is 31.')).toBe('The value 0x1F is 31.')
  // Not a range from 2024 to 12345, nor from 2026 to 11.
  expect(sayable('See CVE-2024-12345, from 2026-11, on pages 10-20.')).toBe('See CVE-2024-12345, from 2026-11, on pages 10 to 20.')
  // Letters with an accent are letters.
  expect(sayable('En lecture/écriture.', 'fr')).toBe('En lecture écriture.')
  expect(sayable('Es sí/no.', 'es')).toBe('Es sí no.')
})

test('Greek letters are named, wherever they stand', () => {
  expect(said('Here σ is 1.2 and Σ is large, over 20 μs.')).toEqual(['Here sigma is 1.2 and capital sigma is large, over 20 microseconds.'])
  expect(said('- α is 0.05\n- β is 0.2')).toEqual(['alpha is 0.05', 'beta is 0.2'])
})

test('an equation keeps its 2x, its brackets, and its bars', () => {
  expect(said('So $y = 2x + 1$ holds.')).toEqual(['So y equals 2x plus 1 holds.'])
  expect(sayMath('(a - b)^2')).toBe('eh minus b, all squared')
  expect(sayMath('|r| < 1')).toBe('the absolute value of r is less than 1')
  expect(sayMath('P(A|B)')).toBe('P of eh given B')
  // Two bars hold something only where the brackets between them are whole.
  expect(sayMath('P(A|B) = \\frac{P(B|A)P(A)}{P(B)}')).toBe('P of eh given B equals P of B given eh P of eh over P of B')
  expect(sayMath('|x + 1| + |f(y)|')).toBe('the absolute value of x plus 1 plus the absolute value of f of y')
  expect(sayMath('||x|| = 1')).toBe('the norm of x equals 1')
})

test('a bracket after a number is a product, after a name a function', () => {
  expect(sayMath('2(x+1)')).toBe('2 times x plus 1')
  expect(sayMath('a \\cdot (b+c)')).toBe('eh times b plus c')
  expect(sayMath('f_1(x)')).toBe('f 1 of x')
  expect(sayMath('x \\in (0,1)')).toBe('x in 0,1')
  expect(sayMath('\\log(n)')).toBe('log of n')
})

test('powers, unknowns and decimals written without $', () => {
  expect(sayable('It is O(n^3), O(n^2 + n^3) or O(A).')).toBe('It is big O of n cubed, big O of n squared + n cubed or big O of eh.')
  expect(sayable('It is A^2.')).toBe('It is eh squared.')
  // Maths against a word or a number, as chemistry and physics write it.
  expect(sayable('Some CO$_2$ at 25$^\\circ$C, 5 m$^2$, a 3$\\times$4 grid.')).toBe('Some CO 2 at 25 degrees C, 5 m squared, a 3 times 4 grid.')
  expect(sayable('It moves at 0.5 µm/s.')).toBe('It moves at 0.5 µm/s.')
  // Maths inside is said, in English and in a sentence of another language.
  expect(sayable('It runs in O($n^2$) time.')).toBe('It runs in big O of n squared time.')
  expect(sayable('En O($n^2$) ici.', 'fr')).toBe('En big O of n squared ici.')
  expect(sayable('Then y = 2x + 1, which is 2x faster.')).toBe('Then y equals 2x plus 1, which is 2 times faster.')
  expect(sayable('Here p < .001 and it is .5 wide, in a .3dm file.')).toBe('Here p is less than 0.001 and it is 0.5 wide, in a .3dm file.')
})

test('a slash after a count and before a unit of time is said "per"', () => {
  for (const [text, speech] of [
    ['It runs at 120 tokens/s.', 'It runs at 120 tokens per second.'],
    ['It copies 450 MB/s, or 10-20 MB/s.', 'It copies 450 megabytes per second, or 10 to 20 megabytes per second.'],
    ['It took 500 requests/min and 300 req/s.', 'It took 500 requests per minute and 300 req per second.'],
    ['That is ~550M tokens/day, 5 million tokens/day, 3x/day or 12 points/week.', 'That is about 550M tokens per day, 5 million tokens per day, 3 times per day or 12 points per week.'],
    ['It writes 1/s, and ~0.38 s/s user.', 'It writes 1 per second, and about 0.38 seconds per second user.'],
    ['It costs €5/month.', 'It costs €5 per month.'],
    // What a benchmark counts by.
    ['It takes 120 ns/op, 512 B/op and 10 ms/request.', 'It takes 120 ns per op, 512 B per op and 10 milliseconds per request.'],
  ]) expect(said(text!)).toEqual([speech])
  expect(lit('It runs at 120 tokens/s now')).toEqual([
    'It > It', 'runs > runs', 'at > at', '120 > 120', 'tokens > tokens/s', 'per > tokens/s', 'second > tokens/s', 'now > now',
  ])
})

test('a slash between two measures is said "per"', () => {
  for (const [text, speech] of [
    ['Give 5 mg/kg.', 'Give 5 mg per kg.'],
    ['It is 82.3 kJ/mol, 5 mmol/L and 10 ng/mL.', 'It is 82.3 kJ per mol, 5 mmol per L and 10 ng per mL.'],
    ['It is 25 kg/m² at 9.8 m/s².', 'It is 25 kg per square meter at 9.8 meters per second squared.'],
  ]) expect(said(text!)).toEqual([speech])
})

test('"per" is said in the words of each language', () => {
  expect(sayable('Soit 450 Mo/s, 3 fois/jour, 10/min et 5 mg/kg.', 'fr')).toBe('Soit 450 méga-octets par seconde, 3 fois par jour, 10 par minute et 5 mg par kg.')
  expect(sayable('Son 450 MB/s, 20 solicitudes/min y 5 mg/kg.', 'es')).toBe('Son 450 megabytes por segundo, 20 solicitudes por minuto y 5 mg por kg.')
  // Italian joins it to the article of what follows.
  expect(sayable('Sono 450 MB/s, 20 richieste/h, 3 volte/settimana e 5 mg/kg.', 'it')).toBe("Sono 450 megabyte al secondo, 20 richieste all'ora, 3 volte alla settimana e 5 mg per kg.")
  expect(sayable('São 450 MB/s, 20 pedidos/dia e 5 mg/kg.', 'pt')).toBe('São 450 megabytes por segundo, 20 pedidos por dia e 5 mg por kg.')
  expect(sayable('Das sind 450 MB/s, 20 Anfragen/Tag und 5 mg/kg.', 'de')).toBe('Das sind 450 Megabyte pro Sekunde, 20 Anfragen pro Tag und 5 mg pro kg.')
  expect(sayable('Dat is 450 MB/s, 20 verzoeken/uur en 5 mg/kg.', 'nl')).toBe('Dat is 450 megabyte per seconde, 20 verzoeken per uur en 5 mg per kg.')
  expect(sayable('यह 450 MB/s है।', 'hi')).toBe('यह 450 megabytes per second है।')
  // A unit with a name of its own keeps it, and a word of another language stays as it was.
  expect(sayable('Va a 50 km/h.', 'it')).toBe('Va a 50 chilometri orari.')
  expect(sayable('Soit 120 tokens/day.', 'fr')).toBe('Soit 120 tokens day.')
})

test('a slash that may be anything else than "per" is said as before', () => {
  for (const [text, speech] of [
    ['It took 8 write/execution actions, and 3 read/write calls.', 'It took 8 write execution actions, and 3 read write calls.'],
    ['Open 24/7, 1/2 done, 12/14 tests pass.', 'Open 24/7, 1/2 done, 12/14 tests pass.'],
    ['TCP/IP and/or 2 TCP/UDP ports.', 'TCP IP and or 2 TCP UDP ports.'],
    ['Pick 3 day/week/month views, 2 max/min values or 3 month/year fields.', 'Pick 3 day week month views, 2 max min values or 3 month year fields.'],
    // "file/s" is one file or several, and "tools/call" a name.
    ['It found 3 error/s and 5 tools/call messages.', 'It found 3 error s and 5 tools call messages.'],
    ['See 2 reports/week.md, v2/day and 4 users/day-view.', 'See 2 week dot md, v2 day and 4 users day-view.'],
    ['Set it at 23:00 America/Denver.', 'Set it at 23:00 America Denver.'],
    ['It moves at 0.5 µm/s, or 50 km/h, or 9 m/s.', 'It moves at 0.5 µm/s, or 50 kilometers per hour, or 9 meters per second.'],
    ['Use tokens/s, not words/min.', 'Uze tokens s, not words min.'],
    ['Pay $5/month or $5/user/month.', 'Pay 5 dollars per month or 5 dollars per user per month.'],
    // Code is said as it is written.
    ['It prints `120 tokens/s` and `5 mg/kg`.', 'It prints 120 tokens s and 5 mg kg.'],
    ['Il affiche toujours `120 tokens/s` dans la console.', 'Il affiche toujours 120 tokens s dans la console.'],
  ]) expect(said(text!)).toEqual([speech])
  for (const language of ['en', 'fr', 'es', 'it', 'pt', 'hi', 'de', 'nl'] as const) {
    expect(sayable('24/7, 1/2, 12/14, v2.1/3, TCP/IP.', language)).toBe('24/7, 1/2, 12/14, v2.1 3, TCP IP.')
  }
})

test('a power of ten in signs is said, its exponent with it', () => {
  for (const [text, speech] of [
    ['It is 10⁻⁶ or 10^-6.', 'It is 10 to the minus 6 or 10 to the minus 6.'],
    ['About 4×10⁻⁶ of them, or 1.5 x 10^-12.', 'About 4 times 10 to the minus 6 of them, or 1.5 times 10 to the minus 12.'],
    ['Here p < 10⁻¹¹, over 3·10⁸ rows.', 'Here p is less than 10 to the minus 11, over 3 times 10 to the 8 rows.'],
  ]) expect(said(text!)).toEqual([speech])
  expect(say('Soit 1,5×10⁻⁶ en tout.', 'fr')).toEqual({ speech: 'Soit 1.5 times 10 to the minus 6 en tout.', english: [[1, 8]] })
  expect(lit('About 4×10⁻⁶ now')).toEqual(['About > About', ...['4', 'times', '10', 'to', 'the', 'minus', '6'].map(word => `${word} > 4×10⁻⁶`), 'now > now'])
})

test('a letter or a number with ² or ³ is squared or cubed', () => {
  for (const [text, speech] of [
    ['So x² + y² = z².', 'So x squared plus y squared equals z squared.'],
    ['Here 2x² and 5³, with R²=0.9.', 'Here 2x squared and 5 cubed, with R squared=0.9.'],
    ['It is a², or χ² in σ².', 'It is eh squared, or chi squared in sigma squared.'],
    ['It runs in O(n²).', 'It runs in big O of n squared.'],
    ['It is 5 m² wide.', 'It is 5 m squared wide.'],
  ]) expect(said(text!)).toEqual([speech])
  expect(say('Es ist x² hier.', 'de')).toEqual({ speech: 'Es ist x squared hier.', english: [[2, 4]] })
  // In French the voice says it right by itself, "x puissance deux"; and a unit is no equation.
  expect(sayable('On a x² et 5 m² ici.', 'fr')).toBe('On a x² et 5 m² ici.')
  expect(sayable('En O(n²) ici.', 'fr')).toBe('En big O of n squared ici.')
  expect(sayable('Son 5 m² o 20 € por m².', 'es')).toBe('Son 5 m² o 20 € por m².')
})

test('a footnote mark, and a power that is not sure, are left as they are', () => {
  for (const text of [
    'See the note² here.', 'In 2023² it was, as the API³ says.', 'It costs $500² now.', 'It is mc² or GPT-4².', 'The isotope ¹³C here.', 'The space L² or C² here.',
    'See note x¹, or 5¹.', 'It is 1.10⁻⁶ of it.', 'It is `2^n`, `^10` and `10^-6` in code.', 'The flow in m³/h.', 'It is the 5ᵗʰ or le 2ᵉ.',
  ]) expect(said(text)).toEqual([text.replace(/`/g, '')])
  expect(said('The regex `^10^-6$` is code.')).toEqual(['The regex ^10^-6$ is code.'])
})

test('a power is said whatever its exponent, in raised signs or after a ^', () => {
  for (const [text, speech] of [
    ['It is 2¹⁰, 2³² or x⁴.', 'It is 2 to the 10, 2 to the 32 or x to the 4.'],
    ['Here s⁻¹ and 2ⁿ, then eˣ and 2ⁿ⁻¹.', 'Here s to the minus 1 and 2 to the n, then e to the x and 2 to the n minus 1.'],
    ['So σ⁴ and β⁻¹ are small.', 'So sigma to the 4 and beta to the minus 1 are small.'],
    ['It is x₁² or xᵢ², and x²y³.', 'It is x 1 squared or x i squared, and x squared y cubed.'],
    ['The area πr² or 4πr².', 'The area pi r squared or 4 pi r squared.'],
    ['Take Aᵀ and (x − 1)⁴.', 'Take eh transpose and x minus 1, all to the 4.'],
    ['There are 2^32 of them, n^k at most, and e^-x.', 'There are 2 to the 32 of them, n to the k at most, and e to the minus x.'],
    ['Then 10^{-6}, x^{n+1} and e^(-x).', 'Then 10 to the minus 6, x to the n plus 1 and e to the minus x.'],
    ['It runs in O(2^n) or O(n^k).', 'It runs in big O of 2 to the n or big O of n to the k.'],
    ['So 2^10 = 1024, and 10^6.5 is more.', 'So 2 to the 10 equals 1024, and 10 to the 6.5 is more.'],
    ['The most is 2^32-1, or 2^31 - 1, or 1-x².', 'The most is 2 to the 32 minus 1, or 2 to the 31 minus 1, or 1 minus x squared.'],
    ['It is 10³–10⁵ rows, or ~10^6.', 'It is 10 cubed to 10 to the 5 rows, or about 10 to the 6.'],
    ['So E = mc² here.', 'So E equals m c squared here.'],
  ]) expect(said(text!)).toEqual([speech])
  expect(say('Es ist 2¹⁰ hier.', 'de')).toEqual({ speech: 'Es ist 2 to the 10 hier.', english: [[2, 6]] })
  // French says ² and ³ by itself, and no other power.
  expect(sayable('On a x², 3,5² et x⁴ ici.', 'fr')).toBe('On a x², 3,5² et x to the 4 ici.')
  expect(lit('So 2^32-1 is')).toEqual(['So > So', ...['2', 'to', 'the', '32', 'minus', '1'].map(word => `${word} > 2^32-1`), 'is > is'])
})

test('a ^ that is no power is left as it is', () => {
  for (const [text, speech] of [
    ['See HEAD^2 or HEAD^ here.', 'See HEAD^2 or HEAD^ here.'],
    ['It needs ^2.0.1, or ^18 || ^20.', 'It needs ^2.0.1, or ^18 || ^20.'],
    ['Press ^C then ^D.', 'Press ^C then ^D.'],
    ['See main~1^2, v1.2^rc and abc^def.', 'See main~1^2, v1.2^rc and abc^def.'],
    ['It is 2^32nd, x^y^z and x^foo.', 'It is 2^32nd, x^y^z and x^foo.'],
    ['The pattern [^a] and the mark [^1].', 'The pattern [^a] and the mark [^1].'],
    ['Run `git show HEAD^2` and `x^-1` or `2^(n-1)`.', 'Run git show HEAD squared and x^-1 or 2^(n-1).'],
  ]) expect(said(text!)).toEqual([speech])
})

test('a raised sign on a unit is "per", and on an ion its charge', () => {
  for (const [text, speech] of [
    ['It moves at 4 m·s⁻¹, or 9.8 m s⁻².', 'It moves at 4 meters per second, or 9.8 meters per second squared.'],
    ['It is 82 kJ·mol⁻¹, or 5 W·m⁻²·K⁻¹.', 'It is 82 kJ per mol, or 5 W per square meter per K.'],
    ['At 0.5 s⁻¹, or 1700 cm⁻¹.', 'At 0.5 per second, or 1700 per cm.'],
    ['It has 60 beats·min⁻¹, or 12 cells µL⁻¹.', 'It has 60 beats per minute, or 12 cells per µL.'],
    ['The Mg²⁺/Ca²⁺ ratio.', 'The Mg 2 plus Ca 2 plus ratio.'],
    ['Light goes at 3×10⁸ m/s, over 10⁻⁹ s.', 'Light goes at 3 times 10 to the 8 meters per second, over 10 to the minus 9 seconds.'],
    ['Some Fe²⁺, Na⁺, Cl⁻ and SO₄²⁻.', 'Some Fe 2 plus, Na plus, Cl minus and SO₄ 2 minus.'],
    ['It covers 5 cm² or 3 km².', 'It covers 5 cm squared or 3 kilometers squared.'],
    ['It is 9.8 m/s^2 at 5 kg/m^3.', 'It is 9.8 meters per second squared at 5 kg per cubic meter.'],
    ['Given in kg/m³, m/s² and cm⁻¹.', 'Given in kg per cubic meter, m per second squared and inverse cm.'],
  ]) expect(said(text!)).toEqual([speech])
  expect(sayable('Son 4 m·s⁻¹ y 82 kJ·mol⁻¹.', 'es')).toBe('Son 4 metros por segundo y 82 kJ por mol.')
  expect(sayable('Sono 5 cm² di Fe²⁺.', 'it')).toBe('Sono 5 cm² di Fe 2 plus.')
  // No sure word for it in French: as it was.
  expect(sayable('Soit 9,8 m/s² ici.', 'fr')).toBe('Soit 9,8 mètres par seconde² ici.')
})

test('a raised sign in code is a power too, and nothing else of it is maths', () => {
  for (const [text, speech] of [
    ['It is `O(n²)` in time.', 'It is big O of n squared in time.'],
    ['It is `x²`, `10¹²` or `2ⁿ`.', 'It is x squared, 10 to the 12 or 2 to the n.'],
    ['Il tourne toujours en `O(n²)` dans le pire des cas.', 'Il tourne toujours en big O of n squared dans le pire des cas.'],
    ['It is `file²` and `1/(n²+1)` in code.', 'It is file² and 1(n squared+1) in code.'],
    ['It is `x ∈ S`, `TP/(TP+FP)`, `dy/dx` and `∇f` here.', 'It is x ∈ S, TP(TP+FP), dy dx and ∇f here.'],
  ]) expect(said(text!)).toEqual([speech])
})

test('a division of names over their sum, and a derivative, are said', () => {
  for (const [text, speech] of [
    ['Precision is TP/(TP+FP).', 'Precision is TP over, TP plus FP.'],
    ['The rate is hits/(hits+misses) now.', 'The rate is hits over, hits plus misses, now.'],
    ['It is (TP+TN)/(TP+TN+FP+FN).', 'It is TP plus TN, over, TP plus TN plus FP plus FN.'],
    ['Take revenue / (users + trials) then.', 'Take revenue over, users plus trials, then.'],
    ['It is total/(n-1), or true_pos/(true_pos + false_neg).', 'It is total over, n minus 1, or true pos over, true pos plus false neg.'],
    ['Here dy/dx and dθ/dt.', 'Here d y over d x and d theta over d t.'],
    ['So d²y/dx² or ∂²u/∂t².', 'So d squared y over d x squared or partial squared u over partial t squared.'],
    ['The slope is Δx/Δt.', 'The slope is delta x over delta t.'],
    ['It is 1/√(2π), or 1/(2π).', 'It is 1 over the square root of 2 pi, or 1 over, 2 pi.'],
    ['It is n(n+1)/2 pairs.', 'It is n times n plus 1, over 2 pairs.'],
    ['Then v²/c², x^2/2 and (x-μ)²/(2σ²).', 'Then v squared over c squared, x squared over 2 and x minus mu, all squared, over, 2 sigma squared.'],
    ['It is 1/(1+e^(-x)).', 'It is 1 over, 1 plus e to the minus x.'],
    ['So (x₁ − x₂)/2, and z = (x̄ − μ)/σ.', 'So x 1 minus x 2, over 2, and z = x bar minus mu, over sigma.'],
    ['Take π/2, 2π/λ, h/2π, 2/σ and 1/x.', 'Take pi over 2, 2 pi over lambda, h over 2 pi, 2 over sigma and 1 over x.'],
    ['It is (new - old)/old, price/(1+rate) or (tp + tn)/total.', 'It is new minus old, over old, price over, 1 plus rate, or tp plus tn, over total.'],
    ['So ‖x‖/2, log(n)/n and P(A|B)/P(B).', 'So the norm of x over 2, log of n, over n and P of eh given B, over, P of B.'],
    ['Here ∆x/∆t is small.', 'Here delta x over delta t is small.'],
  ]) expect(said(text!)).toEqual([speech])
})

test('a slash that may be a path or a choice is no division', () => {
  for (const [text, speech] of [
    ['Take n/2, p/q, y/n or a/b.', 'Take n 2, p q, y n or eh b.'],
    ['See the dl/dt tags, and du/df.', 'See the dl dt tags, and du df.'],
    ['In Vim, df/dt delete.', 'In Vim, df dt delete.'],
    ['See lambda/theta, and 2 alpha/beta releases.', 'See lambda theta, and 2 alpha beta releases.'],
    ['Group (auth)/login, (a-z)/index, (10+ items)/page or docs/f(x).', 'Group, auth,login, a-z,index, 10+ items,page or docs f(x).'],
    ['It is in src/(foo+bar)/x or app/(main).', 'It is in src(foo+bar)x or app(main).'],
    ['You may read/(write+exec) here.', 'You may read(write+exec) here.'],
    ['Files db/dx.ts and d/dy.md.', 'Files dx dot ts and dy dot md.'],
    ['In and/(or not) or 1/2 or 3/(4).', 'In and(or not) or 1/2 or 3(4).'],
  ]) expect(said(text!)).toEqual([speech])
})

test('the signs of sets, logic and calculus are said between what they join', () => {
  for (const [text, speech] of [
    ['So x ∈ S and y ∉ S.', 'So x in S and y not in S.'],
    ['If A ⊂ B, then A ∪ B = B.', 'If eh subset of B, then eh union B equals B.'],
    ['Every user ∈ admins ∩ staff.', 'Every user in admins intersected with staff.'],
    ['For ∀ x ∈ ℝ, ∃ y.', 'For for all x in R, there exists y.'],
    ['Then ∇f, ∂f and ∇²u.', 'Then the gradient of f, partial f and the Laplacian of u.'],
    ['The norm ‖x − y‖ is small.', 'The norm the norm of x minus y is small.'],
    ['So ∑_{k=0}^{n} 2^k.', 'So the sum from k equals 0 to n of 2 to the k.'],
    ['Here ∑ᵢ xᵢ, ∏ p and ∫ f.', 'Here the sum over i of x i, the product of p and the integral of f.'],
    ['If S ⊄ T, or x ⟹ y, or ∮ E.', 'If S not subset of T, or x implies y, or the contour integral of E.'],
    ['So ⌊x/2⌋ and p ∧ ¬q.', 'So the floor of x over 2 and p and not q.'],
    ['The estimate x̂ or β̂ or x̄, and f′(x).', 'The estimate x hat or beta hat or x bar, and f prime of x.'],
  ]) expect(said(text!)).toEqual([speech])
  expect(say('Soit x ∈ S ici.', 'fr')).toEqual({ speech: 'Soit x in S ici.', english: [[1, 4]] })
  expect(lit('If A∪B is')).toEqual(['If > If', 'eh > A∪B', 'union > A∪B', 'B > A∪B', 'is > is'])
})

test('a sign the voice says itself, or that joins nothing, is left as it is', () => {
  for (const text of ['It is ≤ 5, ≥ 3 or ± 2.', 'At 20 °C, with H₂O and x₁.', 'The signs “∈” and “∪”.', '∘ One thing.', 'A · B · C', 'So ∞ or ≈ 3.', 'The △ and ▽ marks.', 'It is 5′ long.', 'In São Tomé, só ô.']) {
    expect(said(text)).toEqual([text])
  }
})

test('the commands of formulas are said, with or without their braces', () => {
  for (const [tex, speech] of [
    ['\\hat{y} = \\bar x + \\tilde\\beta_1', 'y hat equals x bar plus beta tilde 1'],
    ['\\vec{v} \\cdot \\dot{x}', 'v vector times x dot'],
    ['\\hat{\\mathbf{x}}_i^2', 'x hat i squared'],
    ['\\binom{n}{k}', 'n choose k'],
    ['\\frac12 x + \\frac1n + \\frac\\pi2', '1 over 2 x plus 1 over n plus pi over 2'],
    ['\\sqrt2 + \\sqrt[3]{x}', 'the square root of 2 plus the cube root of x'],
    ["\\sqrt[n]{x} + \\sqrt[4]{x}", "the n'th root of x plus the 4th root of x"],
    ['x_{ij} + w_{ijk} + e^{ikx} + T_{in} + x_{min}', 'x i j plus w i j k plus e to the i k x plus T in plus x min'],
    ['\\mathbf x \\in \\mathbb R', 'x in R'],
    ['A \\rightarrow B \\Rightarrow C', 'eh to B implies C'],
    ['\\theta \\leftarrow \\theta - \\eta \\nabla L', 'theta is set to theta minus eta the gradient of L'],
    ['\\bigl( a \\bigr) \\lVert x \\rVert', 'eh the norm of x'],
    ['\\langle x, y \\rangle \\propto \\ell', 'x, y is proportional to l'],
    ['\\max_{x} f(x)', 'the max over x of f of x'],
    ['\\prod_{i<j} (x_i - x_j)', 'the product over i is less than j of x i minus x j'],
    ['\\lim_{x \\to 0} g', 'the limit as x to 0 of g'],
    ['\\int_\\Omega f', 'the integral over capital omega of f'],
    ["f'(x) + n!", 'f prime of x plus n factorial'],
    ['\\frac{dy}{dx}', 'd y over d x'],
    ['x^12 + x^{-1} + A^{-1}', 'x to the 12 plus x to the minus 1 plus eh to the minus 1'],
    ['n(n-1)', 'n times n minus 1'],
    ['x ∈ S ∪ T', 'x in S union T'],
    ['\\lfloor x \\rfloor \\le 5\\%', 'the floor of x is at most 5%'],
    ['\\|x\\|_2', 'the 2 norm of x'],
    ['\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', 'the matrix eh, b, c, d'],
  ]) expect(sayMath(tex!)).toBe(speech)
})

test('a rate may have two slashes, and a count be by a measure', () => {
  for (const [text, speech] of [
    ['Give 5 mg/kg/day.', 'Give 5 mg per kg per day.'],
    ['It is 120 tokens/s/user, and 2 m/s/s.', 'It is 120 tokens per second per user, and 2 m per second per second.'],
    ['It makes 20 requests/s/host.', 'It makes 20 requests per second per host.'],
    ['About 10⁶ cells/mL or 300 copies/mL.', 'About 10 to the 6 cells per mL or 300 copies per mL.'],
    ['There are 90 people/km² and 8.3 J/(mol·K).', 'There are 90 people per square kilometer and 8.3 J per mol per K.'],
    ['It is 40 km/h/s, or 9 W/(m²·K).', 'It is 40 kilometers per hour per second, or 9 W per square meter per K.'],
    // Not two times in a row, nor Wi-Fi.
    ['Pick 3 reports/day/week, or 802.11b/g.', 'Pick 3 reports day week, or 802.11b g.'],
    ['It has 4 tools/call/result and 5 files/g.', 'It has 4 tools call result and 5 files g.'],
  ]) expect(said(text!)).toEqual([speech])
  expect(sayable('Soit 5 mg/kg/jour.', 'fr')).toBe('Soit 5 mg par kg par jour.')
})

test('a division of maths is said, with what its brackets hold apart', () => {
  for (const [text, speech] of [
    ['Take 1/(n+1) of it.', 'Take 1 over, n plus 1, of it.'],
    ['It is (a+b)/2.', 'It is eh plus b, over 2.'],
    ['It is (n-1)/n, or (x + y)/(2n).', 'It is n minus 1, over n, or x plus y, over, 2n.'],
    ['The error is sd/√n here.', 'The error is sd over the square root of n here.'],
    ['Set ∂L/∂w = 0.', 'Set partial L over partial w = 0.'],
    // No "over" for a range.
    ['Rows (10-20)/5 of 1/(n-1).', 'Rows, 10 to 20,5 of 1 over, n minus 1.'],
    ['So x = 1 / (n + 1).', 'So x = 1 over, n plus 1.'],
    ['It is α/(α+β).', 'It is alpha over, alpha plus beta.'],
  ]) expect(said(text!)).toEqual([speech])
  expect(say("L'erreur est σ/√n ici.".replace('σ', 'sigma'), 'fr')).toEqual({ speech: "L'erreur est sigma over the square root of n ici.", english: [[2, 9]] })
})

test('a slash beside a bracket that is not maths is said as before', () => {
  for (const [text, speech] of [
    ['Points (1)/(2) and (4) settle it.', 'Points, 1,(2) and, 4, settle it.'],
    ['It is in app/(auth)/login now.', 'It is in app(auth)login now.'],
    ['Use and/(or) here, or src/(a|b) there.', 'Use and(or) here, or src(a|b) there.'],
    ['It matches `1/(n+1)` and `sd/√n` in code.', 'It matches 1(n+1) and sd√n in code.'],
  ]) expect(said(text!)).toEqual([speech])
})

test('a fraction, an exponent and an index are said whole', () => {
  expect(said('It is $\\lambda^{3/4}$ here.')).toEqual(['It is lambda to the 3 over 4 here.'])
  expect(sayMath('x^{2/3} + (x+1)^{3/4}')).toBe('x to the 2 over 3 plus x plus 1, all to the 3 over 4')
  expect(sayMath('\\frac{a_{1}}{b}')).toBe('eh 1 over b')
  expect(sayMath('\\frac{x_{n+1}}{\\sqrt{y_{1}}}')).toBe('x n plus 1 over the square root of y 1')
  expect(sayMath('e^{x_{1}}')).toBe('e to the x 1')
  expect(sayMath('x^* + 1')).toBe('x star plus 1')
  expect(sayMath('x^{2} + y^3')).toBe('x squared plus y cubed')
})

test('no text makes the new rules slow', () => {
  const many = (unit: string) => unit.repeat(20_000 / unit.length)
  const began = performance.now()
  for (const unit of ['1', '1,', '(a+', '(a', 'a/', '1/(', '√', '10⁻', '5 mg/', '{', '\\frac{', '^{', '_{a', '$a_', 'x²', 'x^', 'ⁿ', '(a+b)/', '‖', '⌊', '∈', 'd/', '/s', 'src/a.ts:1']) sayable(many(unit))
  expect(performance.now() - began).toBeLessThan(5000)
})

test('two files of one name in a reply are said with their folder, wherever each is named', () => {
  expect(said('The bug is in src/web/index.ts, not in src/api/index.ts.')).toEqual(['The bug is in web index dot ts, not in api index dot ts.'])
  expect(said('- `src/web/index.ts`: fixed\n- `src/api/index.ts:42`: not yet')).toEqual([
    'web index dot ts: fixed',
    'api index dot ts, line 42: not yet',
  ])
  // Git's own folders, a and b: the letter's name is not the folder's.
  expect(said('Compare `src/a/index.ts` with `src/b/index.ts`.')).toEqual(['Compare eh index dot ts with b index dot ts.'])
  expect(said('The bug is in src/web/index.ts, not in src/web/main.ts.')).toEqual(['The bug is in index dot ts, not in main dot ts.'])
})

test('a commit is told by its first characters where the sentence needs it, and left out where it does not', () => {
  expect(said('It came in with commit a1b2c3d4, not with 9f8e7d6c.')).toEqual(['It came in with commit eh 1 B 2, not with 9 F 8 E.'])
  expect(said('The commit `637ce7e` is pushed. The merge (637ce7e) went in.')).toEqual(['The commit is pushed.', 'The merge went in.'])
})

// Made up, and put together here so that no scanner takes them for real ones.
const secret = {
  anthropic: ['sk', 'ant', 'api03', 'Zk4QxR7vTn2LmWq9YbHs'].join('-'),
  openai: ['sk', 'proj', 'a8Kd02mZpQ7rT5vXw1Yb', '3nLc9Jf6Hg4Sd8Kq2Wm'].join('-'),
  github: ['ghp', '16C7e42F292c6912E7710c838347Ae178B4a'].join('_'),
  aws: ['AKIA', 'Q3EXAMPLEKEY7ZTR'].join(''),
  slack: ['xoxb', '1234567890', 'a1B2c3D4e5F6g7H8i9J0k1L2'].join('-'),
  stripe: ['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_'),
  web: ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'c2lnbmF0dXJl'].join('.'),
}
const PEM = (name: string) => `-----${name} PRIVATE KEY-----`

test('a key of a known shape is said as "a key"', () => {
  for (const key of Object.values(secret)) {
    expect(said(`It uses \`${key}\` here.`)).toEqual(['It uses a key here.'])
    expect(said(`It uses ${key}.`)).toEqual(['It uses a key.'])
  }
  expect(said(`It holds ${PEM('BEGIN')} MIIEvQIBADANBgkqhkiG9w0BAQEF 4bYw== ${PEM('END')} alone.`)).toEqual(['It holds a key alone.'])
})

test('a password, and the value after a name that calls it a secret, are not read', () => {
  expect(said('I set `DATABASE_PASSWORD=hunter2-Prod!` in the file.')).toEqual(['I set DATABASE_PASSWORD=a password in the file.'])
  expect(said('Use `db_password: Winter2026!` and `token = "f3a9c1e7b2d84056"`.')).toEqual(['Uze db_password: a password and token = "a key".'])
  expect(said('Run `deploy --token=abc123secret`, or `deploy --token abc123secret4`.')).toEqual(['Run deploy dash token=a key, or deploy dash token.'])
  expect(said('It sends `Authorization: Bearer 9f8e7d6c5b4a3f2e`.')).toEqual(['It sends Authorization: Bearer a key.'])
  expect(said('Connect to `postgres://admin:s3cr3tpw@db/app`.')).toEqual(['Connect to postgress://admin:a password@db app.'])
})

test('a secret agrees with its sentence, as a commit does', () => {
  const { anthropic: key, github } = secret
  expect(said(`Your key is \`${key}\` and it works. The password is Tr0ub4dor.`)).toEqual(['Your key is on screen and it works.', 'The password is on screen.'])
  expect(said(`The token ${github} leaked. Your key (${key}) is set.`)).toEqual(['The token leaked.', 'Your key is set.'])
  expect(said(`Replace your \`${key}\` key with the \`${github}\` you made.`)).toEqual(['Replace your key with the key you made.'])
  expect(said(`\`${key}\``)).toEqual(['a key'])
})

test('in another language a secret is said in its words', () => {
  const { anthropic: key, github } = secret
  expect(said(`Votre clé est \`${key}\` et elle fonctionne bien. Le mot de passe est \`Tr0ub4dor\`, il faut le changer.`)).toEqual([
    "Votre clé est à l'écran et elle fonctionne bien.",
    "Le mot de passe est à l'écran, il faut le changer.",
  ])
  expect(said(`Il faut remplacer \`${github}\` dans le fichier.`)).toEqual(['Il faut remplacer une clé dans le fichier.'])
  expect(said(`Cambia \`${github}\` ahora mismo, por favor.`)).toEqual(['Cambia una clave ahora mismo, por favor.'])
  expect(said(`Ich habe \`${github}\` in der Datei ersetzt.`)).toEqual(['Ich habe ein Token in der Datei ersetzt.'])
})

test('what only looks like a secret is read as before', () => {
  for (const text of [
    'Fill in the password field.',
    'Then token = the next word, with max_tokens: 4096 and tokens: 4096.',
    'Set API_KEY=YOUR_API_KEY, or sk-... or sk-ant-your-key-here.',
    'Here password: string, secret: k8s-managed.',
    'Here token: base64url and password: SHA-256.',
    'The password is PBKDF2-hashed, and the token is version v2.3.4-beta1.',
    'It binds mysql://user:password@localhost to it.',
    'The classes sk-fading-circle-container2 and npm_config_registry_v2.',
    'Call hash(password=raw2) with secret=$SECRET2 and token=tokens2[0].',
    'An image is data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA as text.',
    'See handleSecretKeyRotationForUser2WithToken3Refresh next.',
    `It starts with ${PEM('BEGIN')} and ends with ${PEM('END')} each time.`,
  ]) expect(said(text)).toEqual([text])
  // The characters that stand for a secret inside readalong, in a reply of their own.
  expect(said('It holds \ufdd0\ufdd0 and \ufdd1 here.')).toEqual(['It holds and here.'])
})

test('a secret leaves the text, its sentences and the highlight as they are', () => {
  const text = `Set it to ${secret.github} now. Then go on.`
  const { blocks, sentences } = parse(text)
  expect(blocks[0]!.runs.map(run => run.text).join('')).toBe(text)
  expect(sentences.map(s => text.slice(s.start, s.end))).toEqual([`Set it to ${secret.github} now.`, 'Then go on.'])
  // "a key" lights the key, and "now." the word after it.
  expect(wordsOf(blocks[0]!, sentences[0]!).map(([from, to]) => text.slice(from, to))).toEqual(['Set', 'it', 'to', secret.github, secret.github, 'now'])
})

test('no text makes the search for secrets slow', () => {
  const many = (unit: string) => unit.repeat(200_000 / unit.length)
  const began = performance.now()
  for (const text of [many('a'), many('-'), many('a1'), `token${many(' ')}x`, `password=${many('.')}(`, many('sk-'), many('token: '), many('://a:'), `${PEM('BEGIN')} ${many('a1B2')}`]) markSecrets(text)
  // About 100 ms in all; a rule that looked again from each character would take minutes.
  expect(performance.now() - began).toBeLessThan(5000)
})

test('✅, ❌ and ⚠️ are said, each by its name, and light where they stand', () => {
  expect(said('✅ Login, ❌ Signup, ⚠️ Billing')).toEqual(['Check: Login, cross: Signup, warning: Billing'])
  expect(said('- ✅ It builds.\n- ✗ It ships.\n- All tests pass ✅')).toEqual(['Check: It builds.', 'Cross: It ships.', 'All tests pass, check'])
  // Several in a row are one, and a warning that says so is not said twice.
  expect(said('⚠️ Warning: it is slow. ❌❌ It fails.')).toEqual(['Warning: it is slow.', 'Cross: It fails.'])
  expect(said('Done 🎉 and ready 🚀.')).toEqual(['Done and ready.'])
  expect(said('It prints `✅ ok` here.')).toEqual(['It prints ok here.'])
  expect(lit('✅ Login, ❌ Signup')).toEqual(['Check: > ✅', 'Login, > Login', 'cross: > ❌', 'Signup > Signup'])
  expect(lit('All tests pass ✅')).toEqual(['All > All', 'tests > tests', 'pass, > pass', 'check > ✅'])
})

test('✅, ❌ and ⚠️ are said in the language of their sentence', () => {
  const signs = '✅ a, ❌ b, ⚠️ c'
  expect(sayable(signs, 'fr')).toBe('Coche: a, croix: b, attention: c')
  expect(sayable(signs, 'es')).toBe('Check: a, cruz: b, atención: c')
  expect(sayable(signs, 'it')).toBe('Spunta: a, croce: b, attenzione: c')
  expect(sayable(signs, 'pt')).toBe('Visto: a, xis: b, atenção: c')
  expect(sayable(signs, 'de')).toBe('Häkchen: a, Kreuz: b, Achtung: c')
  expect(sayable(signs, 'nl')).toBe('Vinkje: a, kruisje: b, let op: c')
  expect(sayable(signs, 'hi')).toBe('Check: a, cross: b, warning: c')
})

test('a name said by letters is spelled where it stands alone, and left where the voice says it right', () => {
  expect(said('## CI')).toEqual(['C-I'])
  expect(said('CI: passed. CLI, QA and AWS.')).toEqual(['C-I: passed.', 'C-L-I, Q-A and A-W-S.'])
  expect(said('- FAQs\n- IDEs')).toEqual(["F-eh-Q's", "I-D-E's"])
  expect(said('The CI passed on the branch (CLI).')).toEqual(['The CI passed on the branch, C-L-I.'])
  // Words in capitals are words.
  for (const word of ['JSON', 'CORS', 'README', 'NOT', 'RAM', 'TODO', 'CASCADE']) expect(said(word)).toEqual([word])
  expect(said('Mon QA : terminé hier')).toEqual(['Mon Q-A: terminé hier'])
  expect(lit('CI: passed, FAQs')).toEqual(['C-I: > CI', 'passed, > passed', "F-eh-Q's > FAQs"])
})

test('names the voice says wrong are given to it as they sound', () => {
  expect(said('Run kubectl, then Vite and Vitest.')).toEqual(['Run cube-control, then Veet and Vee-test.'])
  expect(said('Port it from C# to Postgres, with an enum.')).toEqual(['Port it from C sharp to Postgress, with an eenum.'])
  expect(said('Ouvre le fichier et lance Postgres.')).toEqual(['Ouvre le fichier et lance Postgres.'])
  expect(lit('From C# to Vite')).toEqual(['From > From', 'C > C', 'sharp > C', 'to > to', 'Veet > Vite'])
  expect(lit('Open vite.config.ts now')).toEqual(['Open > Open', ...['veet', 'dot', 'config', 'dot', 'ts'].map(word => `${word} > vite.config.ts`), 'now > now'])
})

test('"I read the file" is said in the past, and what may be the present is left', () => {
  expect(said('I read the file, and I also read all the tests.')).toEqual(['I red the file, and I also red all the tests.'])
  expect(said('It has been read.')).toEqual(['It has been red.'])
  for (const text of ['I read files with this tool.', 'You can read it.', 'Read the file.', 'I read the file each time it changes.', 'When it fails, I read the log.', 'It has been read-only.']) {
    expect(said(text)).toEqual([text])
  }
})

test('"use" is said as the verb where it begins a sentence or has an object, and left as the noun', () => {
  expect(said('Use the flag. Uses less memory. The server uses a key.')).toEqual(['Uze the flag.', 'Uzes less memory.', 'The server uzes a key.'])
  for (const text of ['Use cases are listed.', 'The use of it is rare.', 'It is in use.', 'You can use the flag.']) expect(said(text)).toEqual([text])
  expect(lit('Use the flag')).toEqual(['Uze > Use', 'the > the', 'flag > flag'])
})

test('the keys of a Mac are said by name, and light the shortcut they are in', () => {
  expect(said('Press ⌘V, or ⌃⌥P, or ⇧ + ⌘ + K.')).toEqual(['Press Command V, or Control Option P, or Shift Command K.'])
  expect(said('Press `⌘K`, then `↩`.')).toEqual(['Press Command K, then Return.'])
  expect(said('Appuie sur ⌘V, puis lance la commande suivante.')).toEqual(['Appuie sur Commande V, puis lance la commande suivante.'])
  // ↩ is a key where one is pressed, and the way back from a footnote elsewhere.
  expect(said('Press ↩ to send. It is in the note ↩.')).toEqual(['Press Return to send.', 'It is in the note.'])
  expect(lit('Press ⌃⌥P now')).toEqual(['Press > Press', 'Control > ⌃⌥P', 'Option > ⌃⌥P', 'P > ⌃⌥P', 'now > now'])
  expect(lit('Press ↩ to send')).toEqual(['Press > Press', 'Return > ↩', 'to > to', 'send > send'])
})

test('in code, the dashes of an option and the slash of a command are said', () => {
  expect(said('Run `npm test --verbose`, or `git commit -m`.')).toEqual(['Run npm test dash verbose, or git commit dash m.'])
  expect(said('Type `/readalong` first.')).toEqual(['Type slash readalong first.'])
  // Not in a path, a negative number, a range or a name, nor outside code.
  expect(said('See `/usr/bin`, `src/app.ts`, `-5`, `1-3` and `read-along`.')).toEqual(['See bin, app dot ts, -5, 1 to 3 and read-along.'])
  expect(said('It is late -- very late.')).toEqual(['It is late -- very late.'])
  expect(said('Lance la commande `npm test --verbose` dans le terminal.')).toEqual(['Lance la commande npm test dash verbose dans le terminal.'])
  expect(said('Lance la commande `cat --number src/app.ts` dans le terminal.')).toEqual(['Lance la commande cat dash number app point ts dans le terminal.'])
  expect(lit('Run `test --verbose` now')).toEqual(['Run > Run', 'test > test', 'dash > verbose', 'verbose > verbose', 'now > now'])
  expect(lit('Type `/readalong` first')).toEqual(['Type > Type', 'slash > readalong', 'readalong > readalong', 'first > first'])
})
