import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildApp } from './helpers/buildApp'

// Lot L8 de l'éditeur d'accueil : « En ce moment », lu par une route PUBLIQUE.
// Ce qu'on prouve : qui est en vocal (sans doublon, 4 visages au plus, aucun identifiant de
// compte), les salons texte actifs sans le texte ni l'auteur des messages, et un cache court.

const sockets = new Map<string, unknown[]>()
vi.mock('../config/database', () => ({
  db: { query: vi.fn() },
  redis: { get: vi.fn(), setex: vi.fn().mockResolvedValue('OK'), exists: vi.fn().mockResolvedValue(0), incr: vi.fn().mockResolvedValue(1), expire: vi.fn().mockResolvedValue(1), del: vi.fn(), set: vi.fn(), smembers: vi.fn().mockResolvedValue([]) },
}))
vi.mock('../socket/io', () => ({
  io: { in: (room: string) => ({ fetchSockets: async () => sockets.get(room) ?? [] }) },
}))
vi.mock('../models/community', async (orig) => ({
  ...(await orig() as object),
  findBySlug: vi.fn().mockResolvedValue({ id: 'c1' }),
}))

import { db, redis } from '../config/database'
import instanceRoutes from '../routes/instance'
import { buildInstanceNow } from '../services/instanceNow'

process.env.NODYX_COMMUNITY_SLUG = 'polygone'

const sock = (userId: string, username: string, avatar: string | null = null) => ({ data: { userId, username, avatar, email: `${username}@x.y`, role: 'admin' } })

function fakeQuery(voiceChannels: unknown[], chat: unknown[]) {
  const calls: { sql: string; params: unknown[] }[] = []
  const query = vi.fn(async (sql: string, params: unknown[]) => {
    calls.push({ sql: sql.replace(/\s+/g, ' '), params })
    return { rows: (/type = 'voice'/.test(sql) ? voiceChannels : chat) as never[] }
  })
  return { query, calls }
}

