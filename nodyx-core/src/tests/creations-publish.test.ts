import { describe, it, expect } from 'vitest'
import { moderationTexts, reviewHtml, firstPostHtml } from '../services/creations/publish'

// Lot C2a : ce qu'OctoGuard relit d'une fiche, ce que l'équipe voit dans la file, et le premier
// message du sujet lié.

const F = {
  title: 'Cartouche', pitch: 'Un RPG <b>pixel</b> & cartouches', studio: 'Atelier', tool: 'Godot', need_other: '',
  try_url: 'https://lea.itch.io/c', steam_url: '', channel_url: 'https://twitch.tv/lea', video_url: '',
  links: [{ name: 'GOG', url: 'https://www.gog.com/game/c' }],
  extra: { genre: { name: 'Genre', values: ['RPG', 'Roguelite'] } },
}

describe('moderationTexts : tout ce que le membre a écrit', () => {
  it('les textes, les valeurs des champs en plus, les noms ET les adresses des liens ; rien de vide', () => {
    expect(moderationTexts(F)).toEqual([
      'Cartouche', 'Un RPG <b>pixel</b> & cartouches', 'Atelier', 'Godot',
      'RPG', 'Roguelite', 'GOG', 'https://www.gog.com/game/c', 'https://lea.itch.io/c', 'https://twitch.tv/lea',
    ])
  })
})

describe('reviewHtml : ce que l’équipe relit', () => {
  it('un paragraphe par valeur, tout échappé (aucune balise du membre n’est interprétée)', () => {
    const h = reviewHtml(F)
    expect(h).toContain('<p>Un RPG &lt;b&gt;pixel&lt;/b&gt; &amp; cartouches</p>')
    expect(h).toContain('<p>https://www.gog.com/game/c</p>')
    expect(h).not.toContain('<b>')
  })
})

describe('firstPostHtml : le premier message du sujet lié', () => {
  it('la phrase échappée et le lien vers la fiche, dans la langue de l’instance', () => {
    const fr = firstPostHtml({ title: 'Cartouche', pitch: 'Un <script>alert(1)</script> RPG' }, 'cartouche-abcd1234', 'fr')
    expect(fr).toContain('href="/creations/cartouche-abcd1234"')
    expect(fr).toContain('Voir la fiche complète')
    expect(fr).not.toContain('<script')
    expect(firstPostHtml({ title: 'C', pitch: '' }, 'c-1', 'en')).toContain('See the full page')
  })
  it('sans phrase : seulement le lien', () => {
    expect(firstPostHtml({ title: 'C', pitch: '  ' }, 'c-1', 'fr')).not.toMatch(/<p>\s*<\/p>/)
  })
  it('une langue inconnue retombe sur une langue connue', () => {
    expect(firstPostHtml({ title: 'C', pitch: '' }, 'c-1', 'de')).toMatch(/See the full page|Voir la fiche complète/)
  })
})
