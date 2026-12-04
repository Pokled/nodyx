// Boutique de widgets : installer du code exécuté chez tous les visiteurs est
// réservé à la propriétaire de l'instance ; et le nom d'un widget, qui sert de
// nom de dossier, ne peut jamais sortir du dossier des widgets.
// Toutes les opérations sur les fichiers sont simulées : rien n'est effacé.
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import jwt from 'jsonwebtoken'

const { queryMock, fsMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  fsMock: {
    rm: vi.fn(async () => {}), mkdir: vi.fn(async () => {}), unlink: vi.fn(async () => {}),
    writeFile: vi.fn(async () => {}), readFile: vi.fn(async () => Buffer.from('x')),
  },
}))
vi.mock('../config/database', () => ({
  db:    { query: queryMock },
  redis: { exists: vi.fn(async () => 1), setex: vi.fn(async () => 'OK'), incr: vi.fn(async () => 1), expire: vi.fn(async () => 1) },
}))
vi.mock('../middleware/rateLimit', () => ({ rateLimit: async () => {} }))
vi.mock('../services/charter', () => ({ teamCharterBlocks: async () => false, TEAM_UNSIGNED: { error: 'x' } }))
vi.mock('fs/promises', () => ({ default: fsMock, ...fsMock }))
vi.mock('fs', async (orig) => ({ ...(await orig<typeof import('fs')>()), existsSync: () => true }))

import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { widgetStoreRoutes } from '../routes/widgetStore'
import { widgetDemoRoutes } from '../routes/widgetDemo'

const OWNER = '00000000-0000-4000-8000-000000000001'
const ADMIN = '00000000-0000-4000-8000-000000000002'
const ROLE: Record<string, string> = { [OWNER]: 'owner', [ADMIN]: 'admin' }
const bearer = (userId: string) => ({ authorization: 'Bearer ' + jwt.sign({ userId, username: ROLE[userId] }, process.env.JWT_SECRET!) })

let app: ReturnType<typeof Fastify>
beforeAll(async () => {
  app = Fastify()
  await app.register(multipart)
  await app.register(widgetStoreRoutes, { prefix: '/api/v1' })
  await app.register(widgetDemoRoutes,  { prefix: '/api/v1' })
  await app.ready()
})
beforeEach(() => {
  vi.clearAllMocks()
  queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (/FROM communities/.test(sql)) return { rows: [{ id: 'c1' }], rowCount: 1 }
    if (/FROM community_members/.test(sql)) { const r = ROLE[params[1] as string]; return { rows: r ? [{ role: r }] : [], rowCount: r ? 1 : 0 } }
    return { rows: [], rowCount: 0 }
  })
})

describe('installer un widget : propriétaire seulement', () => {
  it('un admin ne peut pas envoyer de widget', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/admin/widget-store/install', headers: bearer(ADMIN) })
    expect(r.statusCode).toBe(403)
    expect(r.json().code).toBe('OWNER_ONLY')
  })
  it('la propriétaire passe la garde (sans fichier : 400, pas 403)', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/admin/widget-store/install', headers: { ...bearer(OWNER), 'content-type': 'multipart/form-data; boundary=x' }, payload: '--x--\r\n' })
    expect(r.statusCode).not.toBe(403)
  })
  it('un admin ne peut pas installer une démo, la propriétaire si', async () => {
    const a = await app.inject({ method: 'POST', url: '/api/v1/admin/widget-store/demo/video-player/install', headers: bearer(ADMIN) })
    expect(a.statusCode).toBe(403)
    expect(fsMock.writeFile).not.toHaveBeenCalled()
    const o = await app.inject({ method: 'POST', url: '/api/v1/admin/widget-store/demo/video-player/install', headers: bearer(OWNER) })
    expect([201, 404]).toContain(o.statusCode)   // 404 seulement si la démo manque dans ce dossier de test
  })
  it('sans jeton : 401', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/admin/widget-store/install' })
    expect(r.statusCode).toBe(401)
  })
})

describe('le nom d\'un widget ne sort jamais du dossier des widgets', () => {
  it.each(['..%2F..', '..%2F..%2F..', '..%2Fbranding', 'a%2F..%2F..', 'A_B', '-x'])('suppression refusée : %s', async (id) => {
    const r = await app.inject({ method: 'DELETE', url: `/api/v1/admin/widget-store/${id}`, headers: bearer(OWNER) })
    expect(r.statusCode).toBe(400)
    expect(fsMock.rm).not.toHaveBeenCalled()
  })
  it('suppression normale : seulement son propre dossier', async () => {
    const r = await app.inject({ method: 'DELETE', url: '/api/v1/admin/widget-store/mon-widget', headers: bearer(ADMIN) })
    expect(r.statusCode).toBe(200)
    expect(fsMock.rm).toHaveBeenCalledTimes(1)
    expect(String((fsMock.rm.mock.calls[0] as unknown[])[0])).toMatch(/[/\\]uploads[/\\]widgets[/\\]mon-widget$/)
  })
  it('activer / désactiver : nom invalide refusé', async () => {
    const r = await app.inject({ method: 'PATCH', url: '/api/v1/admin/widget-store/..%2F..', headers: bearer(ADMIN), payload: { enabled: false } })
    expect(r.statusCode).toBe(400)
  })
  it('fichiers publics d\'un widget : nom invalide → 404, rien lu', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/widget-assets/..%2F..%2F..%2F.env/x.js' })
    expect(r.statusCode).toBe(404)
    expect(fsMock.readFile).not.toHaveBeenCalled()
  })
})
