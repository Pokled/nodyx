/**
 * Un identifiant d'asset qui n'en a pas la forme (« delire.jpeg ») répond 404, jamais 500.
 *
 * Vu en prod le 02/12/2026 : 117 réponses 500 en une journée sur GET /api/v1/assets/<nom de
 * fichier> (la page /library/<nom> ouverte par des robots). PostgreSQL refuse un texte qui
 * n'est pas un uuid (erreur 22P02) : la base simulée fait pareil, sinon le test ne prouverait rien.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import jwt from 'jsonwebtoken'
import { buildApp } from './helpers/buildApp'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const commePostgres = (id: unknown) => {
  if (typeof id === 'string' && !UUID.test(id)) {
    return Promise.reject(Object.assign(new Error(`invalid input syntax for type uuid: "${id}"`), { code: '22P02' }))
  }
  return Promise.resolve(null)
}

vi.mock('../config/database', () => ({
  db: { query: vi.fn() },
  redis: {
    exists: vi.fn().mockImplementation((k: string) => Promise.resolve(k.startsWith('banned:') ? 0 : 1)), setex: vi.fn().mockResolvedValue('OK'),
    incr: vi.fn().mockResolvedValue(1), expire: vi.fn().mockResolvedValue(1),
  },
}))
vi.mock('../services/assetService', () => ({
  uploadAsset: vi.fn(), searchAssets: vi.fn(),
  getAssetMeta: vi.fn(), listUserAssets: vi.fn(), deleteAsset: vi.fn(),
}))
vi.mock('../middleware/adminOnly', () => ({
  adminOnly: vi.fn(async (req: any) => { req.user = { userId: 'admin', username: 'admin' } }),
}))

import * as AssetService from '../services/assetService'
import { db } from '../config/database'
import assetRoutes from '../routes/assets'

const token = jwt.sign({ userId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8', username: 'lea' }, process.env.JWT_SECRET!, { expiresIn: '1h' })
const auth = { authorization: `Bearer ${token}` }

let app: Awaited<ReturnType<typeof buildApp>>
beforeEach(async () => {
  vi.clearAllMocks()
  vi.mocked(AssetService.getAssetMeta).mockImplementation(commePostgres as never)
  vi.mocked(AssetService.deleteAsset).mockImplementation(((id: string) => commePostgres(id).then(() => false)) as never)
  vi.mocked(AssetService.listUserAssets).mockImplementation(((id: string) => commePostgres(id).then(() => [])) as never)
  vi.mocked(db.query).mockImplementation(((_sql: string, p?: unknown[]) => commePostgres(p?.[0]).then(() => ({ rows: [], rowCount: 0 }))) as never)
  app = await buildApp(a => a.register(assetRoutes, { prefix: '/api/v1/assets' }))
})

describe('identifiant d\'asset mal formé', () => {
  it.each([
    ['lire',               'GET',    '/api/v1/assets/delire.jpeg'],
    ['supprimer',          'DELETE', '/api/v1/assets/delire.jpeg'],
    ['supprimer (admin)',  'DELETE', '/api/v1/assets/delire.jpeg/force'],
    ['bannir (admin)',     'PATCH',  '/api/v1/assets/delire.jpeg/ban'],
  ])('%s : 404 « introuvable », pas 500', async (_n, method, url) => {
    const res = await app.inject({ method: method as never, url, headers: auth })
    expect(res.statusCode).toBe(404)
    expect(res.json().code).toBe('ASSET_NOT_FOUND')
  })

  it('la liste d\'un membre au nom mal formé est vide, pas 500', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/assets/user/pas-un-id' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ assets: [] })
  })

  it('un vrai identifiant inconnu répond toujours 404 (la base est bien interrogée)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/assets/a1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d' })
    expect(res.statusCode).toBe(404)
    expect(AssetService.getAssetMeta).toHaveBeenCalledWith('a1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d')
  })
})
