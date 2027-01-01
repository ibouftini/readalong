// What is sent to the voice: a sentence's text, made easy to say.
//
// Each rule fixes something the bundled voice (Kokoro-82M, whose words go through espeak-ng)
// was heard to get wrong in Claude Code replies, checked with the voice's own phonemizer: paths
// read "slash" by "slash", ranges read "two dash three", "2x" read "two ex", inline maths read
// "dollar x two dollar". The wording follows the scientific-reader conventions where they apply
// ("x squared", "x i" for a subscript, "big O of n"). The rules are mechanical and careful: one
// that cannot tell what a mark means leaves it alone, since the voice already reads most symbols
// (≤, ±, %, °C), camelCase, snake_case, and acronyms inside a sentence well.
//
// The rules are the same in every language readalong reads; the words they put in place of a
// mark are that language's (words.ts): "reader.ts:42" is "reader dot ts, line 42" in an English
// sentence and "reader point ts, ligne 42" in a French one.
//
// Equations and code names are English in every sentence: "x squared plus y squared", "settings
// now", "git push". In a sentence of another language they are held aside while its rules run,
// then put back, and the sentence says which of its words they are (`Said.english`), so the
// voice says those by English rules.

import { LONE_GREEK } from './language'
import type { Spoken } from './language'
import { cutAmount, MEASURES, WORDS } from './words'
import type { Scale, Words } from './words'

/** File extensions read as "name dot extension". */
const EXTENSIONS =
  'ts|tsx|js|jsx|mjs|cjs|json|jsonl|md|mdx|py|ipynb|sh|bash|zsh|ps1|yaml|yml|toml|lock|txt|csv|tsv|' +
  'css|scss|html|xml|svg|png|jpg|jpeg|gif|webp|pdf|wav|mp3|mp4|onnx|npz|bin|log|env|ini|cfg|conf|' +
  'rs|go|java|kt|c|h|cpp|hpp|cs|rb|php|swift|sql|vue|svelte|lua|r|tex|bib'

/** How a person calls a file of each kind, to stand in for a name too long to say; and the code in a block. */
const KINDS: Record<string, string> = {
  ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript',
  cjs: 'JavaScript', json: 'JSON', jsonl: 'JSON', md: 'Markdown', mdx: 'Markdown', py: 'Python',
  ipynb: 'notebook', sh: 'shell', bash: 'shell', zsh: 'shell', yaml: 'YAML', yml: 'YAML',
  toml: 'TOML', txt: 'text', csv: 'CSV', tsv: 'TSV', css: 'CSS', scss: 'CSS', html: 'HTML',
  xml: 'XML', svg: 'SVG', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image',
  pdf: 'PDF', wav: 'audio', mp3: 'audio', mp4: 'video', log: 'log', lock: 'lock', rs: 'Rust',
  go: 'Go', java: 'Java', rb: 'Ruby', php: 'PHP', sql: 'SQL', tex: 'LaTeX', onnx: 'model',
}

/** The languages a code block may be in, among those kinds, and those that no kind above names. */
const CODE_KINDS = /^(?:TypeScript|JavaScript|Python|JSON|YAML|TOML|CSS|HTML|XML|SVG|Markdown|Rust|Go|Java|Ruby|PHP|SQL|LaTeX)$/
const MORE_CODE = new Map(Object.entries({
  c: 'C', h: 'C', cpp: 'C++', 'c++': 'C++', cs: 'C sharp', csharp: 'C sharp', kt: 'Kotlin', kotlin: 'Kotlin', swift: 'Swift',
  golang: 'Go', jsonc: 'JSON', vue: 'Vue', svelte: 'Svelte', lua: 'Lua', r: 'R', graphql: 'GraphQL',
}))
const SHELL = /^(?:sh|bash|zsh|fish|shell|ps1|powershell|pwsh|bat|cmd)$/

export type CodeIn = { name: string } | { commands: 'one' | 'several' }

/**
 * What a code block holds, from the word after its backquotes: the language's name as it is said;
 * or, in a shell's block, whether it is one command to run or several, where a script that begins
 * with "#!" is a file's. Undefined where the word is missing or not known.
 */
