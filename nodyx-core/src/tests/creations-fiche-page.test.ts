import { describe, it, expect } from 'vitest'
import { excerptOf } from '../services/creations/store'

// Lot C2b-2 : « Les avancées » de la page d'une fiche montrent un extrait des messages de
// l'auteur. Ce qu'on prouve : du texte brut seulement (aucune balise ne sort, même encodée),
// borné, et l'extraction reste linéaire sur un message énorme (pas de blocage du cœur).

describe('excerptOf', () => {
  it('le texte d’un message HTML, espaces resserrés', () => {
    expect(excerptOf('<p>La démo <b>0.3</b> est en ligne.</p><p>Dites-moi&nbsp;!</p>')).toBe('La démo 0.3 est en ligne. Dites-moi !')
  })
  it('les entités redeviennent du texte, mais une balise encodée ne redevient jamais une balise interprétée (le frontend échappe)', () => {
    expect(excerptOf('<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; co</p>')).toBe('<script>alert(1)</script> & co')
    expect(excerptOf('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;')
  })
  it('borné : 220 caractères au plus, terminé par une ellipse', () => {
    const e = excerptOf(`<p>${'a'.repeat(500)}</p>`)
    expect(e.length).toBe(220)
    expect(e.endsWith('…')).toBe(true)
  })
  it('vide ou absent : chaîne vide', () => {
    expect(excerptOf('')).toBe('')
    expect(excerptOf(null as unknown as string)).toBe('')
    expect(excerptOf('<img src="x">')).toBe('')
  })
  it('un message hostile de 500 Ko (chevrons non fermés) se traite en moins de 50 ms', () => {
    const hostile = '<'.repeat(250_000) + 'a'.repeat(250_000)
    const t0 = performance.now()
    excerptOf(hostile)
    expect(performance.now() - t0).toBeLessThan(50)
  })
})
