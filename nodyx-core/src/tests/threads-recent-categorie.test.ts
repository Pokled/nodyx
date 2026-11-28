import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildApp } from './helpers/buildApp'

// Lot L7 de l'éditeur d'accueil : les sujets récents d'UNE catégorie se filtrent dans la base.
// Avant, le navigateur filtrait les 10 derniers sujets du forum : une catégorie calme
// paraissait vide alors qu'elle avait des sujets.

vi.mock('../config/database', () => ({
  db: { query: vi.fn() },
  redis: { get: vi.fn().mockResolvedValue(null), setex: vi.fn(), exists: vi.fn().mockResolvedValue(0), incr: vi.fn().mockResolvedValue(1), expire: vi.fn().mockResolvedValue(1), del: vi.fn(), set: vi.fn(), smembers: vi.fn().mockResolvedValue([]) },
}))
vi.mock('../socket/io', () => ({ io: null }))
vi.mock('../models/community', async (orig) => ({
  ...(await orig() as object),
  findBySlug: vi.fn().mockResolvedValue({ id: 'c1' }),
}))

import { db } from '../config/database'
import instanceRoutes from '../routes/instance'

process.env.NODYX_COMMUNITY_SLUG = 'polygone'

describe('GET /api/v1/instance/threads/recent', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  beforeEach(async () => {
    vi.mocked(db.query).mockReset()
    vi.mocked(db.query).mockResolvedValue({ rows: [] } as never)
    app = await buildApp(a => a.register(instanceRoutes, { prefix: '/api/v1/instance' }))
  })
  const last = () => {
    const calls = vi.mocked(db.query).mock.calls.filter(([sql]) => /FROM threads t/.test(String(sql)))
    const [sql, params] = calls[calls.length - 1]
    return { sql: String(sql).replace(/\s+/g, ' '), params: params as unknown[] }
  }

  it('sans paramètre : comme avant, 10 sujets de tout le forum', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/instance/threads/recent' })
    expect(res.statusCode).toBe(200)
    const { sql, params } = last()
    expect(params).toEqual(['c1', 10])
    expect(sql).not.toMatch(/c\.slug = \$/)
    expect(sql).toContain('LIMIT $2')
  })

  it('une catégorie (adresse ou identifiant) : filtrée dans la base, en paramètre', async () => {
    await app.inject({ method: 'GET', url: '/api/v1/instance/threads/recent?category=fais-tester-ton-build&limit=5' })
    const { sql, params } = last()
    expect(params).toEqual(['c1', 'fais-tester-ton-build', 5])
    expect(sql).toContain('AND (c.id::text = $2 OR c.slug = $2)')
    expect(sql).toContain('LIMIT $3')
  })

  it('les règles de visibilité restent : une catégorie réservée ne montre que ses sujets mis en avant', async () => {
    await app.inject({ method: 'GET', url: '/api/v1/instance/threads/recent?category=annonces' })
    expect(last().sql).toContain("AND (c.post_min_role = 'member' OR t.is_featured = true)")
  })

  it.each([
    ['limit=0', 10], ['limit=-4', 10], ['limit=99', 10], ['limit=abc', 10], ['limit=3.7', 3],
  ])('%s : borné entre 1 et 10', async (qs, attendu) => {
    await app.inject({ method: 'GET', url: `/api/v1/instance/threads/recent?${qs}` })
    expect(last().params.at(-1)).toBe(attendu)
  })

  it('une valeur hostile reste un paramètre, jamais du SQL, et sa longueur est bornée', async () => {
    const hostile = "x' OR 1=1 --" + 'a'.repeat(300)
    await app.inject({ method: 'GET', url: `/api/v1/instance/threads/recent?category=${encodeURIComponent(hostile)}` })
    const { sql, params } = last()
    expect(sql).not.toContain('1=1')
    expect((params[1] as string).length).toBe(120)
  })

  it('renvoie l’adresse de la catégorie de chaque sujet', async () => {
    await app.inject({ method: 'GET', url: '/api/v1/instance/threads/recent' })
    expect(last().sql).toContain('c.slug AS category_slug')
  })
})
