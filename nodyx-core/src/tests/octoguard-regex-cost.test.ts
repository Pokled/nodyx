import { describe, expect, it, vi } from 'vitest'
import { patternWeight, testBounded, MAX_PATTERN_WEIGHT, MAX_COST, type BoundedRegex } from '../services/octoguard/regexCost'
import { assessPatternSafety, compileSafeRegex, matchRegex, hasRE2 } from '../services/octoguard/matchers'

const HEAVY = ['(a{1,50}){1,20}b', '(a?){1000}b', '((a{1,30}){1,30})b', '(?:.?){500}z', '[a-z]{1,1000}Z', '(?:[ab]*a[ab]{60}){1,10}c', '(\\p{L}?){100}1', '(?P<n>a{1,50}){1,20}b', '(([a]{9}){9}){9}']
const NORMAL = ['(free|gratuit)\\s+nitro', '\\b(foo|bar|baz)\\b', '\\p{L}{1,50}z', '(a+)+$', 'https?://[a-z0-9.-]{1,100}\\.ru', '\\d{3,16}', '[{}]{2,4}', 'a{,3}', '\\{50000\\}', Array.from({ length: 62 }, () => 'insulte').join('|')]

const bounded = (p: string, text: string, flags = 'i') =>
  testBounded(compileSafeRegex(p, flags) as BoundedRegex, p, patternWeight(p), text, flags.includes('y'))

describe('poids des expressions', () => {
  it.each(HEAVY)('refuse %s', (p) => {
    expect(patternWeight(p)).toBeGreaterThan(MAX_PATTERN_WEIGHT)
    expect(assessPatternSafety(p)).toMatchObject({ valid: false, code: 'PATTERN_TOO_HEAVY' })
    expect(compileSafeRegex(p)).toBeNull()
  })
  it.each(NORMAL)('accepte %s', (p) => { expect(patternWeight(p)).toBeLessThanOrEqual(MAX_PATTERN_WEIGHT) })
})

describe.runIf(hasRE2())('texte long, lu par morceaux', () => {
  const p = '(?:x{1,120}|y{1,120})cible'          // poids > 400 : morceaux de moins de 5000
  const heavyWord = '\\bcible\\b|(?:q{1,200})w'
  const pad = (n: number) => 'mot '.repeat(Math.ceil(n / 4)).slice(0, n)
  it('trouve un spam caché tout à la fin de 500 000 caractères', () => {
    const t0 = performance.now()
    expect(matchRegex({ content: pad(500_000) + ' free nitro' }, { pattern: 'free\\s+nitro' })).not.toBeNull()
    expect(performance.now() - t0).toBeLessThan(200)
  })
  it('trouve à cheval sur chaque coupure, même avec un émoji', () => {
    const size = Math.floor(MAX_COST / patternWeight(p))
    for (let d = -12; d <= 12; d++) expect(bounded(p, '😀'.repeat((size + d) >> 1) + 'xcible' + pad(size)).matched).toBe(true)
  })
  it("ne prend pas un mot coupé par la découpe pour un mot entier", () => {
    const size = Math.floor(MAX_COST / patternWeight(heavyWord))
    for (let d = 0; d <= 12; d++) {
      const text = 'k'.repeat(size - d) + 'cibles' + 'k'.repeat(size * 2)
      expect(bounded(heavyWord, text).matched).toBe(false)
    }
    // début de morceau suivant, en plein mot
    expect(bounded(heavyWord, 'k'.repeat(size - 1000) + 'cible ' + pad(size)).matched).toBe(false)
    expect(bounded(heavyWord, pad(size * 2) + ' cible ' + pad(50)).matched).toBe(true)
  })
  it('^ et $ gardent leur sens', () => {
    const s = '^kk(?:q{1,200}w)?', e = 'kk(?:q{1,200}w)?$', body = 'z'.repeat(3) + 'k'.repeat(20_000)
    expect(bounded(s, body).matched).toBe(false)
    expect(bounded(e, body + 'z').matched).toBe(false)
    expect(bounded(e, body).matched).toBe(true)
  })
  it('le temps épuisé arrête la lecture et laisse passer', () => {
    let t = 0
    const r = testBounded(compileSafeRegex(p) as BoundedRegex, p, patternWeight(p), pad(100_000) + 'xcible', false, () => (t += 40))
    expect(r).toEqual({ matched: false, exhausted: true })
  })
  it('flags g et y : le même verdict deux fois de suite', () => {
    for (const flags of ['gi', 'iy']) for (let i = 0; i < 3; i++)
      expect(matchRegex({ content: 'spam spam' }, { pattern: 'spam', flags })).not.toBeNull()
  })
  it('un texte hostile de 500 000 caractères rend la main vite', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const q of ['(a?){300}b', 'a{1,290}b', '(?:[ab]*a[ab]{60}){1,8}c', '(\\p{L}?){54}1', '(.{1,8}a){1,30}z', '(a{1,8}b?){1,30}z']) {
      if (patternWeight(q) > MAX_PATTERN_WEIGHT) continue
      const t0 = performance.now()
      matchRegex({ content: Array.from({ length: 250_000 }, (_, i) => (i * 7919) % 13 < 6 ? 'a' : 'b').join('') + 'a'.repeat(250_000) }, { pattern: q })
      const ms = performance.now() - t0
      if (process.env.MESURE) console.log(q, patternWeight(q), ms.toFixed(0) + ' ms')
      expect(ms).toBeLessThan(600)                 // large : machine de CI chargée
    }
    warn.mockRestore()
  })
})
