import { describe, it, expect, vi, beforeEach } from 'vitest'

// L'aperçu passe par la garde commune (safeRequest) à CHAQUE saut : ici on
// simule ses réponses pour vérifier la lecture de la page et les redirections.
const { safeRequestMock } = vi.hoisted(() => ({ safeRequestMock: vi.fn() }))
vi.mock('../utils/ssrfGuard', () => ({ safeRequest: safeRequestMock }))

import { fetchLinkPreview } from '../services/linkPreview'

const page = (html: string, type = 'text/html; charset=utf-8') =>
  ({ status: 200, headers: { 'content-type': type }, body: Buffer.from(html), truncated: false })
const redirect = (location: string) => ({ status: 301, headers: { location }, body: Buffer.alloc(0), truncated: false })
const HTML = `<html><head>
  <meta property="og:title" content="Un jeu &amp; son studio">
  <meta name="description" content="La description">
  <meta property="og:image" content="/cover.png">
  <meta property="og:site_name" content="Studio">
</head><body>…</body></html>`

beforeEach(() => { safeRequestMock.mockReset() })

describe('aperçu de lien : lecture et redirections', () => {
  it('page normale : titre, description, image en adresse complète', async () => {
    safeRequestMock.mockResolvedValueOnce(page(HTML))
    const r = await fetchLinkPreview('https://studio.example/jeu')
    expect(r).toEqual({ url: 'https://studio.example/jeu', title: 'Un jeu & son studio', description: 'La description',
      image: 'https://studio.example/cover.png', site_name: 'Studio' })
    expect(safeRequestMock).toHaveBeenCalledTimes(1)
  })

  it('redirection suivie : chaque saut repasse par la garde, l\'image se lit depuis la page finale', async () => {
    safeRequestMock.mockResolvedValueOnce(redirect('https://www.studio.example/fr/jeu')).mockResolvedValueOnce(page(HTML))
    const r = await fetchLinkPreview('https://studio.example/jeu')
    expect(safeRequestMock.mock.calls.map(c => c[0])).toEqual(['https://studio.example/jeu', 'https://www.studio.example/fr/jeu'])
    expect(r?.image).toBe('https://www.studio.example/cover.png')
  })

  it('redirection vers une adresse interne : la garde refuse, pas d\'aperçu', async () => {
    safeRequestMock.mockResolvedValueOnce(redirect('http://[::1]:2019/')).mockRejectedValueOnce(new Error('URL_FORBIDDEN'))
    expect(await fetchLinkPreview('https://piege.example/')).toBeNull()
    expect(safeRequestMock.mock.calls[1][0]).toBe('http://[::1]:2019/')
  })

  it('trop de redirections : abandon après 3 sauts', async () => {
    safeRequestMock.mockResolvedValue(redirect('https://boucle.example/'))
    expect(await fetchLinkPreview('https://boucle.example/')).toBeNull()
    expect(safeRequestMock).toHaveBeenCalledTimes(3)
  })

  it('pas une page HTML, ou erreur : pas d\'aperçu', async () => {
    safeRequestMock.mockResolvedValueOnce(page('{"a":1}', 'application/json'))
    expect(await fetchLinkPreview('https://api.example/')).toBeNull()
    safeRequestMock.mockResolvedValueOnce({ ...page(HTML), status: 404 })
    expect(await fetchLinkPreview('https://studio.example/absent')).toBeNull()
  })

  it('page sans titre, description ni image : pas d\'aperçu', async () => {
    safeRequestMock.mockResolvedValueOnce(page('<html><head></head></html>'))
    expect(await fetchLinkPreview('https://vide.example/')).toBeNull()
  })
})

// ── Lecture du texte (ticket #1154) : guillemets, entités, encodage ─────────
const og = (title: string, extra = '') => `<html><head><meta property="og:title" content="${title}">${extra}</head></html>`

