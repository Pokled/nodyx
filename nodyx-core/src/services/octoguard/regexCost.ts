/**
 * Coût d'une règle « expression » : re2 ne fait jamais de retour arrière, mais son
 * temps reste proportionnel à (poids de l'expression) × (longueur du texte). Une
 * expression lourde sur un long texte bloquait le cœur plusieurs secondes.
 *
 * - patternWeight : poids estimé, répétitions dépliées. Au-delà de MAX, refusée.
 * - testBounded : texte entier tant que poids × longueur reste petit (cas normal,
 *   verdict identique), sinon par morceaux, avec un temps maximum.
 */

export const MAX_PATTERN_WEIGHT = 600
/** Plafond de poids × longueur pour un seul appel (≈ 50 ms au pire, mesuré). */
export const MAX_COST = 2_000_000
/** Temps maximum pour un texte lu par morceaux. Vérifié entre deux morceaux. */
export const TIME_BUDGET_MS = 50
const OVERLAP = 1_000
/** \p{…} couvre beaucoup de plages Unicode (mesuré : environ dix fois un caractère). */
const UNICODE_CLASS_WEIGHT = 10

/** Poids estimé d'une expression. Un passage, jamais de retour arrière. */
export function patternWeight(pattern: string): number {
  const stack: number[] = []
  let total = 0   // poids du groupe en cours
  let last = 0    // poids du dernier élément, celui que vise un quantificateur
  let i = 0
  const push = (w: number) => { total += w; last = w }
  while (i < pattern.length) {
    const c = pattern[i]
    if (c === '\\') {
      const n = pattern[i + 1]
      if (n === 'p' || n === 'P') {
        const end = pattern[i + 2] === '{' ? pattern.indexOf('}', i) : i + 2
        push(UNICODE_CLASS_WEIGHT)
        i = (end === -1 ? i + 2 : end) + 1
      } else if ((n === 'x' || n === 'u') && pattern[i + 2] === '{') {
        const end = pattern.indexOf('}', i)
        push(1); i = end === -1 ? i + 2 : end + 1
      } else { push(1); i += 2 }
    } else if (c === '[') {
      let j = i + 1
      let w = 1
      if (pattern[j] === '^') j++
      if (pattern[j] === ']') j++
      while (j < pattern.length && pattern[j] !== ']') {
        if (pattern[j] === '\\') {
          if (pattern[j + 1] === 'p' || pattern[j + 1] === 'P') w += UNICODE_CLASS_WEIGHT
          j += 2
        } else j++
      }
      push(w); i = j + 1
    } else if (c === '(') {
      stack.push(total); total = 0; last = 0; i++
      if (pattern[i] === '?') {               // (?:  (?i)  (?<nom>  (?P<nom>
        const m = /^\?(?:P?<[A-Za-z_]\w*>|[a-zA-Z-]*:?)/.exec(pattern.slice(i, i + 80))
        if (m) i += m[0].length
      }
    } else if (c === ')') {
      const inner = total
      total = stack.pop() ?? 0
      push(inner); i++
    } else if (c === '*' || c === '+' || c === '?') {
      total += 1; last += 1; i++
    } else if (c === '{') {
      const m = /^\{(\d{1,6})(,(\d{0,6}))?\}/.exec(pattern.slice(i, i + 20))
      if (!m) { push(1); i++; continue }
      const min = Number(m[1])
      const max = m[2] === undefined ? min : m[3] ? Number(m[3]) : min + 1
      // chaque exemplaire facultatif ajoute un choix
      const w = last * Math.max(min, max, 1) + Math.max(0, max - min)
      total += w - last; last = w; i += m[0].length
    } else if (c === '|') { total += 1; last = 0; i++ }
    else { push(1); i++ }
  }
  while (stack.length) total += stack.pop()!
  return Math.max(1, total)
}

/** Un bord (^ $ \b \B \A \z) peut-il changer de sens au bord d'un morceau ? */
function hasEdge(pattern: string): boolean {
  return /\\[bBAz]/.test(pattern) || pattern.includes('^') || pattern.includes('$')
}

export interface BoundedRegex {
  test(s: string): boolean
  exec(s: string): { 0: string; index?: number } | null
  lastIndex: number
}

/**
 * « Cette expression est-elle dans ce texte ? », en temps borné.
 * `exhausted` : le temps a manqué, la fin du texte n'a pas été lue (on laisse passer,
 * comme le moteur quand il dépasse son temps).
 */
export function testBounded(
  re: BoundedRegex, pattern: string, weight: number, text: string, sticky: boolean,
  now: () => number = () => performance.now(),
): { matched: boolean; exhausted: boolean } {
  const size = Math.floor(MAX_COST / weight)
  re.lastIndex = 0
  if (text.length <= size) return { matched: re.test(text), exhausted: false }

  const edges = hasEdge(pattern)
  const started = now()
  for (let from = 0; ; from += size - OVERLAP) {
    // Ne pas couper un caractère fait de deux unités (émoji)
    let start = from
    let end = Math.min(text.length, from + size)
    if (start > 0 && isLow(text.charCodeAt(start))) start--
    if (end < text.length && isLow(text.charCodeAt(end))) end++
    const part = text.slice(start, end)
    re.lastIndex = 0
    if (re.test(part)) {
      if (!edges || (start === 0 && end === text.length)) return { matched: true, exhausted: false }
      // Un mot coupé par NOTRE découpe n'est pas un début ni une fin de mot
      re.lastIndex = 0
      const m = re.exec(part)
      if (m && m.index !== undefined) {
        const cutLeft  = start > 0 && m.index === 0
        const cutRight = end < text.length && m.index + m[0].length === part.length
        if (!cutLeft && !cutRight) return { matched: true, exhausted: false }
      }
    }
    if (end >= text.length || sticky) return { matched: false, exhausted: false }
    if (now() - started > TIME_BUDGET_MS) return { matched: false, exhausted: true }
  }
}

function isLow(code: number): boolean { return code >= 0xdc00 && code <= 0xdfff }
