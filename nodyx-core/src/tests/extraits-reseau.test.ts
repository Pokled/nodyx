// ─── Extraits du réseau (Découvrir) : du texte lisible, pas du HTML ─────────
//
// 04/12/2026. Avant : « Bonjour.Je suis », « undeux » (paragraphes et listes
// collés), « Tom &amp; Jerry » (un & rendu en code HTML). Chaque bloc
// ci-dessous tombe sur l'ancien code.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('dns/promises', () => ({ default: { lookup: vi.fn() } }))
vi.mock('../config/database', () => ({
  db: { query: vi.fn() },
  redis: { incr: vi.fn(), expire: vi.fn(), ttl: vi.fn() },
}))
vi.mock('../middleware/adminOnly', () => ({ getInstanceCommunityId: vi.fn() }))

import dns from 'dns/promises'
import { db } from '../config/database'
import { getInstanceCommunityId } from '../middleware/adminOnly'
import { htmlVersTexte } from '../utils/texteBrut'
import { announceThreadsToDirectory, announceEventsToDirectory } from '../scheduler'
import { buildApp } from './helpers/buildApp'
import directoryRoutes from '../routes/directory'

const MESSAGE = '<p>Bonjour.</p><p>Je suis Tom &amp; tu es&nbsp;là, 1 &lt; 2</p><ul><li>un</li><li>deux</li></ul>fin<br>suite<script>alert(1)</script>'
const ATTENDU = 'Bonjour. Je suis Tom & tu es là, 1 < 2 un deux fin suite'

describe('htmlVersTexte', () => {
  it('sépare paragraphes, listes et retours à la ligne, rend les vrais caractères', () => {
    expect(htmlVersTexte(MESSAGE)).toBe(ATTENDU)
  })
  it('ne garde rien d’un script, d’une image ou d’un attribut', () => {
    const t = htmlVersTexte('<img src=x onerror=alert(1)><a href="javascript:x">lien</a><script>vol()</script>')
    expect(t).toBe('lien')
  })
  it('une seule passe de décodage : « &amp;lt; » reste « &lt; » (pas une balise)', () => {
    expect(htmlVersTexte('a &amp;lt;b&amp;gt; c')).toBe('a &lt;b&gt; c')
  })
  it('HTML coupé en plein milieu d’une balise ou d’un code : aucun débris', () => {
    expect(htmlVersTexte('Bonjour <scr')).toBe('Bonjour')
    expect(htmlVersTexte('Bonjour <img src="https://x/y.png')).toBe('Bonjour')
    expect(htmlVersTexte('Tom &am')).toBe('Tom')
  })
  it('coupe à max caractères avec « … », sans casser un émoji', () => {
    expect(htmlVersTexte('<p>abcdef</p>', 4)).toBe('abc…')
    expect(htmlVersTexte('ab🎮🎮🎮', 4)).toBe('ab🎮…')
    expect(htmlVersTexte('court', 10)).toBe('court')
  })
  it('vide, absent ou pas du texte : chaîne vide', () => {
    expect(htmlVersTexte('')).toBe('')
    expect(htmlVersTexte(null)).toBe('')
    expect(htmlVersTexte(42)).toBe('')
  })
  it('rapide sur un message hostile de 500 Ko', () => {
    const hostile = '<p'.repeat(100_000) + '<br' + ' '.repeat(100_000) + '</p'.repeat(50_000)
    const t0 = performance.now()
    htmlVersTexte(hostile, 250)
    expect(performance.now() - t0).toBeLessThan(2000)
  })
})