export function codeIn(mark: string, lines: readonly string[]): CodeIn | undefined {
  const word = mark.toLowerCase()
  if (SHELL.test(word)) {
    if (/^\s*#!/.test(lines[0] ?? '')) return { name: 'shell' }
    // A line that goes on from the one before, a comment and a blank are no commands of their own.
    const commands = lines.filter((line, i) => /^\s*[^\s#]/.test(line) && !/[\\`^]\s*$/.test(lines[i - 1] ?? ''))
    return commands.length === 0 ? undefined : { commands: commands.length === 1 ? 'one' : 'several' }
  }
  const kind = KINDS[word] ?? Object.values(KINDS).find(name => name.toLowerCase() === word)
  const name = MORE_CODE.get(word) ?? (kind !== undefined && CODE_KINDS.test(kind) ? kind : undefined)
  return name === undefined ? undefined : { name }
}

const GREEK = [
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta',
  'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'rho', 'sigma', 'tau', 'upsilon', 'phi',
  'varphi', 'chi', 'psi', 'omega',
]

/** LaTeX commands read as words; the Greek letters are added below. */
const TEX_WORDS: Record<string, string> = {
  le: 'is at most', leq: 'is at most', ge: 'is at least', geq: 'is at least', ne: 'is not equal to',
  neq: 'is not equal to', approx: 'is approximately', simeq: 'is approximately', sim: 'is distributed as', equiv: 'is equivalent to',
  cong: 'is congruent to', propto: 'is proportional to', ll: 'is much less than', gg: 'is much greater than',
  triangleq: 'is defined as', coloneqq: 'is defined as', perp: 'perpendicular to', parallel: 'parallel to',
  in: 'in', notin: 'not in', ni: 'contains', subset: 'subset of', subseteq: 'subset of', supset: 'superset of', supseteq: 'superset of',
  cup: 'union', cap: 'intersected with', setminus: 'minus', emptyset: 'the empty set', varnothing: 'the empty set', mid: 'given', nmid: 'does not divide',
  to: 'to', rightarrow: 'to', longrightarrow: 'to', hookrightarrow: 'to', leftarrow: 'is set to', mapsto: 'maps to',
  Rightarrow: 'implies', Longrightarrow: 'implies', implies: 'implies', iff: 'if and only if', Leftrightarrow: 'if and only if', Longleftrightarrow: 'if and only if',
  forall: 'for all', exists: 'there exists', nexists: 'there is no', land: 'and', wedge: 'and', lor: 'or', vee: 'or', neg: 'not', lnot: 'not',
  infty: 'infinity', pm: 'plus or minus', mp: 'minus or plus', cdot: 'times', times: 'times', div: 'divided by', circ: 'of',
  oplus: 'o plus', otimes: 'o times', odot: 'o dot', star: 'star', ast: 'star', dagger: 'dagger', prime: 'prime', angle: 'angle',
  log: 'log', ln: 'natural log', exp: 'exp', sin: 'sine', cos: 'cosine', tan: 'tangent', max: 'max',
  min: 'min', arg: 'arg', lim: 'the limit of', pmod: 'mod', bmod: 'mod', Pr: 'the probability', partial: 'partial', nabla: 'the gradient of',
  napprox: 'is not approximately', nequiv: 'is not equivalent to', lesssim: 'is at most about', gtrsim: 'is at least about',
  nsubset: 'not subset of', nsubseteq: 'not subset of', subsetneq: 'strict subset of', supsetneq: 'strict superset of', vdash: 'proves', models: 'models',
  ldots: 'and so on', cdots: 'and so on', dots: 'and so on', ell: 'l', hbar: 'h bar', langle: '', rangle: '',
}
for (const letter of GREEK) TEX_WORDS[letter] = letter.replace(/^var/, '')
for (const letter of GREEK) TEX_WORDS[letter[0]!.toUpperCase() + letter.slice(1)] = `capital ${letter}`

/** Signs by the command that is written for them, so that one table names both. */
const MATHS_SIGNS: Record<string, string> = {
  '≤': 'le', '≥': 'ge', '≠': 'ne', '≈': 'approx', '≃': 'simeq', '≅': 'cong', '≡': 'equiv', '∼': 'sim', '∝': 'propto', '≪': 'll', '≫': 'gg', '≜': 'triangleq', '≔': 'coloneqq', '≉': 'napprox', '≢': 'nequiv', '≲': 'lesssim', '≳': 'gtrsim',
  '∈': 'in', '∉': 'notin', '∋': 'ni', '⊂': 'subset', '⊆': 'subseteq', '⊃': 'supset', '⊇': 'supseteq', '∪': 'cup', '∩': 'cap', '∖': 'setminus', '∅': 'emptyset', '∣': 'mid', '⊄': 'nsubseteq', '⊊': 'subsetneq', '⊋': 'supsetneq',
  '→': 'to', '←': 'leftarrow', '↦': 'mapsto', '⇒': 'implies', '⟹': 'implies', '⇔': 'iff', '⟺': 'iff', '⊢': 'vdash', '⊨': 'models', '∀': 'forall', '∃': 'exists', '∄': 'nexists', '∧': 'wedge', '∨': 'vee', '¬': 'neg',
  '∞': 'infty', '±': 'pm', '∓': 'mp', '·': 'cdot', '⋅': 'cdot', '×': 'times', '÷': 'div', '∘': 'circ', '⊕': 'oplus', '⊗': 'otimes', '⊙': 'odot', '′': 'prime', 'ħ': 'hbar', 'ℏ': 'hbar',
  '∑': 'sum', '∏': 'prod', '∫': 'int', '∬': 'iint', '∮': 'oint', '∂': 'partial', '∇': 'nabla', 'Δ': 'delta', '⊥': 'perp', '⟂': 'perp', '∥': 'parallel', '∠': 'angle',
  '⌊': 'lfloor', '⌋': 'rfloor', '⌈': 'lceil', '⌉': 'rceil', '‖': 'Vert', '⟨': 'langle', '⟩': 'rangle',
}

const GREEK_NAMES: Record<string, string> = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ϑ: 'theta',
  ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi', ο: 'omicron', π: 'pi', ρ: 'rho', σ: 'sigma', ς: 'sigma',
  τ: 'tau', υ: 'upsilon', φ: 'phi', ϕ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega',
}

/**
 * Greek letters standing alone, by name: "σ = 1.2" as "sigma = 1.2". The letters of a Greek word
 * are left, for text.ts to leave out. Δ and Ω are said as they are, "delta t"; other capitals as
 * capitals, which are other quantities than their small letters.
 */
export function nameGreek(text: string): string {
  // "∆", the sign of an increment, is written for the letter.
  return text.replace(/∆/g, 'Δ').replace(LONE_GREEK, (letter: string, at: number, whole: string) => {
    // "20 μs": the prefix micro, which has a sign of its own.
    if (letter === 'μ' && /^[smgLlAVWF](?![\p{L}\p{N}])/u.test(whole.slice(at + 1)) && /[\d\s]$/.test(whole.slice(0, at))) return 'µ'
    const name = GREEK_NAMES[letter.toLowerCase()]
    if (name === undefined) return letter
    const isCapital = letter !== letter.toLowerCase() && !'ΔΩ'.includes(letter)
    const isJoined = (beside: string) => /[\p{L}\p{N}]/u.test(beside)
    return `${isJoined(whole.charAt(at - 1)) ? ' ' : ''}${isCapital ? 'capital ' : ''}${name}${isJoined(whole.charAt(at + 1)) ? ' ' : ''}`
  })
}

/** A lone "a" as the letter: the voice reads it as the article, and "eh" as the letter. In a path it is a folder's name. */
const spellA = (text: string) => text.replace(/(?<![\w'/-])[aA](?![\w'/])/g, 'eh')

/** The dashes of an option: "--verbose", "-v". Not a number's minus, nor what stands between two words. */
const OPTION = /(?<![^\s"'`([{|,])--?(?=[A-Za-z])/g
/** A slash command, alone or with what it is given: "/readalong", "/model opus". A path of one folder, "/tmp", is written alike. */
const COMMAND = /^\s*\/(?=[A-Za-z][\w:-]*(?:\s|$))/

/** An option with its dashes said once, as the word `dash` holds: "dash verbose". */
export const sayOptions = (code: string, dash = 'dash') => code.replace(OPTION, `${dash} `)

/** A code span: its operators as words, `run()` as "run", a variable `a` as the letter. In English, in every sentence. */
export function sayCode(code: string): string {
  return sayOptions(code.trim())
    // What ✅ and ❌ mean is said in a sentence; in code they are only characters.
    .replace(SIGNS, ' ')
    .replace(/^↩[\ufe0e\ufe0f]?$/, 'Return')
    .replace(COMMAND, 'slash ')
    .replace(/(?<![\w'/-])a(?![\w'/])/g, 'eh')
    .replace(/^([\w.$]+)\(\)$/, '$1')
    // awk's and the shell's "$1" is a field or an argument, not a price.
    .replace(/\$(?=\d(?!\d|[.,]\d))/g, 'dollar ')
    // `claude plugin test .`: a lone dot is "this folder", not a full stop.
    .replace(/(^|\s)\.(?=\s|$)/g, '$1dot')
    .replace(/\s*(?:===|==)\s*/g, ' equals ')
    .replace(/\s*(?:!==|!=)\s*/g, ' is not ')
    .replace(/\s*&&\s*/g, ' and ')
    .replace(/\s*\|\|\s*/g, ' or ')
    .replace(/\s*(?:=>|->)\s*/g, ' to ')
}

/**
 * Inline maths between dollar signs: $ then no space ... no space then $. A command, a power or an
 * index may stand against a word: "CO$_2$", "25$^\circ$C", "3$\times$4". Any other $ after a letter
 * or a digit is an amount's ("R$ 5", "5$/an"), and one before a capital or after a slash is the
 * shell's: "$HOME/$USER".
 */
const FORMULA = /\$(\\[A-Za-z]+)\$|\$(?=[\\^_{])([^$\n]*?[^$\s/:=])\$(?![\d{])|(?<![\p{L}\p{N}])\$(?=[^\s/])([^$\n]*?[^$\s/:=])\$(?![\dA-Z_{])/gu

/** Words of a formula longer than a name: what is left of one that is none is the shell's or plain text. */
const TEX_NAMED = /\\[A-Za-z]+|\{[^{}]*\}|(?<![A-Za-z])(?:log|exp|sin|cos|tan|max|min|arg|lim|det|mod|sup|inf|Var|Cov)(?![A-Za-z])/g

/**
 * A text with the inside of each formula blanked, its length kept: no mark in one is Markdown's,
 * and no comma a pause. Only what is surely one: not "$a*$b", nor "$HOME and *then* $x".
 */
export function withoutMaths(text: string): string {
  if (!text.includes('$')) return text
  return text.replace(FORMULA, (found: string, ...rest: unknown[]) => {
    const at = rest[3] as number
    const tex = found.slice(1, -1)
    const isAgainst = /^(?:[_^](?:\{[^{}]*\}|\w|\\[A-Za-z]+)|\\[A-Za-z]+)$/.test(tex)
    // "\_" and "\\int" are written for Markdown, which gives the formula.
    const isEscaped = /\\[_*]|(?<!\\)\\\\[A-Za-z]/.test(tex)
    const isApart = !/[\p{L}\p{N}_\\$]/u.test(text.charAt(at - 1)) && !/[\p{L}\p{N}$]/u.test(text.charAt(at + found.length))
    const isSure = isAgainst || (isApart && !isEscaped && /[A-Za-z\\]/.test(tex) && !/[`"';]|&&|\\$|[A-Za-z]{3}/.test(tex.replace(TEX_NAMED, ' ')))
    return isSure ? `$${'x'.repeat(tex.length)}$` : found
  })
}

/** What braces hold, with braces in it or not: "{a_{1}}". */
const GROUP = String.raw`\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}`
/** Accents, as a letter is said to have them: "x hat". */
const ACCENTS: Record<string, string> = {
  hat: 'hat', widehat: 'hat', bar: 'bar', overline: 'bar', tilde: 'tilde', widetilde: 'tilde', vec: 'vector', overrightarrow: 'vector', dot: 'dot', ddot: 'double dot', check: 'check',
}
const ACCENT = new RegExp(String.raw`\\(${Object.keys(ACCENTS).join('|')})${GROUP}`, 'g')
/** Commands for how a text is drawn, which is not said: "\mathbf{x}". */
const DRAWN = String.raw`\\(?:text(?:bf|it|rm|sf|tt|normal)?|math(?:rm|bf|it|sf|tt|cal|bb|scr|frak)|boldsymbol|bm|mbox|boxed|underline|(?:under|over)brace|operatorname\*?)`
const WRAPPER = new RegExp(DRAWN + GROUP, 'g')
/** A command that takes braces, without them: "\frac12", "\hat x", "\mathbf x". */
const BARE = new RegExp(String.raw`(\\[cdt]?(?:frac|binom)(?:${GROUP})?|\\(?:sqrt(?:\[\w+\])?|${Object.keys(ACCENTS).join('|')})(?![A-Za-z])|${DRAWN}(?![A-Za-z]))\s*(\\[A-Za-z]+|[A-Za-z\d])`, 'g')
const FRACTION = new RegExp(String.raw`\\[cdt]?(frac|binom)${GROUP}${GROUP}`, 'g')
const ROOT = new RegExp(String.raw`\\sqrt(?:\[(\w+)\])?${GROUP}`, 'g')
const SCRIPT = new RegExp(String.raw`[\^_](?:${GROUP}|(\\[A-Za-z]+|\w))`, 'g')
/** What is taken over a range or a set, and its two ends or the one: "\sum_{i=1}^n", "\max_x". */
const BIG: Record<string, string> = {
  sum: 'sum', prod: 'product', int: 'integral', iint: 'double integral', oint: 'contour integral', bigcup: 'union', bigcap: 'intersection',
  lim: 'limit', max: 'max', min: 'min', sup: 'sup', inf: 'inf', argmax: 'arg max', argmin: 'arg min',
}
const LIMITS = new RegExp(String.raw`\\(${Object.keys(BIG).join('|')})\s*_(?:${GROUP}|(\\[A-Za-z]+|\w))(?:\s*\^(?:${GROUP}|(\\[A-Za-z]+|\w)))?`, 'g')

/** Letters that are each an index, "ij", "ikx", which the voice would say as one word; not "in" nor "min". */
const INDICES = /(?<![A-Za-z\\])(?:(?!in\b|[klmv]in\b|[mn]il\b)[i-n]{2,3}|i[kn]?[tx-z])(?![A-Za-z])/g
/** A power or an index, and those in it: "e^{x_{1}}" as "e to the x 1". */
const sayScript = (found: string, group?: string, one?: string): string =>
  ` ${found.startsWith('^') ? 'to the ' : ''}${one ?? group?.replace(SCRIPT, sayScript).replace(INDICES, letters => [...letters].join(' '))} `

/** Raised and lowered signs, as "x²", "10⁻⁶" and "xᵢ" have them. No letter a word is cut short with, "1ᵉʳ", "5ᵗʰ". */
const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹ⁿⁱˣʸᵏᵗ'
const LOWERED = '₀-₎ₐ-ₜᵢ-ᵪⱼ'
/** Accents that stand on a letter, and the commands for them. */
const ACCENT_MARKS: Record<string, string> = { '\u0302': 'hat', '\u0303': 'tilde', '\u0304': 'bar', '\u0305': 'bar', '\u0307': 'dot', '\u20d7': 'vec' }
/** A Greek letter by its name, which `nameGreek` sets apart from what follows. */
const GREEK_LETTER = String.raw`(?:${GREEK.join('|')}) ?`
const FUNCTION = 'log|ln|exp|sin|cos|tan'
const ACCENTED_LETTER = String.raw`(?:(?:[A-Za-z]|${GREEK_LETTER})[${Object.keys(ACCENT_MARKS).join('')}]|[ŷȳẏẋẑ])`
const ANY_ACCENTED = new RegExp(ACCENTED_LETTER, 'g')
const HAS_ACCENT = new RegExp(ACCENTED_LETTER)
/** What a power or an index is written as: "x²", "10⁻⁶", "x^{n+1}". */
const POWER = String.raw`(?:[⁺⁻]?[${RAISED}]{1,9}(?:[⁺⁻][${RAISED}]{1,9}){0,3}(?![${RAISED}])|ᵀ|\^(?:\{[^{},]{1,30}\}|\([^(),]{1,30}\)|[-−]?(?:\d+(?:\.\d+)?|[A-Za-z](?![A-Za-z\d])|(?:${GREEK.join('|')})(?![a-z]))))`
/** An exponent of more than one sign, without its braces. */
const WHOLE = new RegExp(String.raw`\^([-+]?(?:\d+(?:\.\d+)?|(?:${GREEK.join('|')})(?![A-Za-z]))|[-+][A-Za-z])`, 'g')
const SCRIPTS = new RegExp(`([⁺⁻⁼⁽⁾${RAISED}]+)|[${LOWERED}]+`, 'g')
const SIGN = new RegExp(`([${Object.keys(MATHS_SIGNS).join('')}])(?=([A-Za-z])?)`, 'g')

/**
 * Inline maths, `$...$`, as a lecturer would say it: simple formulas well, others plainly. In
 * English, in every sentence.
 */
export function sayMath(tex: string): string {
  let text = tex
    // Signs as the commands and the scripts they stand for, so that each is said in one place.
    .replace(ANY_ACCENTED, found => {
      const letter = found.normalize('NFD')
      return `\\${ACCENT_MARKS[letter.slice(-1)]}{${letter.slice(0, -1).trim()}}`
    })
    .replace(/ᵀ/g, '^\\top ')
    // "L²", so written, is the space, as the voice says it.
    .replace(/(?<![A-Za-z])([CHLS])([¹²³])(?![⁰¹²³⁴-ⁿ])/g, (_, space: string, power: string) => `${space} ${power.normalize('NFKC')}`)
    .replace(SCRIPTS, (signs: string, raised?: string) => `${raised === undefined ? '_' : '^'}{${signs.normalize('NFKC')}}`)
    .replace(SIGN, (_, sign: string, letter?: string) => `\\${MATHS_SIGNS[sign]}${letter === undefined ? '' : ' '}`)
    .replace(/−/g, '-')
    // "10^12" and "x^-1" are meant whole, though LaTeX would raise their first sign alone.
    .replace(WHOLE, '^{$1}')
    .replace(/\^\(([^()|]*)\)/g, '^{$1}')
    // A matrix by its cells. Then a row's end, braces that are drawn, and a sign that Markdown, which is not read here, would free of its backslash.
    .replace(/\\begin\{\w*matrix\}([^]*?)\\end\{\w*matrix\}/g, (_, cells: string) => ` the matrix ${cells.trim().replace(/\s*(?:&|\\\\)\s*/g, ', ')} `)
    .replace(/\\(?:begin|end)\{[^{}]*\}|(?<!&)&(?!&)/g, ' ')
    .replace(/\\[lrV]?[vV]ert(?![A-Za-z])/g, bars => (bars.endsWith('Vert') ? '\\|' : '|'))
    .replace(/\\[\\{}]/g, ' ')
    .replace(/\\arg\s*\\(max|min)(?![A-Za-z])/g, '\\arg$1')
    .replace(/\\(?=[*_#+\-.~<>()[\]%$])/g, '')
    .replace(/\\(?:(?:left|right|middle|[bB]igg?[lrm]?)(?![A-Za-z])\.?|(?:displaystyle|textstyle|limits|nolimits|quad|qquad)(?![A-Za-z])|[,;:! ])/g, ' ')
  // Until none is left, so a fraction in a root or a root in a fraction is read whole.
  for (let before = ''; before !== text; ) {
    before = text
    text = text
      .replace(WRAPPER, ' $1 ')
      .replace(BARE, '$1{$3}')
      .replace(ACCENT, (_, accent: string, letter: string) => ` ${letter} ${ACCENTS[accent]} `)
      .replace(FRACTION, (_, name: string, top: string, under: string) => ` ${top} ${name === 'frac' ? 'over' : 'choose'} ${under} `)
      .replace(ROOT, (_, nth: string | undefined, inside: string) => ` the ${nth === undefined || nth === '2' ? 'square' : nth === '3' ? 'cube' : `${nth}${/\d/.test(nth) ? '' : "'"}th`} root of ${inside} `)
  }
  text = text
    // What bars hold: a norm, an absolute value. A bar alone is "given", as in P(A|B), and so
    // are two with a bracket opened or closed between them: P(A|B) = P(B|A).
    .replace(/(?:\\\|([^|]+)\\\||\|\|([^|]+)\|\|)(?:_(?:\{([^{}]*)\}|(\w)))?/g, (_, tex?: string, bars?: string, group?: string, one?: string) => ` the ${group ?? one ?? ''} norm ${/^\s*\\cdot\s*$/.test(tex ?? bars ?? '') ? '' : `of ${tex ?? bars}`} `)
    .replace(/\|((?:[^|()[\]{}]|\([^|()]*\)|\[[^|[\]]*\]|\{[^|{}]*\})+)\|/g, ' the absolute value of $1 ')
    .replace(/\\?\|+/g, ' given ')
    .replace(/\\l(floor|ceil)(?![A-Za-z])([^]*?)\\r\1(?![A-Za-z])/g, (_, name: string, inside: string) => ` the ${name === 'ceil' ? 'ceiling' : name} of ${inside} `)
    // A power of what brackets hold: without them, "a minus b squared" squares b alone.
    .replace(/\)\s*\^(?:\{2\}|2(?![\w{]))/g, '), all squared ')
    .replace(/\)\s*\^(?:\{3\}|3(?![\w{]))/g, '), all cubed ')
    .replace(/\)\s*\^(?:\{([^{}]*)\}|(\\[A-Za-z]+|\w))/g, (_, group?: string, one?: string) => `), all to the ${group ?? one} `)
    // "2(x + 1)" is a product, and so is "n(n - 1)", "f_1(x)" a function's value.
    .replace(/(?<![\w.])(\d+(?:\.\d+)?)\s*\(/g, '$1 times (')
    .replace(/(?<![A-Za-z\\_])([A-Za-z])\s*\((?=[^()]*(?<![A-Za-z\\_])\1(?![A-Za-z]))|\)\s*(?=\([\w\\-])/g, (_, name?: string) => (name === undefined ? ') times ' : `${name} times (`))
    .replace(LIMITS, (_, op: string, group?: string, one?: string, topGroup?: string, top?: string) => {
      const [from, to] = [group ?? one, topGroup ?? top]
      return ` the ${BIG[op]} ${to !== undefined ? `from ${from} to ${to}` : `${op === 'lim' ? 'as' : 'over'} ${from!.replace(INDICES, letters => [...letters].join(' '))}`} of `
    })
    .replace(/(_(?:\{[^{}]*\}|\\[A-Za-z]+|\w))\s*\(([^()]*)\)/g, '$1 of $2 ')
    // "\b" would not see the end of "\sum" before an index: "_" is a letter to it.
    .replace(/\\(sum|prod|i?int|oint)(?![A-Za-z])/g, (_, op: string) => ` the ${BIG[op]} of `)
    .replace(/\\nabla\s*\\(cdot|times)(?![A-Za-z])/g, (_, by: string) => ` the ${by === 'cdot' ? 'divergence' : 'curl'} of `)
    .replace(/\\nabla\s*\^(?:\{2\}|2)/g, ' the Laplacian of ')
    .replace(/(?<=(?<![A-Za-z])[A-Za-z]|\\[A-Za-z]+|[\d)}])('{1,2})(?!['\x60\x22]|\s*[A-Za-z]{2})/g, (_, primes: string) => (primes === "'" ? ' prime ' : ' double prime '))
    .replace(/(?<=[\w)}])!(?![=!])/g, ' factorial ')
    .replace(/\^(?:\{2\}|2(?![\w{]))/g, ' squared ')
    .replace(/\^(?:\{3\}|3(?![\w{]))/g, ' cubed ')
    .replace(/\^\{?\\top\}?/g, ' transpose ')
    .replace(/\^\{?\*\}?/g, ' star ')
    .replace(/[\^_](?:\{([-+])\}|([-+])(?![\w\\{+-]))/g, ' $1$2 ')
    .replace(/[\^_]\{?\\(circ|prime|perp|parallel|dagger)(?![A-Za-z])\}?/g, (_, name: string) => ` ${name === 'circ' ? 'degrees' : name} `)
    .replace(/(?<![A-Za-z])([CL])\s*\^\{?(?=\\infty)/g, '$1 {')
    .replace(SCRIPT, sayScript)
    .replace(/\\([A-Za-z]+)/g, (_, name: string) => ` ${TEX_WORDS[name] ?? name} `)
    // "dy" is "d y": together the voice says "die".
    .replace(/(?<![A-Za-z])d([A-Zq-z])(?![A-Za-z])/g, 'd $1')
    .replace(/(?<![A-Za-z])([A-Za-z]+)\s*\(([^()]*)\)/g, (_, word: string, inside: string) => `${word} ${BEFORE_BRACKET.test(word) ? '' : 'of '}${inside} `)
    .replace(/<=/g, ' is at most ')
    .replace(/>=/g, ' is at least ')
    .replace(/!=/g, ' is not equal to ')
    .replace(/=/g, ' equals ')
    .replace(/</g, ' is less than ')
    .replace(/>/g, ' is greater than ')
    .replace(/\+/g, ' plus ')
    .replace(/(^|[^\w])-|(?<=\w\s*)-/g, '$1 minus ')
    .replace(/\*/g, ' times ')
    .replace(/\//g, ' over ')
    .replace(/[{}()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .trim()
  return spellA(text)
}

/** Words of `sayMath`'s own that a bracket may follow; any other word before one is a function: "f of x", "log of n". */
const BEFORE_BRACKET = /^(?:over|times|of|given|to|from|the|all|squared|cubed|transpose|in|most|least|approximately|as|by|minus|plus|union|with|exists|on|than|implies|if|and|or|not|contains|choose|no|mod|factorial)$/

/** The powers written in text, "n^2" and "n^3". */
const sayPowers = (text: string) => text.replace(/\^2\b/g, ' squared').replace(/\^3\b/g, ' cubed')

/** A name of more than three spoken parts, or too long to hold in mind: "session-export-final-v3". */
function isLong(name: string): boolean {
  const parts = name
    .split(/[-_.\s]+|(?<=[a-z])(?=[A-Z])|(?<=[A-Za-z])(?=\d)|(?<=\d)(?=[A-Za-z])/)
    .filter(part => part !== '')
  return parts.length > 3 || name.length > 24
}

/** A token with a slash in it: a path, or words and numbers with a slash between them. */
const SLASHED = /(?<![\p{L}\p{M}\p{N}_$:/])[~.@$\p{L}\p{M}\p{N}_-]*\/(?:[\p{L}\p{M}\p{N}_$.@~+/-]*[\p{L}\p{M}\p{N}_@~+/-])?/gu

const FILE_NAME = new RegExp(`\\.(?:${EXTENSIONS})$`, 'i')

/** A path's folders and its last name. */
function partsOfPath(path: string): string[] {
  return path.split('/').filter(part => part !== '' && part !== '.')
}

/** Paths to different files of the same name, each with how many of its last parts tell it from the others. */
export type Twins = ReadonlyMap<string, number>

/**
 * The files of a reply that share a name: "src/web/index.ts" and "src/api/index.ts" are both
 * "index dot ts", so each is said with the folder that tells it apart, "web index dot ts".
 */
export function twinsOf(text: string): Twins {
  const byName = new Map<string, Set<string>>()
  for (const [token] of text.replace(/\bhttps?:\/\/\S+/g, ' ').matchAll(SLASHED)) {
    const parts = partsOfPath(token)
    const name = parts[parts.length - 1] ?? ''
    if (parts.length < 2 || !FILE_NAME.test(name)) continue
    byName.set(name, (byName.get(name) ?? new Set()).add(parts.join('/')))
  }
  const twins = new Map<string, number>()
  for (const paths of byName.values()) {
    for (const path of paths) {
      // "web/index.ts" and "src/web/index.ts" are one file, written short and in full.
      const others = [...paths].filter(other => other !== path && !other.endsWith(`/${path}`) && !path.endsWith(`/${other}`))
      const parts = path.split('/')
      let told = 1
      while (told < parts.length && others.some(other => `/${other}`.endsWith(`/${parts.slice(-told).join('/')}`))) told += 1
      if (told > 1) twins.set(path, told)
    }
  }
  return twins
}

/**
 * A token with a slash: a path read as its last name (a file name is then read by the file rule;
 * a long folder name becomes "the folder"), or words said together ("read/write"). Where it may
 * be either, all of it is said: a word too many is heard, one left out is not missed.
 */
function sayPath(token: string, at: number, whole: string, w: Words, twins: Twins): string {
  const segments = partsOfPath(token)
  const last = segments[segments.length - 1] ?? ''
  // "km/h" is a unit, said with the number before it; "4.5/5" and "10/20/30" are numbers.
  if (/^[\d.]+(?:\/[\d.]+)+$/.test(token) || w.units[token] !== undefined) return token
  // "0.5 µm/s", "r²/h": quantities, left for the voice.
  if (/[µμÅ°\p{No}]/u.test(token)) return token
  const isFile = FILE_NAME.test(last)
  // "NW/2026/014", "TCP/UDP/IP", "red/green/blue": a reference, or a choice of three.
  if (!isFile && /^[A-Z\d]+(?:[/-][A-Z\d]+)+$/.test(token)) return segments.join(' ').replace(/(?<=\d)-(?=\d)/g, ' ')
  if (!isFile && /^[\p{L}\p{M}]+(?:\/[\p{L}\p{M}]+){2}$/u.test(token)) return segments.join(' ')
  const told = twins.get(segments.join('/'))
  if (told !== undefined && !isLong(last.replace(FILE_NAME, ''))) return segments.slice(-told).join(' ')
  const isPath =
    /^(?:~|\.{1,2}|@)?\//.test(token) ||
    token.startsWith('~') ||
    token.startsWith('@') ||
    token.endsWith('/') ||
    segments.length > 2 ||
    isFile
  if (!isPath) return segments.join(' ')
  const stood = !isFile && isLong(last) ? w.standIn('folder', '', whole.slice(0, at), whole.slice(at + token.length)) : undefined
  return stood ?? last
}

/**
 * Whether a code span is a path or a file's name, with or without a line, a commit's hash or a
 * secret: said by the sentence's own rules ("reader point ts, ligne 42"), where any other code is
 * said in English.
 */
export function isFileLike(code: string): boolean {
  return (/[\\/]/.test(code) && !COMMAND.test(code)) || new RegExp(`\\.(?:${EXTENSIONS})(?::\\d+(?:[-–]\\d+)?(?::\\d+)?)?$`, 'i').test(code.trim()) || HASH_ALONE.test(code.trim()) || /^[\ufdd0\ufdd1]+$/.test(code)
}

/** ✅, ❌ and ⚠️, with their plain forms, one or several of the same in a row. */
const SIGNS = /([✅✓✔❌✗✘⚠])[\ufe0e\ufe0f]?(?:\s*\1[\ufe0e\ufe0f]?)*/gu

/**
 * ✅, ❌ and ⚠️ by what they are called, which is so whatever they mean: done or right, failed or
 * not to be done. Set apart from the words beside them, or "✅ Login" would ask to check it. Not
 * said before the same word: "⚠️ Warning: …".
 */
function saySigns(text: string, { signs }: Words): string {
  return text.replace(SIGNS, (found: string, sign: string, at: number, whole: string) => {
    const word = '✅✓✔'.includes(sign) ? signs.check : sign === '⚠' ? signs.warning : signs.cross
    const before = whole.slice(Math.max(0, at - 20), at).trimEnd()
    const after = whole.slice(at + found.length, at + found.length + 20).trimStart()
    if (after.toLowerCase().startsWith(word.toLowerCase())) return ' '
    const isAtHead = before === '' || /[,;:.!?…|/(–—-]$/.test(before)
    const pause = /^[/|]/.test(after) ? ',' : !/^[\p{L}\p{N}"'“‘«([$~#.@-]/u.test(after) ? '' : isAtHead ? ':' : ','
    return `${isAtHead ? ' ' : ', '}${before === '' ? `${word[0]!.toUpperCase()}${word.slice(1)}` : word}${pause} `
  })
}

/** The Mac's key signs, in the order of a language's `keys`. */
export const KEY_SIGNS = '⌘⌥⌃⇧↩'
/** What comes before ↩ where it is a key: another key's sign, or a word for pressing one, in the languages read. Elsewhere it is the way back from a footnote, or an emoji. */
const BEFORE_ENTER = /(?:[⌘⌥⌃⇧][^.!?]*|(?<!\p{L})(?:press|hit|tap|appuy|touche|presion|puls|tecla|prem|tasto|drück|taste|druk|toets)\p{L}*(?:\s+[^\s.!?]+){0,3}\s+["'“«(]?)$/iu

/** The Mac's keys by name: "⌃⌥P" is "Control Option P", and so is "⌃+⌥+P". */
function sayKeys(text: string, { keys }: Words): string {
  return text
    .replace(/↩[\ufe0e\ufe0f]?/g, (sign: string, at: number, whole: string) =>
      BEFORE_ENTER.test(whole.slice(Math.max(0, at - 80), at)) || /^\s(?:key|toets)\b/.test(whole.slice(at + sign.length)) ? ` ${keys[4]} ` : ' ',
    )
    .replace(/([⌘⌥⌃⇧])\ufe0e?(?:\s?[+-]\s?(?=[\p{L}\p{N}⌘⌥⌃⇧]))?/gu, (_, sign: string) => ` ${keys[KEY_SIGNS.indexOf(sign)]} `)
}

/** A commit's hash: seven hexadecimal digits or more, letters and figures both. */
const HASH = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g
const HASH_ALONE = /^(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}$/

/** Whether a word is alone in parentheses or brackets. */
const isAside = (before: string, after: string) => /[([]\s*$/.test(before) && /^\s*[)\]]/.test(after)

/**
 * A commit's hash in a sentence. It says nothing to a listener, so it is left out where the
 * sentence stands without it: after "commit", in parentheses, or before a title, as a list of
 * commits writes it. Elsewhere, and where a sentence names two, its first four characters are
 * said, which is how people tell commits apart.
 */
function sayHash(hash: string, before: string, after: string, isOnly: boolean, w: Words): string {
  const isNamed = isOnly && /\bcommits?\s+$/i.test(before)
  const isBeforeTitle = before.trim() === '' && /^\s*[:–—-]?\s+\p{Lu}/u.test(after)
  if (isNamed || isAside(before, after) || isBeforeTitle) return ''
  return [...hash.slice(0, 4)].map(c => (c === 'a' ? (w.letterA ?? 'A') : c.toUpperCase())).join(' ')
}

/** What each character of a secret stands as until it is said: two that Unicode keeps for no text, which no rule reads. */
const MARKS = { key: '\ufdd0', password: '\ufdd1' }

/** Keys by how they begin: Anthropic's and OpenAI's, Stripe's, GitHub's, GitLab's, npm's, Hugging Face's, Slack's, Google's, AWS's, and a JSON Web Token. */
const KNOWN_KEY = /(?<![\w-])(?:sk-|[sr]k_(?:live|test)_|whsec_|gh[pousr]_|github_pat_|glpat-|npm_|hf_|xox[a-z]-|xapp-|AIza|AKIA|ASIA|eyJ)[\w.-]{11,}\w/g
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----(?=[^-]*[\w+/]{16})[^-]*-----END [A-Z ]*PRIVATE KEY-----/g
/** The password in "postgres://name:password@host". */
const IN_ADDRESS = /(?<=:\/\/[^\s/:@]{0,60}:)[^\s/:@]+(?=@)/g

/** What is written after one of `names`: "DB_PASSWORD=", where it is `given` to a program, "api_key: ", "--token ", "the password is ". */
const after = (names: string) =>
  new RegExp(
    String.raw`(?![\s$/~]|(?:aes|base|sha)\d)(?<=(?:${names})\d?(?:(=)|["']?\s*[:=]\s*["'“]?|\s+(?:is|est|es|è|é|ist)(?:\s*:)?\s+["'“]?)|(?:--[\w-]{0,30}(?:${names})|bearer)\s+)` +
      String.raw`[^\s"'“”,;&()[\]{}<>|\\]*[^\s"'“”,;&()[\]{}<>|\\.:?](?=[.:?]?(?:[\s"'“”,;&)\]}>|\\]|$))`,
    'giu',
  )
const AFTER_KEY = after('(?:api|access|secret|private)[ _-]?key|token|secret|jeton')
const AFTER_PASSWORD = after('pass(?:word|wd|phrase)?|pwd|mot de passe|contraseña|senha|passwort|wachtwoord')

/** Whether a text holds `length` letters and figures in a row, `figures` at least among them, or a row of x: made up, not a word. */
const isMadeUp = (text: string, length: number, figures: number) =>
  /x{8}/i.test(text) || text.split(/[^A-Za-z0-9]+/).some(run => run.length >= length && /[A-Za-z]/.test(run) && (run.match(/\d/g) ?? []).length >= figures)

/**
 * A text with its secrets as MARKS, one for each character. It is for the listener, to whom forty
 * characters in a row say nothing: a secret of a shape not known here is read.
 */
export function markSecrets(text: string): string {
  const mark = (kind: keyof typeof MARKS, length: number, figures: number) => (secret: string, given?: unknown) =>
    isMadeUp(secret, ...(given === '=' ? [6, 1] as const : [length, figures] as const)) ? MARKS[kind].repeat(secret.length) : secret
  return text
    // A reply's own.
    .replace(/[\ufdd0-\ufddd]/g, ' ')
    .replace(PRIVATE_KEY, mark('key', 1, 0))
    .replace(KNOWN_KEY, mark('key', 12, 1))
    .replace(IN_ADDRESS, mark('password', 6, 1))
    .replace(AFTER_KEY, mark('key', 8, 2))
    .replace(AFTER_PASSWORD, mark('password', 8, 2))
}

/** Words a second article would not follow: "the a key". */
const DETERMINER = /(?<!\p{L})(?:the|an?|this|my|your|la|votre|ta|una|tu|su|a|uma|sua|das|ein|dein|de|een|je)\s+$/iu

/**
 * What is said for a secret: "a key". As a commit's hash, it is left out where the sentence stands
 * without it: beside the word itself ("the token leaked"), or in parentheses.
 */
function saySecret(marks: string, before: string, after: string, w: Words): string {
  const said = marks.startsWith(MARKS.key) ? w.secrets.key : w.secrets.password
  const noun = said.replace(/^\S+ /, '')
  const isNamed = new RegExp(`(?:${noun}|key|token|jeton|schlüssel)\\s+$`, 'iu').test(before) || /^\s+(?:key|token)\b/i.test(after)
  if (isNamed || isAside(before, after)) return ''
  return /\s(?:is|est|es|è|é|ist)(?:\s*:)?\s+["'“]?$/i.test(before) ? w.secrets.shown : DETERMINER.test(before) ? noun : said
}

/** An amount as written: "1,250,000", "1.4", "20". */
const AMOUNT = String.raw`\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?(?![\d])|\d+(?:[.,]\d+)?`
const SCALE_MARK = 'k|mm|mn|m|bn|b|tn|t'
const SCALE_MARKS: Record<string, Scale> = { k: 'K', m: 'M', mm: 'M', mn: 'M', b: 'B', bn: 'B', t: 'T', tn: 'T' }
/** What an amount is for: "/month", "/user/month". */
const PER = String.raw`(?<per>(?:\/\p{L}+)*)`
const MONEY_RULES = new Map<Spoken, RegExp>()

/** The parts of an amount of money, as `moneyRule` and `SIGN_LAST` name them. */
type Money = {
  /** "US" or "R", before the $. */
  sign?: string
  amount: string
  /** The scale of a range's first amount, "$500K-1M". */
  first?: string
  /** A range's last amount. */
  to?: string
  /** The scale, by its letter or by its word: "$2M", "$2 millones". */
  mark?: string
  scaleWord?: string
  /** The currency, where it is written: "$50.000 COP". */
  named?: string
  per: string
}

/** An amount in dollars, or a range of them, with its scale and its currency where they are written: "$1.4M", "$5-10", "$2 millones", "$50.000 COP". */
function moneyRule(language: Spoken): RegExp {
  let rule = MONEY_RULES.get(language)
  if (rule === undefined) {
    const scales = [...new Set(Object.values(WORDS[language].scales).flat())].sort((a, b) => b.length - a.length).join('|')
    // "$5 real money" is dollars: "real" names a currency in Portuguese alone.
    const reais = language === 'pt' ? '|re(?:al|ais)' : ''
    rule = new RegExp(
      String.raw`(?<![\p{L}$])(?<sign>US|R)?\$\s?(?<amount>${AMOUNT})(?:(?<first>${SCALE_MARK})?[-–](?:(?:US|R)?\$)?(?<to>${AMOUNT}))?` +
        String.raw`(?:(?<mark>${SCALE_MARK})(?![\p{L}\p{N}])|\s(?<scaleWord>${scales})(?![\p{L}\p{N}]))?(?![\p{L}\p{N}]|[.,]\d)` +
        String.raw`(?:\s(?:(?:de|di)\s)?(?<named>USD|COP|MXN|ARS|CLP|UYU|pesos?|dollars?|d[oó]lar(?:es)?|dollar[oi]${reais})(?![\p{L}\p{N}]))?${PER}`,
      'giu',
    )
    MONEY_RULES.set(language, rule)
  }
  return rule
}

/** An amount with its sign after it, as French, German and Spanish write it: "60 $/an", "5-10 $", "1,4 M$". */
const SIGN_LAST = new RegExp(String.raw`(?<![\p{L}\p{N}$.,/-])(?<amount>${AMOUNT})(?:[-–](?<to>${AMOUNT}))?\s?(?<mark>${SCALE_MARK})?\s?\$(?![\p{L}\p{N}$({\\^_])${PER}`, 'giu')

const PESO = ['peso', 'pesos'] as const
const REAL = ['real', 'reais'] as const

/**
 * An amount in the marks of `language`, which its voice reads: "$3,000" is 3.000 in a French
 * sentence, where a comma begins the decimals, and "$50.000 COP" is 50,000 in an English one.
 */
function inMarksOf(language: Spoken, amount: string, isDollar: boolean): string {
  const [point, comma] = language === 'en' || language === 'hi' ? ['.', ','] : [',', '.']
  // "$3.499": a price to the tenth of a cent, but where a dot marks the thousands.
  const isPrice = isDollar && ['en', 'hi', 'fr'].includes(language) && /^\d+\.\d{3}$/.test(amount)
  const [whole, decimals] = isPrice ? amount.split('.') as [string, string] : cutAmount(amount)
  return `${whole.replace(/[.,]/g, comma)}${decimals === '' ? '' : `${point}${decimals}`}`
}

/** Money as a person says it: the amount, its scale, then the currency; "$" is a dollar unless pesos or reais are named. */
function sayMoney(language: Spoken, { sign, amount, first, to, mark, scaleWord, named, per }: Money): string {
  const w = WORDS[language]
  const scaleOf = (letters: string | undefined) => (letters === undefined ? undefined : SCALE_MARKS[letters.toLowerCase()])
  const largeOf = (scale: Scale | undefined, count: string) => (scale === undefined ? '' : w.scales[scale][w.isPlural(count) ? 1 : 0])
  const currency = /^(?:COP|MXN|ARS|CLP|UYU|pesos?)$/i.test(named ?? '') ? PESO : sign?.toUpperCase() === 'R' || /^re(?:al|ais)$/i.test(named ?? '') ? REAL : w.dollar
  const figure = (written: string) => inMarksOf(language, written, currency === w.dollar)
  const scale = scaleOf(mark)
  const large = scaleWord ?? largeOf(scale, to ?? amount)
  // "20 mil dólares", but "1,4 millones de dólares".
  const isThousand = scale === 'K' || w.scales.K.some(word => word === large.toLowerCase())
  // "$1K" is "mille dollars", without the "1" that only English says.
  const isBare = isThousand && amount === '1' && to === undefined && language !== 'en' && language !== 'hi'
  // "$500K-1M" says both scales, "$5K-10K" the one they share.
  const early = first === undefined || scaleOf(first) === scale ? '' : largeOf(scaleOf(first), amount)
  const range = to === undefined ? [] : [early, w.to, figure(to)]
  const isSeveral = large !== '' || to !== undefined || w.isPlural(amount)
  const uses = per.split('/').slice(1).map(use => `${w.per} ${w.units[use]?.[0] ?? use}`)
  return [isBare ? '' : figure(amount), ...range, large, large === '' || isThousand ? '' : w.of, currency[isSeveral ? 1 : 0], ...uses].filter(word => word !== '').join(' ')
}

/**
 * A date written with slashes, in words; undefined where the order of day and month cannot be
 * told: in English "03/04/2027" is March in one country and April in another. Every other
 * language read writes the day first.
 */
function sayDate(first: string, second: string, year: string, before: string, language: Spoken): string | undefined {
  const [a, b] = [Number(first), Number(second)]
  const isDayFirst = b > 12 ? false : a > 12 || a === b || language !== 'en'
  const [day, month] = isDayFirst ? [a, b] : [b, a]
  if (day < 1 || day > 31 || month < 1 || month > 12 || (language === 'en' && !isDayFirst && b <= 12)) return undefined
  return WORDS[language].date(day, month, year, before)
}

// English words held aside in a sentence of another language: each stands in the text as one
// character of Unicode's private use, which no rule reads as a letter, a digit, a space or a mark.
const FIRST_HELD = 0xe000
const HELD = /[\ue000-\uf8ff]/g

/** `text` with what is held aside in it said again. */
const opened = (text: string, held: readonly string[]) => text.replace(HELD, mark => held[mark.charCodeAt(0) - FIRST_HELD] ?? '')

/** Holds `words`, English, aside in `held`, and gives the character that stands for them; words held already are held with them. */
export function hold(held: string[], words: string): string {
  held.push(opened(words, held))
  return String.fromCharCode(FIRST_HELD + held.length - 1)
}

/**
 * What a sentence says, and which of its words are English in a sentence of another language:
 * [from, to) pairs among the words of `speech`, cut at its spaces.
 */
export type Said = { speech: string; english: Array<[number, number]> }

/** Puts the English held aside back in `text`, and says where its words are. */
function release(text: string, held: readonly string[]): Said {
  const words: string[] = []
  const english: Array<[number, number]> = []
  for (const token of text.split(' ')) {
    const from = words.length
    // A mark beside what was held stays with its first or last word: "(x squared)," is two words.
    const full = opened(token, held)
    words.push(...full.split(/\s+/).filter(word => word !== ''))
    if (full === token || words.length === from) continue
    const last = english[english.length - 1]
    if (last !== undefined && last[1] === from) last[1] = words.length
    else english.push([from, words.length])
  }
  return { speech: words.join(' '), english }
}

/**
 * An equation written without $: terms joined by operators, each operator with a space on both
 * sides ("v = d / t", "x + y > 2"), so "120/2", "a->b", "x=>y" and "Array<string>" are not. A
 * term is a number or a name, either with a power ("x^2"), or a number of an unknown ("2x"), a
 * minus before it allowed.
 */
const TERM = String.raw`(?:[-−]\s?)?(?:\d+(?:\.\d+)?[xyzn]?|[A-Za-z][A-Za-z0-9]*)(?:\^\d+)?`
const OPERATOR = String.raw`\s+(?:==|!=|<=|>=|[=≠≤≥<>≈+\-−*×÷/])\s+`
const EQUATION = new RegExp(String.raw`(?<![\w.^$\\/-])${TERM}(?:${OPERATOR}${TERM})+(?![\w^/])`, 'g')
/** What makes terms an equation: a relation between them. */
const RELATION = /\s(?:==|!=|<=|>=|[=≠≤≥<>≈])\s/
/** The last term, a number, and the operator before it. */
const LAST_NUMBER = new RegExp(String.raw`(${OPERATOR})(\d+(?:\.\d+)?)$`)

/**
 * Whether `terms` read as maths: every name in them one letter, with digits or not (x, x1).
 * "Settings > Privacy" is a path through menus, "Python >= 3.12" a requirement, "count != 0"
 * code: a longer name may be any of these, so it is left as written.
 */
function isMaths(terms: string): boolean {
  return (terms.match(/[A-Za-z][A-Za-z0-9]*/g) ?? []).every(name => /^[A-Za-z]\d*$/.test(name))
}

/** A unit by its sign, which may come before "/kg" or "/request": mg, kJ, mmol, KiB, ns. Not with µ, which the voice says with its slash. */
const UNIT_SIGN = /^(?:[kmnpcd]?(?:g|mol|J|L|l|W|Wh|Ah|m|s|cal|eV|U|N|Pa|V|A|K)|[KkMGTP]?i?(?:B|bit|b)|I?U|UI)$/
/** What is counted by the request or by the user, and names cut short that take no s. Not "tools/call", nor "models/user". */
const COUNTED = /^(?:tokens?|toks?|requests|reqs?|calls|messages|msgs?|events|errors|queries|allocs|ops?)$/
/** What "per" may come before besides a measure or a time. */
const COUNTED_BY = /^(?:request|req|op|token|frame|user|session|turn)$/

const RATE_RULES = new Map<Spoken, RegExp>()

/** A number, what it counts, and after a slash one of a language's `rates`, or several: "120 tokens/s", "5 mg/kg/day", "10/min". */
function rateRule(language: Spoken): RegExp {
  let rule = RATE_RULES.get(language)
  if (rule === undefined) {
    const { rates, scales } = WORDS[language]
    const by = Object.keys(rates).sort((a, b) => b.length - a.length).join('|')
    rule = new RegExp(String.raw`(?<![\p{L}\p{N}_$/:.,])(\d[\d.,]*(?:${POWER}|[kKMB](?![\p{L}\p{M}])|\s(?:${Object.values(scales).flat().join('|')})(?=\s))?)(\s?)([\p{L}\p{M}]+[²³]?|×)?((?:\/(?:${by}))+${language === 'en' ? '(?:\\/(?!max|avg|mean)[A-Za-z]{2,})?' : ''})(?![\p{L}\p{M}\p{N}_/(-]|\.[\p{L}\p{N}]|\s\d)`, 'gu')
    RATE_RULES.set(language, rule)
  }
  return rule
}

/** Whether `what` is counted by `by`, so that the slash between them is "per". Not in "3 month/year fields", "2 max/min", "1 file/s", "802.11b/g". */
function isRate(what: string | undefined, [by = '', ...others]: readonly string[], { plural, rates, units }: Words): boolean {
  const isMeasure = (one: string) => MEASURES.includes(one) || /[²³]$/.test(one)
  if (units[`${what}/${by}`] !== undefined) return others.length > 0
  // "3 reports/day/week" is a choice; but "m/s/s", and "km/h/s".
  const isTime = (one: string) => rates[one] !== undefined && !isMeasure(one) && !COUNTED_BY.test(one)
  if (isTime(by) && others.some(other => other !== by && isTime(other))) return false
  if (what === undefined) return !isMeasure(by) && !COUNTED_BY.test(by)
  if (/[bB]$/.test(what) && isMeasure(by)) return false
  if (UNIT_SIGN.test(what.replace(/[²³]$/, '')) || units[what] !== undefined) return true
  // "cells/mL", "people/km²"; not "3 files/g".
  if (isMeasure(by)) return /[²³]$/.test(by) || (by !== 'g' && by !== 'l' && by !== 'm' && by !== 'K' && plural.test(what))
  if (COUNTED.test(what)) return true
  return !COUNTED_BY.test(by) && (/^[x×]$/.test(what) || (plural.test(what) && rates[what] === undefined))
}

/** A unit that may have a power below zero: "m·s⁻¹", "W·m⁻²·K⁻¹". */
const UNIT = String.raw`(?:[kKMGmcdnpfµ]?(?:mol|m|g|s|J|L|l|W|N|Pa|V|A|K|C|F|T|Hz|eV|cal|bar|M)|h|d)`
/** Any word may have one in raised signs, "molecule⁻¹", but a name of maths: "sin⁻¹". */
const UNIT_WORD = String.raw`(?:${UNIT}|(?!(?:${GREEK.join('|')}|${FUNCTION})⁻)[a-z]{3,}(?=⁻))`
const BELOW = String.raw`(?:⁻([¹²³])|\^-([123])|\^\{-([123])\})`
const COMPOUND = new RegExp(String.raw`(?<![\p{L}\p{N}_$/:.,^])(\d[\d.,]*(?:${POWER})?\s?(?:[a-z]{2,}s[·⋅* ])?)?((?:${UNIT}[²³]?[·⋅* ])*${UNIT_WORD}${BELOW}(?:[·⋅* ]?${UNIT_WORD}${BELOW})*)(?![\p{L}\p{N}_^/⁺⁻])`, 'gu')
const UNIT_BELOW = new RegExp(String.raw`[·⋅* ]?(${UNIT_WORD})${BELOW}`, 'gu')

/**
 * Units with raised signs as they are with slashes, "4 m·s⁻¹" as "4 m/s", which the rule of rates
 * then says. Without a number, one letter is no unit: "s⁻¹" is a power.
 */
function slashUnits(text: string, language: Spoken): string {
  const { rates } = WORDS[language]
  const per = (by: string) => rates[by] ?? (language === 'en' ? `per ${by.replace('²', ' squared').replace('³', ' cubed')}` : undefined)
  return text
    .replace(/(\d\s?\p{L}{1,3})\/\((\p{L}{1,3}[²³]?)[·⋅* ](\p{L}{1,3}[²³]?)\)/gu, '$1/$2/$3')
    .replace(/(?<=\d\s?[\p{L}]{1,3}\/[sm])\^([23])(?![\p{L}\p{N}/]|\.\d)/gu, (_, power: string) => (power === '2' ? '²' : '³'))
    // "in kg/m³", with no number.
    .replace(/(?<![\p{L}\p{N}_/.]|\d\s)([kmnµc]?(?:g|m|N|W|J|A|mol))\/([sm]|[cmk]m)(²|³|\^2|\^3)(?![\p{L}\p{N}_/])/gu, (found: string, what: string, unit: string, power: string) => {
      const by = rates[unit + power.replace('^2', '²').replace('^3', '³')]
      return by === undefined ? found : `${what} ${by}`
    })
    .replace(COMPOUND, (found: string, count: string | undefined, compound: string) => {
      if (count === undefined && !/[·⋅]/.test(compound) && !/^\p{L}{2}/u.test(compound)) return found
      // "in cm⁻¹", with no number.
      if (count === undefined && /^\p{L}+⁻¹$/u.test(compound)) return language === 'en' ? `inverse ${compound.slice(0, -2)}` : found
      const bys: string[] = []
      const what = compound.replace(UNIT_BELOW, (_, unit: string, ...powers: string[]) => {
        bys.push(`${unit}${['', '', '²', '³'][Number((powers[0] ?? powers[1] ?? powers[2])!.normalize('NFKC'))]}`)
        return ''
      })
      if (count !== undefined && /^\p{L}+$/u.test(what) && bys.every(by => rates[by] !== undefined)) return `${count}${what}/${bys.join('/')}`
      return bys.every(by => per(by) !== undefined) ? `${count?.replace(/[·⋅*]$/, '') ?? ''}${what} ${bys.map(per).join(' ')}` : found
    })
}

/** One letter with an index or none: "x", "x₁", "xᵢ". */
const LETTER = String.raw`[A-Za-z][${LOWERED}]*`
/** What has a power: a number, or letters each with its own, and a number before them: "10⁻⁶", "4×10⁸", "2x²y³", "4 pi r²". */
const RAISED_TERM = String.raw`(?:\d+(?:[.,]\d+)*\s?[×x*·⋅]\s?(?=10))?(?:\d+(?:[.,]\d+)?${POWER}|(?:\d+(?:\.\d+)? ?)?(?:${GREEK_LETTER}${POWER}|(?:${GREEK_LETTER})?${LETTER}${POWER}|(?:${FUNCTION})${POWER})(?:${LETTER}${POWER}){0,4}(?:${LETTER})?)`
/** Not within a word, a price, a path or a name: "API³", "$500²", "GPT-4²", "v1.2^rc"; nor before more of one. */
const NOT_BEFORE = String.raw`(?<![\p{L}\p{N}_^/'’$€£#@\\]|[\p{L}\p{N}][.,]|\p{L}{2}-)`
const NOT_AFTER = String.raw`(?![\p{L}\p{N}_^/⁺⁻]|\.\d)`
const POWERS = new RegExp(NOT_BEFORE + RAISED_TERM + NOT_AFTER, 'gu')

/**
 * Whether the voice, or the sentence, has another reading for a power: a note's mark after a year
 * or as "¹", a space, "L²" or "C^k", said "C k", "1.10⁻⁶", and what French says by itself.
 */
function isOtherwise(number: string | undefined, letter: string | undefined, power: string, language: Spoken, before: string): boolean {
  if (/^(?:¹|\^\{?1\}?)$/.test(power)) return number !== '10'
  // The French voice says "5²" right by itself.
  if (language === 'fr' && number !== undefined && number !== '10' && /^[²³]$/.test(power)) return true
  if (number !== undefined) return !power.startsWith('^') && (/[.,]10$/.test(number) || (/^(?:19|20)\d\d$/.test(number) && power.length < 3))
  if (/^[CHLS]$/.test(letter ?? '') && !/[⁻−-]/.test(power)) return true
  if (!/^[²³]$/.test(power)) return false
  // After a number, or alone, m² is a unit in any language but English.
  return language === 'fr' ? !/\bO\([^()]*$/.test(before) : language !== 'en' && letter === 'm'
}

/** Names that are not one letter's, and may be in maths. */
const NAMES = new RegExp(String.raw`(?<![A-Za-z])(?:${GREEK.join('|')}|${FUNCTION}|max|min)(?![A-Za-z])`, 'g')
/** What brackets hold, with brackets in it or not. */
const BRACKET = String.raw`\((?:[^()]|\([^()]*\)){1,60}\)`
const FIGURE = String.raw`\d+(?:\.\d+)?`
/** One side of a division: "dy", "delta x", "2 sigma²", "TP", "2n", "∂L", "√n", "n(n+1)", "(x - mu)²", "3". */
const SIDE = [
  String.raw`(?:‖[^‖\n]{1,60}‖|[A-Za-z]['′]{1,2}${BRACKET})[${LOWERED}]*(?:${POWER})?`,
  String.raw`d²? ?(?:${GREEK_LETTER}|[A-Za-z])²?(?![\w²³])`,
  String.raw`(?:${FIGURE} ?)?${GREEK_LETTER}(?:${BRACKET}|${LETTER}(?!\w))(?:${POWER})?`,
  String.raw`(?:${FIGURE} ?)?(?:${GREEK_LETTER}|∂)[${LOWERED}]*(?:${POWER})?`,
  String.raw`(?:(?:${FIGURE} ?)?(?:[∂∇](?:${POWER})? ?|√ ?(?!\d))|${FIGURE})?(?:${BRACKET}(?:${POWER})?|[A-Za-z]\w*[${LOWERED}]*(?:${BRACKET}|${POWER})?)`,
  String.raw`${ACCENTED_LETTER}[${LOWERED}]*(?:${BRACKET}|${POWER})?`,
  String.raw`√?${FIGURE}(?:${POWER})?`,
].join('|')
const DIVISION = new RegExp(String.raw`(?<![\p{L}\p{N}_/.)√∂^$\\-])(${SIDE})\s?/\s?(${SIDE})(?![\p{L}\p{N}_/(^]|\.[\p{L}\p{N}])`, 'gu')
/** "dy/dx", "d²y/dx²", "dtheta/dt". Not "dl/dt", two tags, nor "du/df", two commands. */
const DERIVED = new RegExp(String.raw`^d(?!l/dt)²? ?(?:${GREEK_LETTER}|[A-Za-z])?/d ?(?:${GREEK_LETTER}|[q-zL])²?$`)

const SUMMED = new RegExp(String.raw`^(?:[\w\s.+\-−*×·⋅/^{}()√∂‖⁰¹²³⁴-ⁿ${LOWERED}]|${ACCENTED_LETTER})+$`)

/** Whether what brackets hold is surely a sum or a product, over or under `other`: "(n + 1)", "(2n)", "(TP+FP)" under TP. Not "(1)", "(auth)", nor "(10-20)", a range. */
function isSum(side: string, other: string): boolean {
  const inside = /\((.*)\)/.exec(side)?.[1]?.trim() ?? ''
  // "a-z" is a range.
  if (!SUMMED.test(inside) || /^a-z$/i.test(inside)) return false
  const names = inside.replace(NAMES, ' ').match(/[A-Za-z]\w+/g) ?? []
  const isShort = names.every(name => /^[A-Za-z]\d?$/.test(name))
  // "(-1)^k", "(0.5)ⁿ"; but "(2)²" has a note's mark.
  if (/^[-−]?[\d.]+$/.test(inside)) return /\)(?:\^|ⁿ)/.test(side) || (/^[-−]/.test(inside) && /\)./.test(side))
  if (isShort) return /[√^‖]|\S\s?[+*×·⋅]\s?\S|[\w)][⁰¹²³⁴-ⁿ]/.test(inside) || (/[A-Za-z]/.test(inside) && /[-−]|\d ?[A-Za-z]/.test(inside))
  // Longer names may be a path's or a choice's, "read/(write+exec)", but where they can only be counts.
  const terms = inside.split(/(?<=\s)[+*×·⋅−-]\s+|(?<=\S)[+*×·⋅](?=\S)/).map(term => term.trim())
  if (inside.split(/\s?[-−]\s?/).includes(other)) return true
  if (terms.length < 2 || !terms.every(term => /^\w+$/.test(term))) return false
  return terms.includes(other) || terms.some(term => /^\d+$/.test(term)) || terms.every(term => /^[A-Z\d]+$/.test(term)) || /^[\d.]+$|[+*×]/.test(other) || (/ [+*×-] /.test(inside) && !/^(?:and|or)$/.test(other))
}

const POWERED = new RegExp(`^(?:${FIGURE}|(?:${FIGURE} ?)?(?:${GREEK_LETTER})?(?:${LETTER})?)(?:${POWER})$`)
/** "x₁"; not "H₂", a gas. */
const INDEXED_ONLY = new RegExp(`^(?:${GREEK_LETTER}|(?![FHNO]₂)[A-Za-z])[${LOWERED}]+$`)
/** A number, a letter, a Greek letter, or a number and one of them: "2 pi", "T", "4". */
const SINGLE = new RegExp(`^(?:${FIGURE} ?)?(?:${GREEK_LETTER}|[A-Za-z])?$`)
/** A function's value, "log(n)", "P(A|B)". Not "O(n)", which a slash may set beside another, "O(n)/O(1)". */
const VALUE = new RegExp(`^(?:${FUNCTION}|(?!O)[A-Za-z])\\((?:${GREEK_LETTER}|[A-Za-z\\d])(?:\\s?[|,]\\s?(?:${GREEK_LETTER}|[A-Za-z\\d]))*\\)$`)
/** Whether a slash between `over` and `below` is a division's. Not "n/2", "p/q", "y/n", nor "foo/bar": those may be a path or a choice. */
function isDivision(over: string, below: string, whole: string): boolean {
  if ((DERIVED.test(`${over}/${below}`) && !/\b(?:vim?|html|tags?)\b/i.test(whole)) || [over, below].every(side => /^(?:∂|delta (?=[A-Za-z]))/.test(side))) return true
  const isSure = (side: string, other: string) => /[√∂∇‖'′]/.test(side) || (side.includes('(') ? VALUE.test(side) || isSum(side, other) : POWERED.test(side) || INDEXED_ONLY.test(side))
  const both = `${over}/${below}`
  // A Greek letter and a number: "π/2", "2π/λ", "h/2π". Not "2 alpha/beta releases". And "1/x", which would be "1 times".
  if (/\d/.test(both) && SINGLE.test(over) && SINGLE.test(below) && (/^[\d.]+\/x$/.test(both) || (/[a-z]{2}/.test(both) && !/(?:alpha|beta|gamma)\/(?:alpha|beta|gamma)/.test(both)))) return true
  // A letter with an accent of maths is in no path.
  if (HAS_ACCENT.test(over + below)) return true
  const isShort = (side: string) => /^(?:[\d.]+ ?)?(?:[A-Za-z]\d?)?$/.test(side.replace(NAMES, '').trim())
  // "m³/h" and "m/s²" are units'.
  if (/^(?:[\d.]+ ?)?m[²³]\/|^(?:[\d.]+ ?)?[mgNWJA]\/[sm](?:[²³]|\^[23])$/.test(both)) return false
  const [top, under] = [isSure(over, below), isSure(below, over)]
  // A longer name is a division's beside a sum, not beside "f(x)".
  const isNamed = (side: string, other: string) => /^\w+$/.test(side) && !VALUE.test(other)
  return (top && under) || (under && (isShort(over) || isNamed(over, below))) || (top && (isShort(below) || (over.includes('(') && isNamed(below, over))))
}

/** Signs the voice is silent at, or says wrong: between two things, and before one. */
const JOINING = '∈∉∋⊂⊆⊄⊊⊃⊇⊋∪∩∖∧∨⊕⊗⊙∘⇔⟺⟹⊢⊨↦≪≫≅≃≉≢≲≳≜≔⊥⟂∥∓'
const LEADING = '∀∃∄∑∏∫∮∂∇¬∠'
/** Letters drawn for maths, "ℝ", which the voice gives by their number in Unicode. */
const DRAWN_LETTERS = 'ℂ\\u210a-\\u2113ℕℙ-ℝℤℬℭℯ-ℱℳℴ\\u{1d400}-\\u{1d7ff}'

/** What may stand beside such a sign; a letter there is said with it, as "a" is no article. */
const LONE = String.raw`(?<![\p{L}\p{N}_'’\ufdd2])[A-Za-z]`
const JOINED = String.raw`(?<=[\p{L}\p{N}\p{M})\]}⟩‖⌋⌉∅%\ue000-\uf8ff]\s?)(?:[${JOINING}]|[${JOINING}]\s?¬)(?=\s?[\p{L}\p{N}([{⟨‖⌊⌈√∅−${LEADING}\ue000-\uf8ff-])`
const LED = String.raw`(?<!\ufdd2)(?:∇\s?[·⋅×]|[${LEADING}](?:[${LOWERED}]+|_\{[^{}]{1,30}\}|_\w(?!\w))?(?:${POWER})?)(?=\s?[\p{L}\p{N}([{‖⌊⌈√${LEADING}\ue000-\uf8ff])`
const AFTER_SIGN = String.raw`(?:\s?(?!a \p{L})[A-Za-z](?![\p{L}\p{N}_'’])(?:\([^()]{1,20}\))?)?`
const PAIRED = String.raw`(?<!\ufdd2)(?:‖[^‖\n]{1,60}‖[${LOWERED}]*(?:${POWER})?|⌊[^⌋\n]{1,60}⌋|⌈[^⌉\n]{1,60}⌉|∅)`
const PRIMED = String.raw`${LONE}(?:′{1,2}(?:\([^()]{1,20}\))?|'{1,2}\([^()]{1,20}\))(?![\p{L}\p{N}])`
const SAID_SIGNS = new RegExp(`${PAIRED}|${PRIMED}|(?:${LONE}\\s?)?${JOINED}${AFTER_SIGN}|${LED}${AFTER_SIGN}`, 'gu')
const ACCENTED = new RegExp(String.raw`(?<![\p{L}\p{N}\ufdd2])${ACCENTED_LETTER}[${LOWERED}]*(?:${POWER})?(?![\p{L}\p{M}/])`, 'gu')
/** A letter with an index that is not one figure, which the voice says; and "a₀", which it takes for the article. */
const INDEXED = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${GREEK_LETTER}|[A-Za-z])(?:[₀-₉]*[ₐ-ₜᵢ-ᵪⱼ]|[₀-₉]{2}|(?<=[aA])[₀-₉])[${LOWERED}]*(?![\p{L}\p{N}⁺⁻])`, 'gu')

/** An equation as EQUATION has it, with any power and the signs above. */
const ANY_TERM = String.raw`(?:[-−]\s?)?(?:${RAISED_TERM}|\d+(?:\.\d+)?[xyzn]?|[A-Za-z][A-Za-z0-9]*[${LOWERED}]*)`
const ANY_EQUATION = new RegExp(String.raw`(?<![\p{L}\p{N}_.^$\\/#'’-])${ANY_TERM}(?:(?:${OPERATOR}|\s*[${JOINING}]\s*)${ANY_TERM})+(?![\p{L}\p{N}_^/⁺⁻])`, 'gu')
const FIRST_POWER = new RegExp(String.raw`(?:(\d+(?:[.,]\d+)?)|([A-Za-z])[${LOWERED}]*|)(${POWER})`, 'u')
/** A hyphen beside a power: "2^32-1", "1-x²", "x²-y²". Not "10^3-10^5", which may be a range. */
const MINUS = new RegExp(
  [
    String.raw`(?<=[\p{L}\p{N})${LOWERED}](?:${POWER})\s?)-(?=\s?(?:[A-Za-z](?:${POWER})|(?:${FIGURE}[a-z]?|[B-Zb-z])(?![\p{L}\p{N}_^-]|\.\d)))`,
    String.raw`(?<=(?<![\p{L}\p{N}_.^-])(?:${FIGURE}[a-z]?|[A-Za-z])\s?)-(?=\s?${RAISED_TERM}${NOT_AFTER})`,
  ].join('|'),
  'gu',
)
const RAISED_BRACKET = new RegExp(String.raw`(?<![\p{L}\p{N}_)])${BRACKET}(?:${POWER})${NOT_AFTER}`, 'gu')
const RANGE_OF_POWERS = new RegExp(String.raw`(${POWER})(?:\s?–\s?|-)(?=(?:\d[\d.,]*\s?[×x·]\s?)?\d+(?:${POWER}))`, 'gu')
const ABOUT_A_POWER = new RegExp(String.raw`~(?=\d[\d.,]*(?:\s?[×x·]\s?10)?(?:${POWER}))`, 'gu')
const POWER_OF_UNITS = new RegExp(String.raw`(?<=10(?:${POWER}))\s?([\p{L}/]+)(?![\p{L}\p{N}_/])`, 'gu')

const DRAWN_LETTER = new RegExp(`(?<!\\ufdd2)[${DRAWN_LETTERS}]`, 'gu')
const ION = new RegExp(String.raw`(?<=[\p{L}${LOWERED})\]])([⁰¹²³⁴-⁹]?)([⁺⁻])(?![\p{L}\p{N}⁺⁻])`, 'gu')
const JOINING_SIGN = new RegExp(`[${JOINING}]`)
const ANY_POWER = new RegExp(POWER, 'gu')

/** What the rules below look for, but a slash; and with it. */
const MATHS_SIGN = new RegExp(`[\\^′${RAISED}ᵀ⁺⁻${LOWERED}${JOINING}${LEADING}∅‖⌊⌈${DRAWN_LETTERS}${Object.keys(ACCENT_MARKS).join('')}ŷȳẏẋẑ]|(?<![\\p{L}\\p{N}])[A-Za-z]'{1,2}\\(`, 'u')
const QUANTITY = new RegExp(`/|${MATHS_SIGN.source}`, 'u')
const UNSHIELDED = new RegExp(`(?![${RAISED}ᵀ⁺⁻])(?=${QUANTITY.source})`, 'gu')

/**
 * Rates, divisions, powers and signs of maths written without $. Each only where its signs can mean
 * nothing else; in any other text a slash, a ² and a ^ are left for the rules after these, and for the voice.
 */
function sayQuantities(text: string, language: Spoken, put: (words: string) => string): string {
  if (!QUANTITY.test(text)) return text
  let made = ''
  const equation = (words: string) => {
    const mark = put(words)
    made += mark
    return mark
  }
  const w = WORDS[language]
  const isEnglish = language === 'en'
  const mathsOf = (side: string) =>
    sayMath(
      side
        // "1,5×10⁻⁶", "1.5 x 10^-6": the number in English marks.
        .replace(/^(\d[\d.,]*)\s?[x×*·⋅]\s?(?=10)/, (_, count: string) => `${inMarksOf('en', count, false)}\\times `)
        .replace(/√ ?(?:\(((?:[^()]|\([^()]*\))*)\)|(\w+))/g, (_, inside?: string, one?: string) => `\\sqrt{${inside ?? one}}`)
        // "true_pos" is a name, not a letter and its index.
        .replace(/(?<=\w\w)_|_(?=\w\w)/g, ' '),
    )
  const sayPower = (found: string, at: number, whole: string) => {
    const [, number, letter, power = ''] = FIRST_POWER.exec(found) ?? []
    return isOtherwise(number, letter, power, language, whole.slice(0, at)) ? found : equation(mathsOf(found))
  }
  const sayRates = (one: string) =>
    one.replace(rateRule(language), (rate: string, count: string, space: string, what: string | undefined, by: string) => {
      const bys = by.slice(1).split('/')
      return isRate(what, bys, w) ? `${count}${space}${what ?? ''} ${bys.map(unit => w.rates[unit] ?? `per ${unit}`).join(' ')}` : rate
    })
  // What brackets hold is set apart by a pause: "1 over, n plus 1" is not "1 over n, plus 1".
  const sayDivision = (found: string, over: string, below: string, _at: number, whole: string) => {
    if (!isDivision(over.trim(), below.trim(), whole)) return found
    const pause = (side: string) => (side.includes('(') && !side.startsWith('√') ? ',' : '')
    return `${equation(`${mathsOf(over)}${pause(over)} over${pause(below)} ${mathsOf(below)}`)}${pause(below)}`
  }
  // Most texts here have a path, and nothing of maths.
  if (!MATHS_SIGN.test(text)) return sayRates(slashUnits(text, language)).replace(DIVISION, sayDivision)
  const maths =
    // "9.8 m/s²": its unit is named below.
    sayRates(slashUnits(text.replace(DRAWN_LETTER, letter => letter.normalize('NFKC')), language).replace(/(?<=\d\s?m\/s)²(?![\p{L}\p{N}/])/gu, isEnglish ? ' squared' : '²'))
      .replace(/(?<![\p{L}_])([kcmnµd]m|ft)([²³])(?![\p{L}\p{N}/])/gu, (found: string, unit: string, power: string) => (isEnglish ? `${unit} ${power === '²' ? 'squared' : 'cubed'}` : found))
      .replace(POWER_OF_UNITS, (found: string, unit: string) => (Object.hasOwn(w.units, unit) ? ` ${w.units[unit]![1]}` : found))
      // "E = mc²": two letters, not a word nor "= 5 cm²".
      .replace(/(?<=[=¼-¾⅓⅔]\s?)(?![kcmnd]m)([a-z])([a-z])(?=[²³]|\^[23](?!\w))/g, '$1 $2')
      // An ion's charge, "Fe²⁺".
      .replace(ION, (_, count: string, sign: string) =>
        ` ${equation(`${count.normalize('NFKC')} ${sign === '⁺' ? 'plus' : 'minus'}`)}`,
      )
      // A commit's second parent is no square.
      .replace(/(?:\bHEAD|(?<=\w)~\d*)\^\d+/g, equation)
      .replace(DIVISION, sayDivision)
      .replace(ACCENTED, found => equation(sayMath(found)))
      .replace(RAISED_BRACKET, found => (isSum(found, '') ? equation(mathsOf(found)) : found))
      .replace(ANY_EQUATION, (terms: string, at: number, whole: string) => {
        const isRaised = FIRST_POWER.test(terms)
        const isJoined = JOINING_SIGN.test(terms)
        // The rest is EQUATION's, or for the voice, which says "+"; and French says "x²" by itself.
        if (!isJoined && !(isRaised && (RELATION.test(terms) || /\s[-−]\s/.test(terms)))) return terms
        if (language === 'fr' && !isJoined && !/[\^⁰¹⁴-ⁿ]/.test(terms)) return terms
        if (!isMaths(terms.replace(ANY_POWER, '').replace(NAMES, ''))) return terms
        // "x² - a lot": a dash, and an article.
        if (/\s[aAI]$/.test(terms) && /^ \p{L}{2}/u.test(whole.slice(at + terms.length))) return terms
        return sayEquation(terms, at, whole, language, equation)
      })
      .replace(RANGE_OF_POWERS, `$1 ${w.to} `)
      .replace(ABOUT_A_POWER, `${w.about} `)
      .replace(MINUS, () => ` ${equation('minus')} `)
      .replace(POWERS, sayPower)
      .replace(INDEXED, found => equation(sayMath(found)))
      .replace(SAID_SIGNS, found => ` ${equation(sayMath(found))} `)
  // "Na⁺/K⁺": a slash that is left is silent, and what it parts is not one word.
  return made === '' ? maths : maths.replace(new RegExp(`(?<=[${made}])/(?=\\S)|(?<=\\S)/(?=[${made}])`, 'g'), ' ')
}

/** An equation's words. A last number with a unit after it stays in the sentence, said with its unit in the sentence's language. */
function sayEquation(terms: string, at: number, whole: string, language: Spoken, equation: (words: string) => string): string {
  const last = LAST_NUMBER.exec(terms)
  const isUnitAfter = last !== null && startsWithUnit(whole.slice(at + terms.length), language)
  const maths = isUnitAfter ? terms.slice(0, last.index) + last[1] : terms
  return `${equation(sayMath(maths))}${isUnitAfter ? ` ${last[2]}` : ''}`
}

/** Code, in which "a/(b+c)" may be a pattern or a path, with each sign of those rules marked, so that none reads it but a raised one. `say` takes the marks out. */
export function shielded(code: string, language: Spoken): string {
  if (sayQuantities(code, language, () => '') === code) return code
  return code.replace(UNSHIELDED, '\ufdd2')
}

const UNIT_RULES = new Map<Spoken, RegExp>()
const UNIT_AFTER = new Map<Spoken, RegExp>()

/** Whether `rest` begins with one of a language's units: "km/h" in " km/h.". */
function startsWithUnit(rest: string, language: Spoken): boolean {
  let rule = UNIT_AFTER.get(language)
  if (rule === undefined) {
    const names = Object.keys(WORDS[language].units)
      .sort((a, b) => b.length - a.length)
      .map(name => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
      .join('|')
    rule = new RegExp(`^\\s?(?:${names})(?![\\w])`)
    UNIT_AFTER.set(language, rule)
  }
  return rule.test(rest)
}

/** A number, then one of a language's units: "830 MB", "1.5s". */
function unitRule(language: Spoken): RegExp {
  let rule = UNIT_RULES.get(language)
  if (rule === undefined) {
    const names = Object.keys(WORDS[language].units).sort((a, b) => b.length - a.length).join('|')
    rule = new RegExp(`(?<![\\w.,])(\\d+(?:[.,]\\d+)*)(\\s?)(${names})\\b`, 'g')
    UNIT_RULES.set(language, rule)
  }
  return rule
}

/**
 * A sentence's text, made easy to say in the language it is read in. `held` is the English
 * already held aside in `text`, by `hold`: code names, by text.ts. `twins` are the files of the
 * whole reply that share a name.
 */
export function say(text: string, language: Spoken = 'en', held: string[] = [], twins: Twins = twinsOf(text)): Said {
  const w = WORDS[language]
  const several = (count: string, unit: readonly [string, string]) => unit[w.isPlural(count) ? 1 : 0]
  // An equation is English, and said already: held aside, so no rule below reads "2x" in it as "2 times".
  const equation = (words: string) => hold(held, words)
  const isOnlyHash = (text.match(HASH) ?? []).length === 1
  let said = sayKeys(saySigns(text, w), w)
    .replace(/\p{Extended_Pictographic}️?/gu, ' ')
    // "p < .05": the voice does not say a point with no figure before it.
    .replace(/(?<=^|[\s(=<>≤≥≈~±+–-])\.(?=\d+(?![\p{L}\p{N}_]|\.\d))/gu, '0.')
    // Inline maths, before anything else reads its marks.
    .replace(FORMULA, (_, command?: string, against?: string, apart?: string) =>
      ` ${equation(sayMath((command ?? against ?? apart ?? '').replace(/\ufdd2/g, '')))} `,
    )
    // "3 × $450": a product, not the two sides of a screen.
    .replace(/(\d)\s*[x×]\s*(?=(?:US|R)?\$\s?\d)|(\$\s?\d[\d.,]*)\s*[x×]\s*(?=\d)/g, (_, count?: string, price?: string) => `${count ?? price} ${w.times} `)
    .replace(moneyRule(language), (...found: unknown[]) => sayMoney(language, found[found.length - 1] as Money))
    .replace(SIGN_LAST, (...found: unknown[]) => sayMoney(language, found[found.length - 1] as Money))
  said = sayQuantities(said, language, equation)
    .replace(/\ufdd2/g, '')
    .replace(/(?<![\w/.])(\d{1,2})\/(\d{1,2})\/(\d{4})(?![\w/])/g, (date: string, first: string, second: string, year: string, at: number, whole: string) =>
      sayDate(first, second, year, whole.slice(0, at), language) ?? date,
    )
    .replace(/(?<![\w/.])(\d{4})\/(\d{2})\/(\d{2})(?![\w/])/g, '$1-$2-$3')
    // "(a - b)^2" outside $: the power is of what the brackets hold.
    .replace(/(?<![\w)])\([^()]{1,40}\)\^[23]\b/g, (power: string) => equation(sayMath(power)))
    // An equation written without $, before the path rule reads its slashes.
    .replace(EQUATION, (terms: string, at: number, whole: string) =>
      RELATION.test(terms) && isMaths(terms) ? sayEquation(terms, at, whole, language, equation) : terms,
    )
    // An identifier says nothing to a listener.
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '')
    .replace(/\ufdd0+|\ufdd1+/g, (marks: string, at: number, whole: string) => saySecret(marks, whole.slice(0, at), whole.slice(at + marks.length), w))
    .replace(HASH, (hash: string, at: number, whole: string) => sayHash(hash, whole.slice(0, at), whole.slice(at + hash.length), isOnlyHash, w))
    .replace(/(^|\s)[([]\s*[)\]]/g, '$1')
    // reader.ts:42, reader.ts:42-48: the file, then its line.
    .replace(new RegExp(`(?<!\\S)(\\S*\\.(?:${EXTENSIONS})):(\\d+)(?:[-–](\\d+))?(?::\\d+)?\\b`, 'g'), (_, file: string, from: string, to?: string) =>
      to === undefined ? `${file}, ${w.line} ${from}` : `${file}, ${w.lines} ${from} ${w.to} ${to}`,
    )
    // A folder named "a" is the letter, not the article.
    .replace(SLASHED, (token: string, at: number, whole: string) => sayPath(token, at, whole, w, twins).replace(/(?<![\w'-])a(?![\w'-])/g, w.letterA ?? 'a'))
    // A file name: "register dot tsx"; one too long to say: "the TypeScript file".
    .replace(
      new RegExp(`(?<![\\w.])(\\.?)([\\w-]+(?:\\.[\\w-]+)*)\\.(${EXTENSIONS})\\b(?!\\.\\w)`, 'gi'),
      (file: string, dot: string, name: string, ext: string, at: number, whole: string) => {
        const kind = w.kinds[ext.toLowerCase()] ?? KINDS[ext.toLowerCase()] ?? ext
        const stood = isLong(name) ? w.standIn('file', kind, whole.slice(0, at), whole.slice(at + file.length)) : undefined
        return stood ?? `${dot === '.' ? `${w.dot} ` : ''}${name.replace(/\./g, ` ${w.dot} `)} ${w.dot} ${ext}`
      },
    )
    // ".gitignore", "a .js file".
    .replace(/(?<![\w.])\.([A-Za-z][\w-]*)\b/g, `${w.dot} $1`)
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (date: string, year: string, month: string, day: string, at: number, whole: string) =>
      Number(day) >= 1 && Number(day) <= 31 ? (w.date(Number(day), Number(month), year, whole.slice(0, at)) ?? date) : date,
    )
    .replace(/(^|[\s(])#(\d+)\b/g, `$1${w.number} $2`)
    .replace(/\b(\d+(?:\.\d+)?)e([-+]?)(\d+)\b/g, (_, base: string, sign: string, power: string) =>
      equation(`${base} times 10 to the ${sign === '-' ? 'minus ' : ''}${power}`),
    )
    .replace(/\bO\(([^()]{1,30})\)/g, (_, inside: string) => equation(`big O of ${spellA(sayPowers(inside))}`))
    .replace(/(?<!\w)\w+\^[23]\b/g, (power: string) => equation(spellA(sayPowers(power))))
    // Not "CVE-2024-12345", a reference, nor "2026-11", a month.
    .replace(/(?<![\w.-])(?!\d{4}-(?:0[1-9]|1[0-2])(?!\d))(\d+(?:\.\d+)?)(?:\s*[–—]\s*|-)(\d+(?:\.\d+)?)(?![\w-]|\.\w)/g, `$1 ${w.to} $2`)
    // Not "0x1F", a number in hexadecimal.
    .replace(/(?!(?<![\d.])0x)(\d)\s*[x×]\s*(\d)/g, `$1 ${w.by} $2`)
    // "2x faster", not "2x + 1".
    .replace(/(\d(?:\.\d+)?)\s*[x×](?!\w|\^|\s+[+=−-]\s+(?:\d|\(|[A-Za-z]\b))/g, `$1 ${w.times}`)
    .replace(unitRule(language), (whole: string, count: string, space: string, unit: string) => {
      // "the 1990s", "the 80s": a decade, not seconds.
      if (w.hasDecades && unit === 's' && space === '' && /0$/.test(count) && !count.includes('.')) return whole
      const named = w.units[unit]
      return named === undefined ? whole : `${count} ${several(count, named)}`
    })
  // A replacement that is a string holds no "$1" of its own: a function gives it as it is.
  for (const [short, full] of [...w.short, ...(w.respelled ?? [])]) said = said.replace(short, typeof full === 'string' ? () => full : full)
  said = said
    .replace(/\s*(?:->|=>|[→⟶⇒])\s*/g, ` ${w.arrow} `)
    .replace(/\s+&\s+/g, ` ${w.and} `)
    .replace(/~(?=\d)/g, `${w.about} `)
    // An aside in parentheses is said between commas: the voice pauses at a comma, not a bracket.
    .replace(/(^|\s)\(([^()]{1,100})\)/g, '$1, $2,')
  // A capital A after the first word is a letter, not the article: "Let A be".
  said = (w.letterA === undefined ? said : said.replace(/(?<=[^\s.?!:]\s+)A(?=$|[\s,;:.?!)])/g, w.letterA))
    // A mark goes back against its word; one that begins an operator (!=) does not.
    .replace(/\s+([,;:!?]|\.(?![\p{L}\p{N}]))(?!=)/gu, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/,(?=[.!?])/g, '')
    .replace(/^[\s,;:]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  const released = release(spellAlone(said, w), held)
  // In an English sentence all of it is English: nothing to tell apart.
  return language === 'en' ? { speech: released.speech, english: [] } : released
}

/**
 * Names said by letters, which the voice reads as words where they stand alone: "CI" as "sigh",
 * "CLI" as "kly", "QA" as "kah". Each was found by its sounds. A list, as JSON, CORS, NOT and RAM
 * are words in capitals too.
 */
const BY_LETTERS =
  /(?<![\p{L}\p{N}_])(ABI|ACL|ADR|ALB|APM|AST|AWS|BI|CI|CLI|EBS|EC2|ECS|EDA|EFS|EKS|ELB|EOD|EOF|EOL|ERD|ERP|ESM|ETA|ETL|FAQ|GA|IAM|ICU|IDE|IO|IOT|IPC|ISR|OOM|OOP|ORM|OSS|OTA|OTP|PII|POC|QA|ROI|SEO|SLI|SLO|SME|UA|UAC|UAT|UID|URI|UTM|UX|YTD)(s?)(?![\p{L}\p{N}_])/gu

/**
 * Those names spelled, "C-L-I", in each clause where the voice would read them as words: it takes
 * capitals for an abbreviation only beside more than three small letters, and as many as there are
 * capitals. Elsewhere it says them right already. What is held aside is said on its own.
 */
function spellAlone(text: string, w: Words): string {
  return text.replace(/(?:[^.,;:!?…—–\ue000-\uf8ff]|[.,:](?=\S))+/gu, clause => {
    const small = (clause.match(/\p{Ll}/gu) ?? []).length
    if (small > 3 && small >= (clause.match(/\p{Lu}/gu) ?? []).length) return clause
    return clause.replace(BY_LETTERS, (_, name: string, s: string) => `${[...name].map((letter, i) => (letter === 'A' && i > 0 && i < name.length - 1 ? (w.letterA ?? letter) : letter)).join('-')}${s === '' ? '' : "'s"}`)
  })
}

/** What a sentence says, without which of its words are English. */
export function sayable(text: string, language: Spoken = 'en', twins?: Twins): string {
  return say(text, language, [], twins).speech
}
