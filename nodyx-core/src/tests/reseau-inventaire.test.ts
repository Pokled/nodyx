// ─── Retrait du réseau : ce qui n'est plus partagé disparaît de Découvrir ───
//
// 04/12/2026. Avant : rien ne retirait un contenu du réseau. Des événements de
// spam supprimés sur nodyx.org, et des sujets de test supprimés, restaient
// affichés dans Découvrir. Chaque bloc ci-dessous tombe sur l'ancien code
// (la route et la fonction n'existaient pas).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../config/database', () => ({
  db: { query: vi.fn() },
  redis: { incr: vi.fn(), expire: vi.fn(), ttl: vi.fn() },
}))
vi.mock('../middleware/adminOnly', () => ({ getInstanceCommunityId: vi.fn() }))

import { db } from '../config/database'
import { getInstanceCommunityId } from '../middleware/adminOnly'
import { buildApp } from './helpers/buildApp'
import directoryRoutes from '../routes/directory'
import { syncNetworkInventory } from '../scheduler'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

async function inventaire(payload: unknown) {
  const app = await buildApp(async (a) => { await a.register(directoryRoutes, { prefix: '/api' }) })
  const res = await app.inject({ method: 'POST', url: '/api/directory/search/inventory', payload: payload as object })
  await app.close()
  return res
}

describe('POST /api/directory/search/inventory (annuaire)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(db.query).mockResolvedValue({ rows: [], rowCount: 0 } as never)
  })

  it('retire, pour CETTE instance seulement, ce qui n’est plus dans les listes', async () => {
    vi.mocked(db.query)
      .mockResolvedValueOnce({ rows: [{ slug: 'club' }] } as never)
      .mockResolvedValueOnce({ rows: [], rowCount: 3 } as never)
      .mockResolvedValueOnce({ rows: [], rowCount: 1 } as never)
    const res = await inventaire({ token: 'tok', threads: [A], events: [B] })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, removed: 4 })

    const [sqlSujets, vSujets] = vi.mocked(db.query).mock.calls[1] as [string, unknown[]]
    expect(sqlSujets).toMatch(/DELETE FROM network_index[\s\S]*instance_slug = \$1[\s\S]*NOT \(content_id = ANY\(\$3::uuid\[\]\)\)/)
    expect(vSujets).toEqual(['club', 'thread', [A]])
    const vEvts = vi.mocked(db.query).mock.calls[2][1] as unknown[]
    expect(vEvts).toEqual(['club', 'event', [B]])
  })

  it('le slug vient du JETON, jamais du corps de la requête', async () => {
    vi.mocked(db.query).mockResolvedValueOnce({ rows: [{ slug: 'club' }] } as never)
    await inventaire({ token: 'tok', threads: [], events: [], instance_slug: 'nodyx' })
    const v = vi.mocked(db.query).mock.calls[1][1] as unknown[]
    expect(v[0]).toBe('club')
  })

  it('jeton inconnu : 403, rien supprimé', async () => {
    const res = await inventaire({ token: 'faux', threads: [], events: [] })
    expect(res.statusCode).toBe(403)
    expect(res.json().code).toBe('TOKEN_INVALID')
    expect(vi.mocked(db.query)).toHaveBeenCalledTimes(1)
  })

  it('une liste ABSENTE n’est jamais lue comme « plus rien » : 400, rien supprimé', async () => {
    for (const corps of [
      { token: 'tok', threads: [A] },
      { token: 'tok', events: [A] },
      { token: 'tok', threads: 'tout', events: [] },
      { token: 'tok', threads: ['pas-un-id'], events: [] },
      { token: 'tok', threads: [42], events: [] },
    ]) {
      const res = await inventaire(corps)
      expect(res.statusCode, JSON.stringify(corps)).toBe(400)
      expect(res.json().code).toBe('INVENTORY_INVALID')
    }
    expect(db.query).not.toHaveBeenCalled()
  })

  it('liste trop longue : 400', async () => {
    const res = await inventaire({ token: 'tok', threads: Array(10_001).fill(A), events: [] })
    expect(res.statusCode).toBe(400)
    expect(db.query).not.toHaveBeenCalled()
  })

  it('sans jeton : 400', async () => {
    const res = await inventaire({ threads: [], events: [] })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('TOKEN_REQUIRED')
  })
})

describe('syncNetworkInventory (chaque instance, toutes les heures)', () => {
  const env = { ...process.env }
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.resetAllMocks()
    process.env.NODYX_GLOBAL_INDEXING = 'true'
    process.env.DIRECTORY_TOKEN = 'tok'
    process.env.DIRECTORY_API_URL = 'https://annuaire.example/'
    fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ removed: 0 }) })
    global.fetch = fetchMock as unknown as typeof fetch
    vi.mocked(getInstanceCommunityId).mockResolvedValue('c1' as never)
    vi.mocked(db.query)
      .mockResolvedValueOnce({ rows: [{ id: A }] } as never)
      .mockResolvedValueOnce({ rows: [{ id: B }] } as never)
  })
  afterEach(() => { process.env = { ...env } })

  it('envoie la liste de ce qui est encore partagé', async () => {
    await syncNetworkInventory()
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('https://annuaire.example/api/directory/search/inventory')
    expect(JSON.parse(opts.body)).toEqual({ token: 'tok', threads: [A], events: [B] })
    // Mêmes critères que l'annonce : sujets mis en avant ET indexés, de la communauté.
    const sql = String(vi.mocked(db.query).mock.calls[0][0])
    expect(sql).toMatch(/is_indexed = true AND t\.is_featured = true AND c\.community_id = \$1/)
    expect(String(vi.mocked(db.query).mock.calls[1][0])).toMatch(/FROM events WHERE is_public = true/)
  })

  it('pas de communauté : n’envoie RIEN (une liste vide retirerait tout)', async () => {
    vi.mocked(getInstanceCommunityId).mockResolvedValue(null as never)
    await syncNetworkInventory()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('base en erreur : n’envoie RIEN', async () => {
    vi.mocked(db.query).mockReset().mockRejectedValue(new Error('base coupée'))
    await syncNetworkInventory()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('instance non fédérée (pas de jeton, ou indexation coupée) : aucun appel', async () => {
    delete process.env.DIRECTORY_TOKEN
    await syncNetworkInventory()
    process.env.DIRECTORY_TOKEN = 'tok'
    process.env.NODYX_GLOBAL_INDEXING = 'false'
    await syncNetworkInventory()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
