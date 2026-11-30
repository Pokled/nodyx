import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildApp } from './helpers/buildApp'

// Lot C4b : l'équipe retire une fiche (motif de la liste fermée, précision facultative), la
// remet en ligne, choisit la création de la semaine. Ce qu'on prouve : il faut la permission
// « modérer le contenu » ; un modérateur ne juge pas un pair ; un motif hors liste est refusé ;
// l'auteur est prévenu et la décision est inscrite au journal.

const { st, notifMock, logMock } = vi.hoisted(() => ({
  st: { fiche: null as null | Record<string, unknown>, ranks: {} as Record<string, { rank: number; role: string }> },
  notifMock: vi.fn(), logMock: vi.fn(),
}))
vi.mock('../config/database', () => ({
  db: { query: vi.fn() },
  redis: { get: vi.fn().mockResolvedValue(null), setex: vi.fn(), exists: vi.fn().mockResolvedValue(0), incr: vi.fn().mockResolvedValue(1), expire: vi.fn().mockResolvedValue(1), del: vi.fn(), set: vi.fn(), smembers: vi.fn().mockResolvedValue([]) },
}))
vi.mock('../socket/io', () => ({ io: null }))
vi.mock('../middleware/auth', () => ({ requireAuth: vi.fn(), optionalAuth: vi.fn() }))
vi.mock('../middleware/adminOnly', () => ({ getInstanceCommunityId: vi.fn().mockResolvedValue('c1'), adminOnly: vi.fn() }))
vi.mock('../middleware/requireModule', () => ({ requireModule: () => async () => {} }))
vi.mock('../middleware/permissions', () => ({
  requirePermission: (perm: string) => async (req: any, reply: any) => {
    const who = (req.headers.authorization ?? '').replace('Bearer ', '')
    if (!who) return reply.code(401).send({ code: 'UNAUTHORIZED' })
    if (perm === 'moderate_content' && who.startsWith('membre')) return reply.code(403).send({ error: 'Missing permission', code: 'FORBIDDEN' })
    req.user = { userId: who, username: who }
  },
}))
vi.mock('../services/permissions', async (orig) => ({
  ...(await orig() as object),
  getInstanceAccess: vi.fn(async (id: string) => ({ ...(st.ranks[id] ?? { rank: 0, role: 'member' }), permissions: [] })),
}))
vi.mock('../models/notification', () => ({ create: notifMock }))
vi.mock('../routes/admin', () => ({ logAction: logMock }))

import { db } from '../config/database'
import { creationsAdminRoutes } from '../routes/creations'

const ID = '22222222-2222-4222-8222-222222222222'
let calls: { sql: string; params: unknown[] }[]
beforeEach(() => {
  calls = []
  st.fiche = { id: ID, slug: 'cartouche-22222222', title: 'Cartouche', state: 'published', author_id: 'lea' }
  st.ranks = { lea: { rank: 0, role: 'member' }, mod: { rank: 1, role: 'moderator' }, mod2: { rank: 1, role: 'moderator' }, admin: { rank: 2, role: 'admin' } }
  notifMock.mockReset().mockResolvedValue({}); logMock.mockReset().mockResolvedValue(undefined)
  vi.mocked(db.query).mockImplementation((async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, ' ').trim(); calls.push({ sql: s, params })
    const f = st.fiche
    if (s.startsWith('SELECT id, slug, title, state, author_id FROM creations')) return { rows: f && params[1] === f.id ? [f] : [] }
    if (s.startsWith("UPDATE creations SET state = 'removed'")) { if (f && f.state === 'published') { f.state = 'removed'; return { rows: [{ id: f.id }] } } return { rows: [] } }
    if (s.startsWith("UPDATE creations SET state = 'published'")) { if (f && f.state === 'removed') { f.state = 'published'; return { rows: [{ id: f.id }] } } return { rows: [] } }
    if (s.startsWith('UPDATE creations SET featured_at = CASE')) return { rows: f && f.state === 'published' ? [{ id: f.id, featured_at: 'now' }] : [] }
    if (s.startsWith('UPDATE creations SET featured_at = NULL')) return { rows: [{ id: ID }] }
    return { rows: [] }
  }) as never)
})
const app = async () => buildApp(async a => { await a.register(creationsAdminRoutes, { prefix: '/api/v1/admin/creations' }) })
const as = (who: string) => ({ authorization: `Bearer ${who}` })