describe('buildInstanceNow', () => {
  beforeEach(() => sockets.clear())

  it('ne garde que les salons vocaux occupés, une personne avec deux onglets compte une fois', async () => {
    sockets.set('voice:v1', [sock('u1', 'lea'), sock('u1', 'lea'), sock('u2', 'kev', '/uploads/k.webp')])
    const { query } = fakeQuery([
      { id: 'v1', name: 'Atelier partagé', description: 'Micro ouvert' },
      { id: 'v2', name: 'Le comptoir', description: null },
    ], [])
    const { io } = await import('../socket/io')
    const now = await buildInstanceNow('c1', query, io)
    expect(now.voice).toEqual([{ id: 'v1', name: 'Atelier partagé', description: 'Micro ouvert', count: 2, people: [{ username: 'lea', avatar: null }, { username: 'kev', avatar: '/uploads/k.webp' }] }])
    expect(now.voice_total).toBe(2)
  })

  it('4 visages au plus par salon, mais le vrai nombre de présents', async () => {
    sockets.set('voice:v1', ['a', 'b', 'c', 'd', 'e', 'f'].map(u => sock(u, u)))
    const { query } = fakeQuery([{ id: 'v1', name: 'Gros salon', description: '' }], [])
    const { io } = await import('../socket/io')
    const now = await buildInstanceNow('c1', query, io)
    expect(now.voice[0].count).toBe(6)
    expect(now.voice[0].people).toHaveLength(4)
    expect(now.voice[0].description).toBeNull()
  })

  it('le total compte une personne une fois, même dans deux salons', async () => {
    sockets.set('voice:v1', [sock('u1', 'lea')])
    sockets.set('voice:v2', [sock('u1', 'lea'), sock('u3', 'sam')])
    const { query } = fakeQuery([{ id: 'v1', name: 'A', description: null }, { id: 'v2', name: 'B', description: null }], [])
    const { io } = await import('../socket/io')
    expect((await buildInstanceNow('c1', query, io)).voice_total).toBe(2)
  })

  it('aucune donnée privée de la connexion ne sort : ni identifiant, ni e-mail, ni rôle', async () => {
    sockets.set('voice:v1', [sock('u1', 'lea')])
    const { query } = fakeQuery([{ id: 'v1', name: 'A', description: null }], [])
    const { io } = await import('../socket/io')
    const out = JSON.stringify(await buildInstanceNow('c1', query, io))
    expect(out).not.toContain('u1')
    expect(out).not.toContain('@x.y')
    expect(out).not.toContain('admin')
  })

  it('une connexion sans pseudo (incomplète) est ignorée', async () => {
    sockets.set('voice:v1', [{ data: { userId: 'u1' } }, { data: {} }, {}])
    const { query } = fakeQuery([{ id: 'v1', name: 'A', description: null }], [])
    const { io } = await import('../socket/io')
    expect((await buildInstanceNow('c1', query, io)).voice).toEqual([])
  })

  it('les salons texte : ni le texte, ni l’auteur des messages ; supprimés exclus ; une heure ; 6 au plus', async () => {
    const { query, calls } = fakeQuery([], [{ id: 't1', name: 'entraide', messages: '12', minutes_ago: 3 }])
    const now = await buildInstanceNow('c1', query, null)
    expect(now.chat).toEqual([{ id: 't1', name: 'entraide', messages: 12, minutes_ago: 3 }])
    const chatSql = calls.find(c => /channel_messages/.test(c.sql))!
    expect(chatSql.sql).not.toMatch(/content|author_id|username/)
    expect(chatSql.sql).toContain('m.is_deleted IS NOT TRUE')
    expect(chatSql.sql).toContain("INTERVAL '1 hour'")
    expect(chatSql.params).toEqual(['c1', 6])
  })

  it('sans temps réel (io absent) : pas de vocal, le chat reste', async () => {
    const { query } = fakeQuery([{ id: 'v1', name: 'A', description: null }], [])
    const now = await buildInstanceNow('c1', query, null)
    expect(now).toEqual({ voice: [], voice_total: 0, chat: [] })
  })
})

describe('GET /api/v1/instance/now', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  beforeEach(async () => {
    sockets.clear()
    vi.mocked(db.query).mockReset()
    vi.mocked(db.query).mockResolvedValue({ rows: [] } as never)
    vi.mocked(redis.get).mockReset()
    vi.mocked(redis.setex).mockClear()
    app = await buildApp(a => a.register(instanceRoutes, { prefix: '/api/v1/instance' }))
  })

  it('calcule, puis garde 15 secondes en cache', async () => {
    vi.mocked(redis.get).mockResolvedValue(null)
    const res = await app.inject({ method: 'GET', url: '/api/v1/instance/now' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['x-cache']).toBe('MISS')
    expect(res.json()).toEqual({ voice: [], voice_total: 0, chat: [] })
    expect(redis.setex).toHaveBeenCalledWith('instance:now', 15, expect.any(String))
  })

  it('en cache : aucune requête à la base', async () => {
    vi.mocked(redis.get).mockImplementation(async (k: string) => (k === 'instance:now' ? JSON.stringify({ voice: [], voice_total: 3, chat: [] }) : null))
    const res = await app.inject({ method: 'GET', url: '/api/v1/instance/now' })
    expect(res.headers['x-cache']).toBe('HIT')
    expect(res.json().voice_total).toBe(3)
    expect(vi.mocked(db.query).mock.calls.filter(([sql]) => /channel/.test(String(sql)))).toHaveLength(0)
  })

  it('Redis en panne : la route répond quand même', async () => {
    vi.mocked(redis.get).mockRejectedValue(new Error('down'))
    vi.mocked(redis.setex).mockRejectedValueOnce(new Error('down'))
    const res = await app.inject({ method: 'GET', url: '/api/v1/instance/now' })
    expect(res.statusCode).toBe(200)
  })
})