describe('aperçu de lien : le texte de la page tel qu\'il est écrit', () => {
  it('une apostrophe dans des guillemets doubles ne coupe plus le titre', async () => {
    safeRequestMock.mockResolvedValueOnce(page(og("Don't Panic: A Hitchhiker's Guide")))
    expect((await fetchLinkPreview('https://a.example/'))?.title).toBe("Don't Panic: A Hitchhiker's Guide")
  })

  it('et des guillemets doubles dans des guillemets simples non plus', async () => {
    safeRequestMock.mockResolvedValueOnce(page(`<meta content='Le "vrai" titre' property='og:title'>`))
    expect((await fetchLinkPreview('https://a.example/'))?.title).toBe('Le "vrai" titre')
  })

  it('les entités nommées courantes sont décodées', async () => {
    safeRequestMock.mockResolvedValueOnce(page(og('Tom &amp; Jerry &mdash; the &hellip; &ldquo;classic&rdquo; &eacute;pisode &copy; 2026')))
    expect((await fetchLinkPreview('https://a.example/'))?.title).toBe('Tom & Jerry — the … “classic” épisode © 2026')
  })

  it('une seule passe : « &amp;lt; » reste « &lt; », et les entités numériques sont lues', async () => {
    safeRequestMock.mockResolvedValueOnce(page(og('Write &amp;lt;b&amp;gt; to get &lt;b&gt;; caf&#233; &#x2014; na&#xEF;ve')))
    expect((await fetchLinkPreview('https://a.example/'))?.title).toBe('Write &lt;b&gt; to get <b>; café — naïve')
  })

  it('entité inconnue laissée telle quelle, numérique hors Unicode remplacée', async () => {
    safeRequestMock.mockResolvedValueOnce(page(og('a &inconnue; b &#0; c &#x110000; d &#xD800;')))
    expect((await fetchLinkPreview('https://a.example/'))?.title).toBe('a &inconnue; b � c � d �')
  })

  it('l\'adresse de l\'image est décodée avant d\'être résolue', async () => {
    safeRequestMock.mockResolvedValueOnce(page(og('T', '<meta property="og:image" content="https://cdn.example/img.png?w=1200&amp;h=630&amp;fit=crop">')))
    expect((await fetchLinkPreview('https://a.example/'))?.image).toBe('https://cdn.example/img.png?w=1200&h=630&fit=crop')
  })

  it('page en Shift_JIS annoncée dans l\'en-tête', async () => {
    const body = Buffer.concat([Buffer.from('<meta property="og:title" content="'),
      Buffer.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x82, 0xcc, 0x83, 0x6a, 0x83, 0x85, 0x81, 0x5b, 0x83, 0x58]), Buffer.from('">')])
    safeRequestMock.mockResolvedValueOnce({ ...page(''), headers: { 'content-type': 'text/html; charset=Shift_JIS' }, body })
    expect((await fetchLinkPreview('https://a.example/'))?.title).toBe('日本語のニュース')
  })

  it('page en GBK annoncée par <meta charset>', async () => {
    const body = Buffer.concat([Buffer.from('<meta charset="gbk"><meta property="og:title" content="'),
      Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xd0, 0xc2, 0xce, 0xc5]), Buffer.from('">')])
    safeRequestMock.mockResolvedValueOnce({ ...page(''), headers: { 'content-type': 'text/html' }, body })
    expect((await fetchLinkPreview('https://a.example/'))?.title).toBe('中文新闻')
  })

  it('page en windows-1252 annoncée par http-equiv', async () => {
    const body = Buffer.concat([Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=windows-1252"><meta property="og:title" content="Caf'),
      Buffer.from([0xe9]), Buffer.from(' Soci'), Buffer.from([0xe9]), Buffer.from('t'), Buffer.from([0xe9, 0x20, 0x96, 0x20]), Buffer.from('Menu">')])
    safeRequestMock.mockResolvedValueOnce({ ...page(''), headers: { 'content-type': 'text/html' }, body })
    expect((await fetchLinkPreview('https://a.example/'))?.title).toBe('Café Société – Menu')
  })

  it('valeur sans guillemets : l\'adresse garde ses « / »', async () => {
    safeRequestMock.mockResolvedValueOnce(page('<meta property=og:title content=Titre><meta property=og:image content=https://cdn.example/a/b.png>'))
    const r = await fetchLinkPreview('https://a.example/')
    expect([r?.title, r?.image]).toEqual(['Titre', 'https://cdn.example/a/b.png'])
  })

  it('titre de secours : <title> avec entités, si pas d\'og:title', async () => {
    safeRequestMock.mockResolvedValueOnce(page('<html><head><TITLE lang="fr">Caf&eacute; &amp; jeux</TITLE></head></html>'))
    expect((await fetchLinkPreview('https://a.example/'))?.title).toBe('Café & jeux')
  })

  it('encodage inconnu : lecture en UTF-8, pas d\'erreur', async () => {
    safeRequestMock.mockResolvedValueOnce(page(og('Été'), 'text/html; charset=nimportequoi'))
    expect((await fetchLinkPreview('https://a.example/'))?.title).toBe('Été')
  })

  it('pages de 512 Ko mal formées : lues en un passage', async () => {
    const hostile = [
      '<meta "'.repeat(70_000),
      '<meta property="og:title" content="'.repeat(14_000),
      '&#'.repeat(250_000),
      '<meta a=b '.repeat(50_000),
      '<title'.repeat(85_000),
      '<title '.repeat(73_000),
      '<title>'.repeat(73_000),
    ]
    for (const h of hostile) {
      safeRequestMock.mockResolvedValueOnce(page(h))
      const t = performance.now()
      await fetchLinkPreview('https://a.example/')
      expect(performance.now() - t).toBeLessThan(200)
    }
  })
})