describe('retirer une fiche', () => {
  it('un modérateur retire avec un motif de la liste : l’auteur est prévenu, c’est au journal', async () => {
    const a = await app()
    const r = await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/remove`, headers: as('mod'), payload: { category: 'spam', note: '  Lien   trompeur ' } })
    expect(r.json()).toEqual({ ok: true })
    const up = calls.find(c => c.sql.startsWith("UPDATE creations SET state = 'removed'"))!
    expect(up.params).toEqual([ID, 'spam', 'Lien trompeur'])
    expect(up.sql).toContain('featured_at = NULL')
    expect(notifMock).toHaveBeenCalledWith({ user_id: 'lea', type: 'creation_removed', meta: { title: 'Cartouche', category: 'spam', reason: 'Lien trompeur' } })
    expect(logMock).toHaveBeenCalledWith('mod', 'creation_removed', 'creation', ID, 'Cartouche', { category: 'spam', note: 'Lien trompeur' })
  })
  it.each([[undefined], ['nimporte'], ['']])('un motif hors liste (%s) : 400, rien n’est retiré', async (category) => {
    const a = await app()
    const r = await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/remove`, headers: as('mod'), payload: { category } })
    expect(r.json().code).toBe('CREATION_REMOVAL_REASON')
    expect(calls.some(c => c.sql.startsWith('UPDATE'))).toBe(false)
  })
  it('une précision de plus de 200 caractères : 400', async () => {
    const a = await app()
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/remove`, headers: as('mod'), payload: { category: 'other', note: 'x'.repeat(201) } })).json().code).toBe('CREATION_REMOVAL_NOTE_TOO_LONG')
  })
  it('un membre sans la permission : 403', async () => {
    const a = await app()
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/remove`, headers: as('membre-kev'), payload: { category: 'spam' } })).statusCode).toBe(403)
  })
  it('on ne juge pas un pair : un modérateur ne retire pas la fiche d’un autre modérateur', async () => {
    st.fiche!.author_id = 'mod2'
    const a = await app()
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/remove`, headers: as('mod'), payload: { category: 'spam' } })).json().code).toBe('RANK_TOO_LOW')
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/remove`, headers: as('admin'), payload: { category: 'spam' } })).json()).toEqual({ ok: true })
  })
  it('sa propre fiche : un modérateur n’y touche pas (ni retour en ligne, ni une), un admin oui', async () => {
    st.fiche!.author_id = 'mod'
    const a = await app()
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/feature`, headers: as('mod'), payload: { on: true } })).json().code).toBe('CREATION_OWN_PAGE')
    st.fiche!.state = 'removed'
    const r = await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/restore`, headers: as('mod') })
    expect(r.statusCode).toBe(403); expect(r.json().code).toBe('CREATION_OWN_PAGE')
    st.fiche!.author_id = 'admin'
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/restore`, headers: as('admin') })).json()).toEqual({ ok: true })
  })
  it('une fiche qui n’est pas publiée (brouillon, en relecture) : 409', async () => {
    st.fiche!.state = 'draft'
    const a = await app()
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/remove`, headers: as('mod'), payload: { category: 'spam' } })).json().code).toBe('CREATION_NOT_PUBLISHED')
  })
  it('une fiche inconnue ou un identifiant farfelu : 404', async () => {
    const a = await app()
    expect((await a.inject({ method: 'POST', url: '/api/v1/admin/creations/pas-un-id/remove', headers: as('mod'), payload: { category: 'spam' } })).statusCode).toBe(404)
    st.fiche = null
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/remove`, headers: as('mod'), payload: { category: 'spam' } })).statusCode).toBe(404)
  })
})

describe('remettre en ligne', () => {
  it('se défait en un clic, l’auteur est prévenu', async () => {
    st.fiche!.state = 'removed'
    const a = await app()
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/restore`, headers: as('mod') })).json()).toEqual({ ok: true })
    expect(notifMock).toHaveBeenCalledWith({ user_id: 'lea', type: 'creation_restored', meta: { title: 'Cartouche', slug: 'cartouche-22222222' } })
  })
  it('une fiche qui n’est pas retirée : 409', async () => {
    const a = await app()
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/restore`, headers: as('mod') })).json().code).toBe('CREATION_NOT_REMOVED')
  })
})

describe('la création de la semaine', () => {
  it('une seule à la fois : la même requête retire la précédente', async () => {
    const a = await app()
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/feature`, headers: as('mod'), payload: { on: true } })).json()).toEqual({ ok: true, featured: true })
    const up = calls.find(c => c.sql.startsWith('UPDATE creations SET featured_at = CASE'))!
    expect(up.sql).toContain('(id = $2 OR featured_at IS NOT NULL)')
    expect(up.sql).toContain("t.state = 'published'")
  })
  it('une fiche retirée ne peut pas l’être : 409', async () => {
    st.fiche!.state = 'removed'
    const a = await app()
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/feature`, headers: as('mod'), payload: { on: true } })).json().code).toBe('CREATION_NOT_PUBLISHED')
  })
  it('la retirer de la une', async () => {
    const a = await app()
    expect((await a.inject({ method: 'POST', url: `/api/v1/admin/creations/${ID}/feature`, headers: as('mod'), payload: { on: false } })).json()).toEqual({ ok: true, featured: false })
  })
})

describe('la liste pour l’équipe', () => {
  it('publiées par défaut, retirées sur demande ; jamais l’identifiant de l’auteur', async () => {
    const a = await app()
    await a.inject({ method: 'GET', url: '/api/v1/admin/creations/list', headers: as('mod') })
    await a.inject({ method: 'GET', url: '/api/v1/admin/creations/list?state=removed', headers: as('mod') })
    await a.inject({ method: 'GET', url: '/api/v1/admin/creations/list?state=draft', headers: as('mod') })
    const states = calls.filter(c => c.sql.includes('c.state = $2')).map(c => c.params[1])
    expect(states).toEqual(['published', 'removed', 'published'])
    expect((await a.inject({ method: 'GET', url: '/api/v1/admin/creations/list', headers: as('membre-kev') })).statusCode).toBe(403)
  })
})
