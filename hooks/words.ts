// What the listening rules say in each language: the words they put in place of a mark.
//
// The rules themselves (speech.ts) are the same in every language. "reader.ts:42" is "reader dot
// ts, line 42" in an English sentence, "reader point ts, ligne 42" in a French one, "reader Punkt
// ts, Zeile 42" in a German one. Equations and code names have no words here: they are said in
// English in every sentence. Numbers are left to the voice, which says them in the sentence's
// language.

import type { Spoken } from './language'

/**
 * "vs" or "vs.", lowercase, or capitalised at a sentence's start: "versus" in the sentence's
 * language. "VS" in capitals is an initialism, as in VS Code, and is left for the voice to spell.
 */
const VERSUS = /\b[Vv]s\b\.?(?=\s)/g

/** A unit's spoken name: for one, and for several. */
type Unit = readonly [string, string]

/** How large an amount is: thousands, millions, billions (a thousand millions), trillions. */
export type Scale = 'K' | 'M' | 'B' | 'T'

/**
 * What is said in the place of a part that is not read: a code block and how many lines it has, a
 * table and its rows, display maths, an address, an image before its description; and of a task,
 * whether its box is ticked. `in` is between a block's lines and the language they are in, "3 lines
 * of Python", and `run` a block of shell, for one command and for several.
 */
export type Cues = { code: string; in: string; run: Unit; table: string; row: Unit; formula: string; link: string; image: string; done: string; todo: string }

/** The keys a Mac's menus write as ⌘ ⌥ ⌃ ⇧ ↩, in that order. */
type Keys = readonly [command: string, option: string, control: string, shift: string, enter: string]

/** What is written, and what is said for it. */
type Rule = readonly [RegExp, string | ((whole: string, ...rest: any[]) => string)]

export type Words = {
  /** A date, from its day, its month's number and its year, after the text `before` it. */
  date: (day: number, month: number, year: string, before: string) => string | undefined
  line: string
  lines: string
  /** Between two numbers: "2 to 3". */
  to: string
  dot: string
  /** Before a number written "#42". */
  number: string
  /** Between two sizes: "1920 by 1080". */
  by: string
  /** After a factor: "2 times". */
  times: string
  /** Units after a number, by how they are written; a microsecond by the micro sign, which speech.ts puts for a Greek mu. */
  units: Readonly<Record<string, Unit>>
  dollar: Unit
  /** After an amount of money: "$20K", "$1.4M", "$3B", "$2T". */
  scales: Readonly<Record<Scale, Unit>>
  /** Between a million or more and what there is of it: "1,4 millones de dólares"; nothing in English. */
  of: string
  /** Between an amount and what it is for: "$5/month", "5 dollars per month". */
  per: string
  /**
   * What a count may be by, after a slash, as it is written and as it is said with its "per":
   * "120 tokens/s". One whose form is not sure is left out, and its text is said as it stands.
   */
  rates: Readonly<Record<string, string>>
  /** The ends of a word for several things, which may come before such a slash: "tokens", "requests". */
  plural: RegExp
  /** What is said for the parts of a reply that are drawn and not read. */
  cues: Cues
  /** What ✅, ❌ and ⚠️ are called. */
  signs: Readonly<Record<'check' | 'cross' | 'warning', string>>
  keys: Keys
  /** What is said for a key or a password, which is not read; and where it is, after "your key is". */
  secrets: Readonly<Record<'key' | 'password' | 'shown', string>>
  isPlural: (count: string) => boolean
  /** Whether "the 1990s" is written, so a round number before an s is a decade, not seconds. */
  hasDecades: boolean
  /** Abbreviations, said in full. */
  short: ReadonlyArray<Rule>
  /** Words the voice says wrong, as it has to be given them. */
  respelled?: ReadonlyArray<Rule>
  arrow: string
  and: string
  about: string
  /** What a lone "a" that is a letter is written as, where the voice would say the article. */
  letterA?: string
  /** How a person calls a file of each kind, where it is not the name every language uses. */
  kinds: Readonly<Record<string, string>>
  /**
   * What a person says for a name too long to read, a file's or a folder's, between the text
   * `before` it and `after` it; undefined where the name is better read as it is.
   */
  standIn: (noun: 'file' | 'folder', kind: string, before: string, after: string) => string | undefined
}

/**
 * A number as written, cut before its decimals: "1.250,5" as "1.250" and "5". Its last mark begins
 * them, unless three digits follow it, which are thousands: "1,250", but not "0.003".
 */
export function cutAmount(written: string): [whole: string, decimals: string] {
  const at = written.search(/[.,](?:\d{1,2}|\d{4,})$|(?<=^0)[.,]\d+$/)
  return at < 0 ? [written, ''] : [written.slice(0, at), written.slice(at + 1)]
}

