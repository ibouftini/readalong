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
