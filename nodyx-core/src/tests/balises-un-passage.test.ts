// Retirer les balises d'un texte en un passage : `<[^<>]*>` s'arrête au « < »
// suivant, chaque caractère est lu une fois, quelle que soit la forme du texte.

import { describe, it, expect, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

vi.mock('../config/database', () => ({ db: { query: vi.fn() }, redis: { get: vi.fn(), set: vi.fn(), del: vi.fn(), incr: vi.fn(), expire: vi.fn() } }))
vi.mock('../middleware/adminOnly', () => ({ getInstanceCommunityId: vi.fn(async () => 'community-1') }))

import { matchCaps } from '../services/octoguard/matchers'
import { textForModeration } from '../services/octoguard/moderate'
import { judge } from '../services/octoguard/precheck'
import { checkHtmlContent } from '../services/contentFilter'
import { stripTitleTags } from '../routes/forums'

const hostile = (seed: string, n = 100_000) => seed.repeat(Math.ceil(n / seed.length)).slice(0, n)
const user = { role: 'member', accountAgeMs: 0, messageCount: 0 } as never

describe('balises retirées en un passage', () => {
  it('textes de 100 Ko de forme inhabituelle : lecture en un passage', () => {
    for (const seed of ['<', '<a ', '</']) {
      const text = textForModeration(hostile(seed))
      const t = performance.now()
      matchCaps({ content: text } as never, {} as never)
      expect(performance.now() - t).toBeLessThan(200)
    }
  })

  it('même chose pour les autres lectures de texte', () => {
    for (const seed of ['<', '<a ', '</']) {
      const t = performance.now()
      judge(hostile(seed, 50_000), [], user, 'forum')
      checkHtmlContent(hostile(seed))
      expect(performance.now() - t).toBeLessThan(200)
    }
  })

  it('le texte reste le même pour un HTML normal', () => {
    expect(checkHtmlContent('<p>Bonjour <strong>toi</strong></p>').ok).toBe(true)
    expect(textForModeration('<p>UN <em>CRI</em></p>')).toBe('UN CRI')
  })

  it('un titre ne garde aucun morceau de balise qui pourrait se recoller', () => {
    expect(stripTitleTags('<<script>x<</script>/script>')).toBe('x/script')
    expect(stripTitleTags('Mon <b>jeu</b> sort')).toBe('Mon jeu sort')
    const t = performance.now(); stripTitleTags(hostile('<a ', 300)); stripTitleTags(hostile('<', 100_000))
    expect(performance.now() - t).toBeLessThan(200)
  })

  it('aucune regex de balises qui déborde sur le « < » suivant dans le cœur', () => {
    const src = path.join(__dirname, '..')
    const bad: string[] = []
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = path.join(dir, f)
        if (statSync(p).isDirectory()) { if (f !== 'tests' && f !== 'migrations') walk(p); continue }
        if (!p.endsWith('.ts')) continue
        readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
          if (/^\s*(\*|\/\/)/.test(line)) return   // un commentaire peut citer le mauvais motif
          if (/\/<\[\^>\][*+]>\//.test(line)) bad.push(`${path.relative(src, p)}:${i + 1}`)
        })
      }
    }
    walk(src)
    expect(bad).toEqual([])
  })
})