describe('envoi au réseau (scheduler) : l’extrait part en texte lisible', () => {
  const env = { ...process.env }
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.resetAllMocks()
    process.env.NODYX_GLOBAL_INDEXING = 'true'
    process.env.DIRECTORY_TOKEN = 'tok'
    process.env.DIRECTORY_API_URL = 'https://annuaire.example'
    fetchMock = vi.fn().mockResolvedValue({ ok: true })
    global.fetch = fetchMock as unknown as typeof fetch
    vi.mocked(db.query).mockResolvedValue({ rows: [] } as never)
  })
  afterEach(() => { process.env = { ...env } })

  it('sujets', async () => {
    vi.mocked(getInstanceCommunityId).mockResolvedValue('c1' as never)
    vi.mocked(db.query).mockResolvedValueOnce({ rows: [{
      id: 't1', slug: 's', title: 'Titre', category_id: 'c', category_slug: 'cs',
      excerpt: MESSAGE, reply_count: 1, tags: [],
    }] } as never)
    await announceThreadsToDirectory()
    const corps = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(corps.threads[0].excerpt).toBe(ATTENDU)
    // Le HTML brut est lu borné, plus de nettoyage par expression régulière en SQL.
    expect(String(vi.mocked(db.query).mock.calls[0][0])).toMatch(/LEFT\(\(SELECT p\.content[\s\S]*?, 4000\) AS excerpt/)
  })

  it('événements', async () => {
    vi.mocked(db.query).mockResolvedValueOnce({ rows: [{
      id: 'e1', title: 'Fête', description: MESSAGE, location: null,
      starts_at: '2026-12-24T18:00:00Z', ends_at: null, tags: [], is_cancelled: false,
    }] } as never)
    await announceEventsToDirectory()
    const corps = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(corps.events[0].description).toBe(ATTENDU)
  })
})

describe('réception par l’annuaire : rangé en texte lisible', () => {
  const UUID = '11111111-1111-4111-8111-111111111111'
  async function appel(url: string, payload: object, headers: Record<string, string> = {}) {
    const app = await buildApp(async (a) => { await a.register(directoryRoutes, { prefix: '/api' }) })
    const res = await app.inject({ method: 'POST', url, payload, headers })
    await app.close()
    return res
  }
  const valeurs = () => vi.mocked(db.query).mock.calls[1][1] as unknown[]

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(dns.lookup).mockResolvedValue({ address: '93.184.216.34', family: 4 } as never)
    vi.mocked(db.query).mockResolvedValue({ rows: [] } as never)
  })

  it('/search/announce : titre, extrait et mots-clés en texte (avant : rangés tels quels)', async () => {
    vi.mocked(db.query).mockResolvedValueOnce({ rows: [{ slug: 'club', url: 'https://club.example' }] } as never)
    const res = await appel('/api/directory/search/announce', { token: 'tok', threads: [{
      thread_id: UUID, title: '<b>Tom</b> &amp; Jerry', excerpt: MESSAGE, tags: ['<i>jeu</i>'],
    }] })
    expect(res.json().indexed).toBe(1)
    const v = valeurs()
    expect(v[6]).toBe('Tom & Jerry')
    expect(v[7]).toBe(ATTENDU)
    expect(v[8]).toEqual(['jeu'])
  })

  it('un titre fait uniquement de HTML n’est pas rangé (titre vide)', async () => {
    vi.mocked(db.query).mockResolvedValueOnce({ rows: [{ slug: 'club', url: 'https://club.example' }] } as never)
    const res = await appel('/api/directory/search/announce', { token: 'tok', threads: [{ thread_id: UUID, title: '<img src=x>' }] })
    expect(res.json().indexed).toBe(0)
  })

  it('/gossip/receive : sujets et événements en texte (avant : « &amp; », mots collés)', async () => {
    vi.mocked(db.query).mockResolvedValueOnce({ rows: [{ id: 1 }] } as never)
    const res = await appel('/api/directory/gossip/receive', {
      instance_slug: 'club', instance_url: 'https://club.example',
      threads: [{ thread_id: UUID, title: 'Tom &amp; Jerry', excerpt: MESSAGE }],
      events: [{ event_id: UUID, title: 'Fête &amp; jeux', description: MESSAGE, starts_at: '2026-12-24T18:00:00Z' }],
    }, { authorization: 'Bearer tok' })
    expect(res.json().indexed).toBe(2)
    const sujet = vi.mocked(db.query).mock.calls[1][1] as unknown[]
    expect(sujet[6]).toBe('Tom & Jerry')
    expect(sujet[7]).toBe(ATTENDU)
    const evt = vi.mocked(db.query).mock.calls[2][1] as unknown[]
    expect(evt[3]).toBe('Fête & jeux')
    expect(evt[4]).toBe(ATTENDU)
  })
})
