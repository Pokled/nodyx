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
