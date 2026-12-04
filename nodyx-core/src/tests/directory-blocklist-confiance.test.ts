// Liste noire partagée du réseau : seules les instances « de confiance »
// comptent (l'inscription à l'annuaire est ouverte à tous), et les adresses
// sortent sans masque (host(), pas ::text qui écrit « 1.2.3.4/32 » : les
// instances ne retrouvaient jamais l'adresse du visiteur). Vérifié aussi sur
// une vraie base PostgreSQL (banc jetable, PR de la migration 155).
import { describe, it, expect, vi } from 'vitest'

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn(async () => ({ rows: [{ ip: '5.6.7.8' }], rowCount: 1 })) }))
vi.mock('../config/database', () => ({ db: { query: queryMock }, redis: {} }))

import Fastify from 'fastify'
import directoryRoutes from '../routes/directory'

describe('GET /api/directory/blocklist', () => {
  it('ne compte que les instances de confiance, et rend des adresses sans masque', async () => {
    const app = Fastify(); await app.register(directoryRoutes, { prefix: '/api' }); await app.ready()
    const r = await app.inject({ method: 'GET', url: '/api/directory/blocklist' })
    expect(r.json()).toEqual({ ips: ['5.6.7.8'], count: 1 })
    const sql = String((queryMock.mock.calls.at(-1) as unknown[])[0]).replace(/\s+/g, ' ')
    expect(sql).toMatch(/host\(r\.ip\)/)
    expect(sql).not.toMatch(/ip::text/)
    expect(sql).toMatch(/JOIN directory_instances d ON d\.slug = r\.instance_slug AND d\.trusted AND d\.status = 'active'/)
  })
})