/** A number as written, "1,5" or "1.250.000", as its value. */
function amountOf(written: string): number {
  const [whole, decimals] = cutAmount(written)
  return Number(`${whole.replace(/[.,]/g, '')}.${decimals}`)
}

/** Units that add an s for several, and those in `same` that do not change. */
function units(named: Record<string, string>, same: readonly string[] = ['hertz', 'kilohertz', 'megahertz', 'gigahertz']): Record<string, Unit> {
  return Object.fromEntries(Object.entries(named).map(([unit, name]) => [unit, [name, same.includes(name.toLowerCase()) ? name : `${name}s`] as const]))
}

/** A language's `rates`: each name of `named` by the ways it is written, and the measures written alike everywhere, "5 mg/kg". */
function rates(per: string, named: Record<string, string>, perMeasure = per): Record<string, string> {
  const times = Object.entries(named).flatMap(([name, written]) => written.split(' ').map(unit => [unit, `${per}${name}`]))
  return Object.fromEntries([...MEASURES.map(unit => [unit, `${perMeasure}${unit}`]), ...times])
}
export const MEASURES = ['kg', 'g', 'mg', 'mol', 'L', 'l', 'mL', 'ml', 'dL', 'dl', 'µL', 'm', 'km', 'cm', 'mm', 'nm', 'K', 'J', 'Pa']

/** A month's name in a date, from a year's twelve. */
const month = (names: string, number: number) => names.split(' ')[number - 1]

/**
 * The stand-in of a language that says "the file TypeScript" or "the TypeScript-file": after
 * the noun itself ("le fichier <name>") the kind alone; after another determiner no second
 * article, as the writer's own agrees with the noun they had in mind; after a word cut short
 * ("l'", "dell'") the name is read, since no article would fit.
 */
function standInOf(o: {
  file: string
  folder: string
  the: Record<'file' | 'folder', string>
  determiners: string
  /** German and Dutch say the kind first, joined to the noun: "TypeScript-Datei". */
  joined?: true
}): Words['standIn'] {
  return (noun, kind, before) => {
    const word = o[noun]
    if (new RegExp(`(?<!\\p{L})${word}\\p{L}{0,2}\\s+$`, 'iu').test(before)) return kind
    if (/['’]$/.test(before)) return undefined
    const named = kind === '' ? word : o.joined ? `${kind}-${word}` : `${word} ${kind}`
    return new RegExp(`(?<!\\p{L})(?:${o.determiners})\\s+$`, 'iu').test(before) ? named : `${o.the[noun]} ${named}`
  }
}

const ENGLISH: Words = {
  date: (day, number, year) => {
    const name = month('January February March April May June July August September October November December', number)
    return name === undefined ? undefined : `${name} ${day}, ${year}`
  },
  line: 'line',
  lines: 'lines',
  to: 'to',
  dot: 'dot',
  number: 'number',
  by: 'by',
  times: 'times',
  units: {
    ...units({
      ms: 'millisecond', µs: 'microsecond', s: 'second', sec: 'second', min: 'minute', h: 'hour', hr: 'hour',
      KB: 'kilobyte', kB: 'kilobyte', MB: 'megabyte', GB: 'gigabyte', TB: 'terabyte',
      Hz: 'hertz', kHz: 'kilohertz', MHz: 'megahertz', GHz: 'gigahertz', px: 'pixel',
      km: 'kilometer', mo: 'month', yr: 'year',
    }),
    'km/h': ['kilometer per hour', 'kilometers per hour'], 'm/s': ['meter per second', 'meters per second'],
  },
  dollar: ['dollar', 'dollars'],
  scales: { K: ['thousand', 'thousand'], M: ['million', 'million'], B: ['billion', 'billion'], T: ['trillion', 'trillion'] },
  of: '',
  per: 'per',
  rates: {
    ...rates('per ', {
      second: 's sec second', minute: 'min minute', hour: 'h hr hour', day: 'day', week: 'wk week', month: 'mo month', year: 'yr year',
      request: 'req request', op: 'op', token: 'token', frame: 'frame', user: 'user', session: 'session', turn: 'turn',
    }),
    'm²': 'per square meter', 'm³': 'per cubic meter', 'km²': 'per square kilometer', 'cm²': 'per square centimeter', 'cm³': 'per cubic centimeter',
    'mm²': 'per square millimeter', 'mm³': 'per cubic millimeter', 's²': 'per second squared',
  },
  plural: /[^s]s$/,
  cues: { code: 'Code', in: 'of', run: ['A command to run', 'Commands to run'], table: 'Table', row: ['row', 'rows'], formula: 'Formula', link: 'link', image: 'image', done: 'Done', todo: 'To do' },
  signs: { check: 'check', cross: 'cross', warning: 'warning' },
  keys: ['Command', 'Option', 'Control', 'Shift', 'Return'],
  secrets: { key: 'a key', password: 'a password', shown: 'on screen' },
  isPlural: count => count !== '1',
  hasDecades: true,
  short: [
    [/\be\.g\.,?/gi, 'for example'],
    [/\bi\.e\.,?/gi, 'that is'],
    [/\bw\.r\.t\.?/gi, 'with respect to'],
    [VERSUS, 'versus'],
    [/\bapprox\.(?=\s)/gi, 'approximately'],
    [/\bet al\./gi, 'and colleagues'],
    [/\bcf\.(?=\s)/gi, 'compare'],
    // As the law writes them: "Hadley v. Baxendale", "Amendment No. 4", "Sec. 2", "Art. 5".
    [/(?<=\p{Lu}[\p{L}.&'’]*\s)v\.(?=\s\p{Lu})/gu, 'versus'],
    [/\bNo\.\s?(?=\d)/g, 'number '],
    [/\bNos\.\s?(?=\d)/g, 'numbers '],
    [/\bSec\.\s?(?=\d)/g, 'section '],
    [/\bArt\.\s?(?=\d)/g, 'article '],
  ],
  // Each was wrong in the sounds the voice made of it, American and British: "kyoo-bek-tul", Vite
  // as "white", "C hash", "post-gurz", "ridiz", "in-um", "aid-m-potent", "la T X", "juppyter".
  respelled: [
    [/\bkubectl\b/g, 'cube-control'],
    [/(?<=\b[Vv])itest\b/g, 'ee-test'],
    [/(?<=\b[Vv])ite\b/g, 'eet'],
    [/(?<=\b[CF])#(?!\w)/g, ' sharp'],
    [/(?<=\b[Pp]ostgres)\b/g, 's'],
    [/(?<=\b[Rr]ed)is\b/g, 'diss'],
    [/\b(?=enums?\b)/g, 'e'],
    [/(?<=\b[Ii]dem)(?=poten(?:t|cy))/g, '-'],
    [/\bLaTeX\b/g, 'Laytech'],
    [/\bJupyter\b/g, 'Jupiter'],
    [/\btsconfig\b/g, 'TS-config'],
    // "Use the flag", "always use the flag": the verb, which the voice says as in "no use" where
    // no word before it tells. Not "Use cases", nor "Use of it".
    [/Us(?<=(?:^|[^\p{L}\p{N}\s])\s*Us)(?=es?\s(?!(?:cases?|of|by|is|was|and|or)\b))/gu, 'Uz'],
    [/(?<!\b(?:in|of|no|to|can|could|will|would|should|must|may|might|never|then|I|you|we|they|it|he|she|this|that|which)\s|n['’]t\s)\bus(?=es?\s(?:the|an?|it|its|them|this|that|these|those|your|our|my|their)\b)/gi, 'uz'],
    // "I read the file", "it has been read": the past. What may be the present is left: "I read
    // files with this tool", "you can read it", "I read the file each time it changes".
    [
      /read(?<=(?:(?:^|[^\p{L}\p{N}\s])\s*|\b(?:and|but|so|because|what)\s)I\s(?:(?:also|already|first|just|only|then)\s)?read)(?=\s(?:the|an?|all|both|every|each|it|its|this|that|these|those|through|your|\d+)\b)/giu,
      (read: string, at: number, text: string) => (/\b(?:if|when|whenever|before|until|always|usually|(?:each|every) time)\b/i.test(text) ? read : 'red'),
    ],
    [/(?<=\bbeen\s)read\b(?!-|\s(?:only|access|write)\b)/g, 'red'],
  ],
  arrow: 'to',
  and: 'and',
  about: 'about',
  // "eh" is read as the letter.
  letterA: 'eh',
  kinds: {},
  // "the TypeScript file", "the folder"; without a second "the" when one comes before it, or a
  // second "file" when one comes after.
  standIn: (noun, kind, before, after) => {
    const hasDeterminer = /\b(?:the|a|an|this|that|these|those|its|your|my|our|their|his|her)\s+$/i.test(before)
    const hasNoun = new RegExp(`^\\s+${noun}s?\\b`, 'i').test(after)
    return [hasDeterminer ? '' : 'the', kind, hasNoun ? '' : noun].filter(word => word !== '').join(' ')
  },
}

const FRENCH: Words = {
  date: (day, number, year) => {
    const name = month('janvier février mars avril mai juin juillet août septembre octobre novembre décembre', number)
    return name === undefined ? undefined : `${day === 1 ? '1er' : day} ${name} ${year}`
  },
  line: 'ligne',
  lines: 'lignes',
  to: 'à',
  dot: 'point',
  number: 'numéro',
  by: 'par',
  times: 'fois',
  // French also writes bytes as octets: Ko, Mo, Go, To.
  units: {
    ...units({
      ms: 'milliseconde', µs: 'microseconde', s: 'seconde', sec: 'seconde', min: 'minute', h: 'heure', hr: 'heure',
      KB: 'kilo-octet', kB: 'kilo-octet', Ko: 'kilo-octet', MB: 'méga-octet', Mo: 'méga-octet',
      GB: 'giga-octet', Go: 'giga-octet', TB: 'téra-octet', To: 'téra-octet',
      Hz: 'hertz', kHz: 'kilohertz', MHz: 'mégahertz', GHz: 'gigahertz', px: 'pixel',
      km: 'kilomètre',
    }, ['hertz', 'kilohertz', 'mégahertz', 'gigahertz']),
    'km/h': ['kilomètre par heure', 'kilomètres par heure'], 'm/s': ['mètre par seconde', 'mètres par seconde'],
  },
  dollar: ['dollar', 'dollars'],
  scales: { K: ['mille', 'mille'], M: ['million', 'millions'], B: ['milliard', 'milliards'], T: ['billion', 'billions'] },
  of: 'de',
  per: 'par',
  rates: {
    ...rates('par ', { seconde: 's sec seconde', minute: 'min minute', heure: 'h heure', jour: 'j jour', semaine: 'semaine', mois: 'mois', an: 'an' }),
    'm²': 'par mètre carré', 'm³': 'par mètre cube',
  },
  plural: /[^s]s$/,
  cues: { code: 'Code', in: 'de', run: ['Une commande à lancer', 'Commandes à lancer'], table: 'Tableau', row: ['ligne', 'lignes'], formula: 'Formule', link: 'lien', image: 'image', done: 'Fait', todo: 'À faire' },
  signs: { check: 'coche', cross: 'croix', warning: 'attention' },
  keys: ['Commande', 'Option', 'Contrôle', 'Majuscule', 'Entrée'],
  secrets: { key: 'une clé', password: 'un mot de passe', shown: "à l'écran" },
  isPlural: count => amountOf(count) >= 2,
  hasDecades: false,
  short: [
    [/\be\.g\.,?/gi, 'par exemple'],
    [/\bp\.\s?ex\.,?/gi, 'par exemple'],
    [/\bi\.e\.,?/gi, "c'est-à-dire"],
    [/\bc\.?-?à\.?-?d\.?(?!\p{L})/giu, "c'est-à-dire"],
    [VERSUS, 'contre'],
    [/\bet al\./gi, 'et collègues'],
    [/\bcf\.(?=\s)/gi, 'voir'],
    [/\benv\.(?=\s)/gi, 'environ'],
  ],
  arrow: 'vers',
  and: 'et',
  about: 'environ',
  kinds: { txt: 'texte', mp4: 'vidéo', onnx: 'modèle' },
  standIn: standInOf({
    file: 'fichier',
    folder: 'dossier',
    the: { file: 'le', folder: 'le' },
    determiners: 'le|la|les|un|une|ce|cet|cette|ces|du|des|au|aux|mon|ton|son|notre|votre|leur|chaque',
  }),
}

const SPANISH: Words = {
  date: (day, number, year) => {
    const name = month('enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre', number)
    return name === undefined ? undefined : `${day} de ${name} de ${year}`
  },
  line: 'línea',
  lines: 'líneas',
  to: 'a',
  dot: 'punto',
  number: 'número',
  by: 'por',
  times: 'veces',
  units: {
    ...units({
      ms: 'milisegundo', µs: 'microsegundo', s: 'segundo', sec: 'segundo', min: 'minuto', h: 'hora', hr: 'hora',
      KB: 'kilobyte', kB: 'kilobyte', MB: 'megabyte', GB: 'gigabyte', TB: 'terabyte',
      Hz: 'hercio', kHz: 'kilohercio', MHz: 'megahercio', GHz: 'gigahercio',
    }),
    px: ['píxel', 'píxeles'],
    km: ['kilómetro', 'kilómetros'], 'km/h': ['kilómetro por hora', 'kilómetros por hora'], 'm/s': ['metro por segundo', 'metros por segundo'],
  },
  dollar: ['dólar', 'dólares'],
  scales: { K: ['mil', 'mil'], M: ['millón', 'millones'], B: ['mil millones', 'mil millones'], T: ['billón', 'billones'] },
  of: 'de',
  per: 'por',
  rates: {
    ...rates('por ', { segundo: 's seg segundo', minuto: 'min minuto', hora: 'h hora', 'día': 'día', semana: 'semana', mes: 'mes', 'año': 'año' }),
    'm²': 'por metro cuadrado', 'm³': 'por metro cúbico',
  },
  plural: /[^s]s$/,
  cues: { code: 'Código', in: 'de', run: ['Un comando para ejecutar', 'Comandos para ejecutar'], table: 'Tabla', row: ['fila', 'filas'], formula: 'Fórmula', link: 'enlace', image: 'imagen', done: 'Hecho', todo: 'Pendiente' },
  signs: { check: 'check', cross: 'cruz', warning: 'atención' },
  keys: ['Comando', 'Opción', 'Control', 'Mayúsculas', 'Intro'],
  secrets: { key: 'una clave', password: 'una contraseña', shown: 'visible en pantalla' },
  isPlural: count => count !== '1',
  hasDecades: false,
  short: [
    [/\be\.g\.,?/gi, 'por ejemplo'],
    [/\bp\.\s?ej\.,?/gi, 'por ejemplo'],
    [/\bi\.e\.,?/gi, 'es decir'],
    [VERSUS, 'contra'],
    [/\baprox\.(?=\s)/gi, 'aproximadamente'],
    [/\bet al\./gi, 'y colegas'],
    [/\bcf\.(?=\s)/gi, 'véase'],
  ],
  arrow: 'hacia',
  and: 'y',
  about: 'aproximadamente',
  kinds: { txt: 'de texto', png: 'de imagen', jpg: 'de imagen', jpeg: 'de imagen', gif: 'de imagen', webp: 'de imagen', wav: 'de audio', mp3: 'de audio', mp4: 'de vídeo', onnx: 'de modelo', log: 'de registro' },
  standIn: standInOf({
    file: 'archivo',
    folder: 'carpeta',
    the: { file: 'el', folder: 'la' },
    determiners: 'el|la|los|las|un|una|este|esta|ese|esa|del|al|su|mi|tu|nuestro|nuestra|cada',
  }),
}

const ITALIAN: Words = {
  date: (day, number, year) => {
    const name = month('gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre', number)
    return name === undefined ? undefined : `${day === 1 ? 'primo' : day} ${name} ${year}`
  },
  line: 'riga',
  lines: 'righe',
  to: 'a',
  dot: 'punto',
  number: 'numero',
  by: 'per',
  times: 'volte',
  units: {
    ms: ['millisecondo', 'millisecondi'], µs: ['microsecondo', 'microsecondi'], s: ['secondo', 'secondi'], sec: ['secondo', 'secondi'], min: ['minuto', 'minuti'],
    h: ['ora', 'ore'], hr: ['ora', 'ore'],
    KB: ['kilobyte', 'kilobyte'], kB: ['kilobyte', 'kilobyte'], MB: ['megabyte', 'megabyte'], GB: ['gigabyte', 'gigabyte'], TB: ['terabyte', 'terabyte'],
    Hz: ['hertz', 'hertz'], kHz: ['kilohertz', 'kilohertz'], MHz: ['megahertz', 'megahertz'], GHz: ['gigahertz', 'gigahertz'], px: ['pixel', 'pixel'],
    km: ['chilometro', 'chilometri'], 'km/h': ['chilometro orario', 'chilometri orari'], 'm/s': ['metro al secondo', 'metri al secondo'],
  },
  dollar: ['dollaro', 'dollari'],
  scales: { K: ['mille', 'mila'], M: ['milione', 'milioni'], B: ['miliardo', 'miliardi'], T: ['bilione', 'bilioni'] },
  of: 'di',
  per: 'al',
  rates: {
    ...rates('', { 'al secondo': 's sec secondo', 'al minuto': 'min minuto', "all'ora": 'h ora', 'al giorno': 'giorno', 'alla settimana': 'settimana', 'al mese': 'mese', "all'anno": 'anno' }, 'per '),
    'm²': 'al metro quadrato', 'm³': 'al metro cubo',
  },
  plural: /[ei]$|^(?:token|file|commit|frame|volta)$/,
  cues: { code: 'Codice', in: 'di', run: ['Un comando da eseguire', 'Comandi da eseguire'], table: 'Tabella', row: ['riga', 'righe'], formula: 'Formula', link: 'link', image: 'immagine', done: 'Fatto', todo: 'Da fare' },
  signs: { check: 'spunta', cross: 'croce', warning: 'attenzione' },
  keys: ['Comando', 'Opzione', 'Controllo', 'Maiuscole', 'Invio'],
  secrets: { key: 'una chiave', password: 'una password', shown: 'sullo schermo' },
  isPlural: count => count !== '1',
  hasDecades: false,
  short: [
    [/\be\.g\.,?/gi, 'per esempio'],
    [/\b(?:ad|p\.|per)\s?es\.,?/gi, 'per esempio'],
    [/\bi\.e\.,?/gi, 'cioè'],
    [/\becc\./gi, 'eccetera'],
    [VERSUS, 'contro'],
    [/\bca\.(?=\s)/gi, 'circa'],
    [/\bet al\./gi, 'e colleghi'],
    [/\bcf\.(?=\s)/gi, 'vedi'],
  ],
  arrow: 'verso',
  and: 'e',
  about: 'circa',
  kinds: { txt: 'di testo', png: 'immagine', jpg: 'immagine', jpeg: 'immagine', gif: 'immagine', webp: 'immagine', onnx: 'del modello', log: 'di log' },
  standIn: standInOf({
    file: 'file',
    folder: 'cartella',
    the: { file: 'il', folder: 'la' },
    determiners: 'il|lo|la|i|gli|le|un|uno|una|questo|questa|quel|quella|nel|nella|del|della|al|alla|dal|dalla|sul|sulla|mio|tuo|suo|ogni',
  }),
}

const PORTUGUESE: Words = {
  date: (day, number, year) => {
    const name = month('janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro', number)
    return name === undefined ? undefined : `${day === 1 ? 'primeiro' : day} de ${name} de ${year}`
  },
  line: 'linha',
  lines: 'linhas',
  to: 'a',
  dot: 'ponto',
  number: 'número',
  by: 'por',
  times: 'vezes',
  units: {
    ...units({
      ms: 'milissegundo', µs: 'microssegundo', s: 'segundo', sec: 'segundo', min: 'minuto', h: 'hora', hr: 'hora',
      KB: 'kilobyte', kB: 'kilobyte', MB: 'megabyte', GB: 'gigabyte', TB: 'terabyte',
      Hz: 'hertz', kHz: 'kilohertz', MHz: 'megahertz', GHz: 'gigahertz', px: 'pixel',
      km: 'quilômetro',
    }),
    'km/h': ['quilômetro por hora', 'quilômetros por hora'], 'm/s': ['metro por segundo', 'metros por segundo'],
  },
  dollar: ['dólar', 'dólares'],
  scales: { K: ['mil', 'mil'], M: ['milhão', 'milhões'], B: ['bilhão', 'bilhões'], T: ['trilhão', 'trilhões'] },
  of: 'de',
  per: 'por',
  rates: {
    ...rates('por ', { segundo: 's seg segundo', minuto: 'min minuto', hora: 'h hora', dia: 'dia', semana: 'semana', 'mês': 'mês', ano: 'ano' }),
    'm²': 'por metro quadrado', 'm³': 'por metro cúbico',
  },
  plural: /[^s]s$/,
  cues: { code: 'Código', in: 'de', run: ['Um comando para executar', 'Comandos para executar'], table: 'Tabela', row: ['linha', 'linhas'], formula: 'Fórmula', link: 'link', image: 'imagem', done: 'Feito', todo: 'A fazer' },
  signs: { check: 'visto', cross: 'xis', warning: 'atenção' },
  keys: ['Comando', 'Option', 'Control', 'Shift', 'Enter'],
  secrets: { key: 'uma chave', password: 'uma senha', shown: 'visível na tela' },
  isPlural: count => count !== '1',
  hasDecades: false,
  short: [
    [/\be\.g\.,?/gi, 'por exemplo'],
    [/\bp\.\s?ex\.,?/gi, 'por exemplo'],
    [/\bi\.e\.,?/gi, 'isto é'],
    [VERSUS, 'contra'],
    [/\baprox\.(?=\s)/gi, 'aproximadamente'],
    [/\bet al\./gi, 'e colegas'],
    [/\bcf\.(?=\s)/gi, 'veja'],
  ],
  arrow: 'para',
  and: 'e',
  about: 'cerca de',
  kinds: { txt: 'de texto', png: 'de imagem', jpg: 'de imagem', jpeg: 'de imagem', gif: 'de imagem', webp: 'de imagem', wav: 'de áudio', mp3: 'de áudio', mp4: 'de vídeo', onnx: 'de modelo', log: 'de log' },
  standIn: standInOf({
    file: 'arquivo',
    folder: 'pasta',
    the: { file: 'o', folder: 'a' },
    determiners: 'o|a|os|as|um|uma|este|esta|esse|essa|no|na|do|da|ao|à|pelo|pela|neste|nesta|deste|desta|seu|sua|meu|minha|cada',
  }),
}

const GERMAN_MONTHS = 'Januar Februar März April Mai Juni Juli August September Oktober November Dezember'
const GERMAN_ONES = ['', 'ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun']

/**
 * A day of the month as German says it, "15." as "fünfzehnter": the voice reads the figure and
 * its dot as "fünfzehn", then stops. With the ending the words `before` it ask for: "am
 * fünfzehnten", "der fünfzehnte", "fünfzehnter November".
 */
function germanDay(day: number, before: string): string {
  const early = ['', 'erst', 'zweit', 'dritt', 'viert', 'fünft', 'sechst', 'siebt', 'acht', 'neunt', 'zehnt', 'elft', 'zwölft']
  const teen = day === 16 ? 'sech' : day === 17 ? 'sieb' : GERMAN_ONES[day - 10]
  const stem =
    day <= 12
      ? early[day]
      : day < 20
        ? `${teen}zehnt`
        : `${day % 10 === 0 ? '' : `${GERMAN_ONES[day % 10]}und`}${day < 30 ? 'zwanzig' : 'dreißig'}st`
  const ending = /(?:^|\s)(?:am|vom|zum|dem|den|beim)\s+$/i.test(before) ? 'en' : /(?:^|\s)(?:der|die|das)\s+$/i.test(before) ? 'e' : 'er'
  return `${stem}${ending}`
}

const GERMAN: Words = {
  date: (day, number, year, before) => {
    const name = month(GERMAN_MONTHS, number)
    return name === undefined ? undefined : `${germanDay(day, before)} ${name} ${year}`
  },
  line: 'Zeile',
  lines: 'Zeilen',
  to: 'bis',
  dot: 'Punkt',
  number: 'Nummer',
  by: 'mal',
  times: 'mal',
  units: {
    ms: ['Millisekunde', 'Millisekunden'], µs: ['Mikrosekunde', 'Mikrosekunden'], s: ['Sekunde', 'Sekunden'], sec: ['Sekunde', 'Sekunden'], min: ['Minute', 'Minuten'],
    h: ['Stunde', 'Stunden'], hr: ['Stunde', 'Stunden'],
    KB: ['Kilobyte', 'Kilobyte'], kB: ['Kilobyte', 'Kilobyte'], MB: ['Megabyte', 'Megabyte'], GB: ['Gigabyte', 'Gigabyte'], TB: ['Terabyte', 'Terabyte'],
    Hz: ['Hertz', 'Hertz'], kHz: ['Kilohertz', 'Kilohertz'], MHz: ['Megahertz', 'Megahertz'], GHz: ['Gigahertz', 'Gigahertz'], px: ['Pixel', 'Pixel'],
    km: ['Kilometer', 'Kilometer'], 'km/h': ['Kilometer pro Stunde', 'Kilometer pro Stunde'], 'm/s': ['Meter pro Sekunde', 'Meter pro Sekunde'],
  },
  dollar: ['Dollar', 'Dollar'],
  scales: { K: ['tausend', 'tausend'], M: ['Million', 'Millionen'], B: ['Milliarde', 'Milliarden'], T: ['Billion', 'Billionen'] },
  of: '',
  per: 'pro',
  rates: {
    ...rates('pro ', { Sekunde: 's Sekunde', Minute: 'min Minute', Stunde: 'h Stunde', Tag: 'Tag', Woche: 'Woche', Monat: 'Monat', Jahr: 'Jahr' }),
    'm²': 'pro Quadratmeter', 'm³': 'pro Kubikmeter',
  },
  plural: /(?:[^s]s|e|en|er|mal|token)$/i,
  cues: { code: 'Code', in: '', run: ['Ein Befehl zum Ausführen', 'Befehle zum Ausführen'], table: 'Tabelle', row: ['Zeile', 'Zeilen'], formula: 'Formel', link: 'Link', image: 'Bild', done: 'Erledigt', todo: 'Offen' },
  signs: { check: 'Häkchen', cross: 'Kreuz', warning: 'Achtung' },
  keys: ['Command', 'Option', 'Control', 'Shift', 'Enter'],
  secrets: { key: 'ein Token', password: 'ein Passwort', shown: 'auf dem Bildschirm' },
  isPlural: count => count !== '1',
  hasDecades: false,
  short: [
    // A date as German writes it, "15. November": its day said as it is, not as a figure and a stop.
    [new RegExp(`(?<![\\d.])(\\d{1,2})\\.(?=\\s+(?:${GERMAN_MONTHS.replace(/ /g, '|')})(?!\\p{L}))`, 'gu'), (_, day: string, at: number, text: string) => germanDay(Number(day), text.slice(0, at))],
    [/\bz\.\s?B\.,?/g, 'zum Beispiel'],
    [/\be\.g\.,?/gi, 'zum Beispiel'],
    [/\bd\.\s?h\.,?/g, 'das heißt'],
    [/\bi\.e\.,?/gi, 'das heißt'],
    [/\bbzw\./g, 'beziehungsweise'],
    [/\busw\./g, 'und so weiter'],
    [/\bggf\./g, 'gegebenenfalls'],
    [/\bu\.\s?a\.(?=\s)/g, 'unter anderem'],
    [/\bca\.(?=\s)/gi, 'circa'],
    [VERSUS, 'gegen'],
    [/\bvgl\.(?=\s)/gi, 'vergleiche'],
  ],
  arrow: 'nach',
  and: 'und',
  about: 'etwa',
  kinds: { txt: 'Text', png: 'Bild', jpg: 'Bild', jpeg: 'Bild', gif: 'Bild', webp: 'Bild', wav: 'Audio', mp3: 'Audio', mp4: 'Video', onnx: 'Modell', log: 'Log', sh: 'Shell', bash: 'Shell', zsh: 'Shell' },
  standIn: standInOf({
    file: 'Datei',
    folder: 'Ordner',
    the: { file: 'die', folder: 'der' },
    determiners: 'der|die|das|den|dem|des|ein|eine|einen|einem|einer|im|vom|zum|zur|beim|ins|diese|dieser|diesem|diesen|dieses|jede|jeder',
    joined: true,
  }),
}

const DUTCH: Words = {
  date: (day, number, year) => {
    const name = month('januari februari maart april mei juni juli augustus september oktober november december', number)
    return name === undefined ? undefined : `${day} ${name} ${year}`
  },
  line: 'regel',
  lines: 'regels',
  to: 'tot',
  dot: 'punt',
  number: 'nummer',
  by: 'bij',
  times: 'keer',
  units: {
    ms: ['milliseconde', 'milliseconden'], µs: ['microseconde', 'microseconden'], s: ['seconde', 'seconden'], sec: ['seconde', 'seconden'], min: ['minuut', 'minuten'],
    h: ['uur', 'uur'], hr: ['uur', 'uur'],
    KB: ['kilobyte', 'kilobyte'], kB: ['kilobyte', 'kilobyte'], MB: ['megabyte', 'megabyte'], GB: ['gigabyte', 'gigabyte'], TB: ['terabyte', 'terabyte'],
    Hz: ['hertz', 'hertz'], kHz: ['kilohertz', 'kilohertz'], MHz: ['megahertz', 'megahertz'], GHz: ['gigahertz', 'gigahertz'], px: ['pixel', 'pixels'],
    km: ['kilometer', 'kilometer'], 'km/h': ['kilometer per uur', 'kilometer per uur'], 'm/s': ['meter per seconde', 'meter per seconde'],
  },
  dollar: ['dollar', 'dollar'],
  scales: { K: ['duizend', 'duizend'], M: ['miljoen', 'miljoen'], B: ['miljard', 'miljard'], T: ['biljoen', 'biljoen'] },
  of: '',
  per: 'per',
  rates: {
    ...rates('per ', { seconde: 's seconde', minuut: 'min minuut', uur: 'u uur', dag: 'dag', week: 'week', maand: 'maand', jaar: 'jaar' }),
    'm²': 'per vierkante meter', 'm³': 'per kubieke meter',
  },
  plural: /(?:[^s]s|en|keer)$/,
  cues: { code: 'Code', in: '', run: ['Een opdracht om uit te voeren', 'Opdrachten om uit te voeren'], table: 'Tabel', row: ['rij', 'rijen'], formula: 'Formule', link: 'link', image: 'afbeelding', done: 'Klaar', todo: 'Te doen' },
  signs: { check: 'vinkje', cross: 'kruisje', warning: 'let op' },
  keys: ['Command', 'Option', 'Control', 'Shift', 'Enter'],
  secrets: { key: 'een sleutel', password: 'een wachtwoord', shown: 'op het scherm' },
  isPlural: count => count !== '1',
  hasDecades: false,
  short: [
    [/\b(?:bijv|bv)\.,?/gi, 'bijvoorbeeld'],
    [/\be\.g\.,?/gi, 'bijvoorbeeld'],
    [/\bd\.w\.z\.,?/gi, 'dat wil zeggen'],
    [/\bi\.e\.,?/gi, 'dat wil zeggen'],
    [/\benz\./gi, 'enzovoort'],
    [/\bo\.a\.(?=\s)/gi, 'onder andere'],
    [/\bca\.(?=\s)/gi, 'circa'],
    [VERSUS, 'tegen'],
  ],
  arrow: 'naar',
  and: 'en',
  about: 'ongeveer',
  kinds: { txt: 'tekst', png: 'afbeeldings', jpg: 'afbeeldings', jpeg: 'afbeeldings', gif: 'afbeeldings', webp: 'afbeeldings', onnx: 'model' },
  standIn: standInOf({
    file: 'bestand',
    folder: 'map',
    the: { file: 'het', folder: 'de' },
    determiners: 'de|het|een|dit|dat|deze|die|mijn|je|jouw|zijn|haar|ons|onze|hun|elk|elke',
    joined: true,
  }),
}

const { letterA: _english, respelled: _respelled, ...PLAIN } = ENGLISH
const HINDI: Words = { ...PLAIN, hasDecades: false }

export const WORDS: Record<Spoken, Words> = {
  en: ENGLISH,
  fr: FRENCH,
  es: SPANISH,
  it: ITALIAN,
  pt: PORTUGUESE,
  // Hindi says these marks in English words, as its speakers do when they talk about code:
  // "reader dot ts, line 42". Without the "eh" that stands for a letter a in an English sentence.
  hi: HINDI,
  de: GERMAN,
  nl: DUTCH,
}

/** The months German writes after a day's figure and dot, "15. November": that dot ends no sentence. */
export const MONTH_AFTER_DAY = new RegExp(`^(?:${GERMAN_MONTHS.replace(/ /g, '|')})(?!\\p{L})`, 'u')
