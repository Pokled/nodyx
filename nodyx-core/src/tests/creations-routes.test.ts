import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildApp } from './helpers/buildApp'
import { POLYGONE } from './helpers/creationsFixture'

// Lot C1 du module Créations : les routes. Ce qu'on prouve : un brouillon ne se voit et ne se
// touche que par son auteur (404 pour les autres, sans dire qu'il existe), le module éteint
// ferme tout côté membres, la charte et le bannissement sont vérifiés, la limite par membre
// tient, les réglages ne passent que validés et seulement par un admin.

const { charterMock, moduleOn } = vi.hoisted(() => ({ charterMock: vi.fn(), moduleOn: { v: true } }))
vi.mock('../config/database', () => ({
  db: { query: vi.fn() },
  redis: { get: vi.fn().mockResolvedValue(null), setex: vi.fn(), exists: vi.fn().mockResolvedValue(0), incr: vi.fn().mockResolvedValue(1), expire: vi.fn().mockResolvedValue(1), del: vi.fn(), set: vi.fn(), smembers: vi.fn().mockResolvedValue([]) },
}))
vi.mock('../socket/io', () => ({ io: null }))
vi.mock('../middleware/auth', () => ({
  requireAuth: vi.fn(async (req: any, reply: any) => {
    const h = req.headers.authorization
    if (!h?.startsWith('Bearer ')) return reply.code(401).send({ error: 'Missing token', code: 'UNAUTHORIZED' })
    req.user = { userId: h.slice(7), username: 'u' }
  }),
  optionalAuth: vi.fn(async (req: any) => {
    const h = req.headers.authorization
    if (h?.startsWith('Bearer ')) req.user = { userId: h.slice(7), username: 'u' }
  }),
}))
vi.mock('../middleware/adminOnly', () => ({
  getInstanceCommunityId: vi.fn().mockResolvedValue('c1'),
  adminOnly: vi.fn(async (req: any, reply: any) => {
    if (req.headers.authorization !== 'Bearer admin') return reply.code(403).send({ error: 'Admin access required', code: 'FORBIDDEN' })
    req.user = { userId: 'admin-uuid', username: 'admin' }
  }),
}))
vi.mock('../middleware/requireModule', () => ({
  requireModule: () => async (_req: any, reply: any) => {
    if (!moduleOn.v) reply.code(503).send({ error: 'module_disabled', module: 'creations' })
  },
}))
vi.mock('../services/charter', () => ({
  charterGate: charterMock,
  charterRefusal: { error: 'Sign the community charter first', code: 'CHARTER_UNSIGNED', i18n_key: 'charter.unsigned' },
}))
vi.mock('../routes/admin', () => ({ logAction: vi.fn().mockResolvedValue(undefined) }))

import { db } from '../config/database'
import creationsRoutes, { creationsAdminRoutes, parseCursor, ficheView } from '../routes/creations'

const ID = '22222222-2222-4222-8222-222222222222'
type Call = { sql: string; params: unknown[] }
let calls: Call[]
let fiche: Record<string, unknown> | null
let banned: boolean
let owned: number
let configValue: string | null

const ROW = (over: Record<string, unknown> = {}) => ({
  id: ID, slug: 'cartouche-22222222', type_key: 'jeu', type_label: 'Un jeu', title: 'Cartouche', state: 'draft', removed_reason: '',
  author_id: 'lea', author_username: 'Léa', author_avatar: null, ...over,
})

function fakeDb() {
  vi.mocked(db.query).mockImplementation((async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, ' ')
    calls.push({ sql: s, params })
    if (s.includes('FROM instance_settings')) return { rows: configValue ? [{ value: configValue }] : [] }
    if (s.includes('INSERT INTO instance_settings')) { configValue = params[1] as string; return { rows: [] } }
    if (s.includes('FROM categories WHERE id = $1 AND community_id = $2')) return { rows: params[0] === POLYGONE.thread_category && params[1] === 'c1' ? [{ '?column?': 1 }] : [] }
    if (s.includes('FROM community_bans')) return { rows: banned ? [{ '?column?': 1 }] : [] }
    if (s.includes('COUNT(*)::int AS n FROM creations')) return { rows: [{ n: owned }] }
    if (s.startsWith('INSERT INTO creations')) return { rows: [] }
    if (s.startsWith('UPDATE creations')) return { rows: fiche && fiche.author_id === params[1] && fiche.state === 'draft' ? [{ id: ID, slug: fiche.slug }] : [] }
    if (s.startsWith('DELETE FROM creations')) return { rows: fiche && fiche.author_id === params[1] && fiche.state === 'draft' ? [{ id: ID }] : [] }
    if (s.includes('c.slug = $2')) return { rows: fiche && fiche.slug === params[1] ? [fiche] : [] }
    if (s.includes("c.state = 'published'")) return { rows: [] }
    if (s.includes('c.author_id = $2')) return { rows: fiche ? [fiche] : [] }
    return { rows: [] }
  }) as never)
}

let app: Awaited<ReturnType<typeof buildApp>>
beforeEach(async () => {
  calls = []; fiche = ROW(); banned = false; owned = 0; moduleOn.v = true
  configValue = JSON.stringify(POLYGONE)
  charterMock.mockReset(); charterMock.mockResolvedValue({ allow: true })
  fakeDb()
  app = await buildApp(async a => {
    await a.register(creationsRoutes, { prefix: '/api/v1/creations' })
    await a.register(creationsAdminRoutes, { prefix: '/api/v1/admin/creations' })
  })
})
const as = (who: string) => ({ authorization: `Bearer ${who}` })

describe('un brouillon n’est visible que de son auteur', () => {
  it('l’auteur le voit, avec son état', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/creations/cartouche-22222222', headers: as('lea') })
    expect(r.statusCode).toBe(200)
    expect(r.json().creation).toMatchObject({ title: 'Cartouche', state: 'draft', author: { username: 'Léa', avatar: null } })
  })
  it('un autre membre : 404, comme si la fiche n’existait pas', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/creations/cartouche-22222222', headers: as('kev') })
    expect(r.statusCode).toBe(404)
    expect(r.json()).toEqual({ error: 'Creation not found', code: 'CREATION_NOT_FOUND' })
  })
  it('un visiteur : 404', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/creations/cartouche-22222222' })).statusCode).toBe(404)
  })
  it('publiée : tout le monde la voit, sans l’état ni l’identifiant de compte de l’auteur', async () => {
    fiche = ROW({ state: 'published' })
    const r = await app.inject({ method: 'GET', url: '/api/v1/creations/cartouche-22222222' })
    expect(r.statusCode).toBe(200)
    const c = r.json().creation
    expect(c.author_id).toBeUndefined()
    expect(c.state).toBeUndefined()
    expect(c.removed_reason).toBeUndefined()
  })
  it('retirée par la modération : l’auteur voit le motif, les autres rien', async () => {
    fiche = ROW({ state: 'removed', removed_reason: 'Lien trompeur' })
    expect((await app.inject({ method: 'GET', url: '/api/v1/creations/cartouche-22222222', headers: as('lea') })).json().creation.removed_reason).toBe('Lien trompeur')
    expect((await app.inject({ method: 'GET', url: '/api/v1/creations/cartouche-22222222', headers: as('kev') })).statusCode).toBe(404)
  })
  it('une adresse farfelue ne touche pas la base', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/v1/creations/${encodeURIComponent("x' OR 1=1 --")}` })
    expect(r.statusCode).toBe(404)
    expect(calls.filter(c => c.sql.includes('FROM creations'))).toHaveLength(0)
  })
})

describe('écrire un brouillon', () => {
  const body = { type_key: 'jeu', title: 'Cartouche', needs: ['Retours'] }

  it('un membre crée son brouillon : 201, l’adresse vient du nom', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/creations', headers: as('lea'), payload: body })
    expect(r.statusCode).toBe(201)
    expect(r.json().creation.slug).toMatch(/^cartouche-[0-9a-f]{8}$/)
    const ins = calls.find(c => c.sql.startsWith('INSERT INTO creations'))!
    expect(ins.params.slice(1, 3)).toEqual(['c1', 'lea'])
  })
  it('sans connexion : 401', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/creations', payload: body })).statusCode).toBe(401)
  })
  it('charte pas signée : 403 CHARTER_UNSIGNED, rien d’écrit (D-C4)', async () => {
    charterMock.mockResolvedValue({ allow: false, code: 'CHARTER_UNSIGNED' })
    const r = await app.inject({ method: 'POST', url: '/api/v1/creations', headers: as('lea'), payload: body })
    expect(r.statusCode).toBe(403)
    expect(r.json().code).toBe('CHARTER_UNSIGNED')
    expect(calls.some(c => c.sql.startsWith('INSERT INTO creations'))).toBe(false)
  })
  it('banni : 403 BANNED', async () => {
    banned = true
    const r = await app.inject({ method: 'POST', url: '/api/v1/creations', headers: as('lea'), payload: body })
    expect(r.json().code).toBe('BANNED')
  })
  it('limite atteinte : 409, avec la limite', async () => {
    owned = 20
    const r = await app.inject({ method: 'POST', url: '/api/v1/creations', headers: as('lea'), payload: body })
    expect(r.statusCode).toBe(409)
    expect(r.json()).toMatchObject({ code: 'CREATIONS_LIMIT_REACHED', limit: 20 })
  })
  it('une fiche invalide : 400 avec le code et le champ', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/creations', headers: as('lea'), payload: { ...body, try_url: 'javascript:alert(1)' } })
    expect(r.statusCode).toBe(400)
    expect(r.json()).toEqual({ error: 'Invalid creation', code: 'CREATION_LINK_NOT_HTTPS', field: 'try_url' })
  })
  it('module éteint : 503, rien d’écrit', async () => {
    moduleOn.v = false
    const r = await app.inject({ method: 'POST', url: '/api/v1/creations', headers: as('lea'), payload: body })
    expect(r.statusCode).toBe(503)
    expect(calls.some(c => c.sql.startsWith('INSERT INTO creations'))).toBe(false)
  })
  it('aucun type réglé par l’admin : on ne peut rien créer', async () => {
    configValue = null
    const r = await app.inject({ method: 'POST', url: '/api/v1/creations', headers: as('lea'), payload: body })
    expect(r.json().code).toBe('CREATION_UNKNOWN_TYPE')
  })
})

describe('modifier, supprimer : seulement MON brouillon', () => {
  it('l’auteur modifie : 200', async () => {
    const r = await app.inject({ method: 'PATCH', url: `/api/v1/creations/${ID}`, headers: as('lea'), payload: { type_key: 'jeu', title: 'Cartouche 2' } })
    expect(r.statusCode).toBe(200)
    const up = calls.find(c => c.sql.startsWith('UPDATE creations'))!
    expect(up.sql).toContain("WHERE id = $1 AND author_id = $2 AND state = 'draft'")
  })
  it('un autre membre : 404 (l’auteur est vérifié dans la requête, pas après)', async () => {
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/creations/${ID}`, headers: as('kev'), payload: { type_key: 'jeu', title: 'Volé' } })).statusCode).toBe(404)
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/creations/${ID}`, headers: as('kev') })).statusCode).toBe(404)
  })
  it('une fiche publiée ne se modifie pas ici (la publication et sa modération : lot C2)', async () => {
    fiche = ROW({ state: 'published' })
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/creations/${ID}`, headers: as('lea'), payload: { type_key: 'jeu', title: 'X' } })).statusCode).toBe(404)
  })
  it('l’auteur supprime son brouillon', async () => {
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/creations/${ID}`, headers: as('lea') })).json()).toEqual({ ok: true })
  })
  it('un identifiant farfelu ne touche pas la base', async () => {
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/creations/pas-un-id', headers: as('lea') })).statusCode).toBe(404)
    expect(calls.some(c => c.sql.startsWith('DELETE'))).toBe(false)
  })
})

describe('la liste publique', () => {
  it('filtres reconnus passés en paramètres, filtres farfelus ignorés', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/v1/creations?type=jeu&status=demo&tool=Godot&testable=1&seeking=1&junk=1` })
    expect(r.statusCode).toBe(200)
    const list = calls.find(c => c.sql.includes("c.state = 'published'"))!
    expect(list.params).toEqual(['c1', 'jeu', 'demo', 'Godot', 25])
    expect(list.sql).toContain("(c.status = 'demo' OR c.try_url <> '')")
  })
  it('un type ou un état piégé n’entre pas dans la requête', async () => {
    await app.inject({ method: 'GET', url: `/api/v1/creations?type=${encodeURIComponent("jeu' OR '1'='1")}&status=nimporte` })
    expect(calls.find(c => c.sql.includes("c.state = 'published'"))!.params).toEqual(['c1', 25])
  })
  it('un curseur abîmé : 400', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/creations?after=bidon' })).json().code).toBe('CREATIONS_BAD_CURSOR')
  })
  it('module éteint : 503', async () => {
    moduleOn.v = false
    expect((await app.inject({ method: 'GET', url: '/api/v1/creations' })).statusCode).toBe(503)
  })
})

describe('les réglages (admin)', () => {
  it('un membre : 403', async () => {
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/creations/config', headers: as('lea'), payload: { config: POLYGONE } })).statusCode).toBe(403)
  })
  it('l’admin enregistre un réglage valide, même module éteint', async () => {
    moduleOn.v = false; configValue = null
    const r = await app.inject({ method: 'PUT', url: '/api/v1/admin/creations/config', headers: as('admin'), payload: { config: POLYGONE } })
    expect(r.statusCode).toBe(200)
    expect(JSON.parse(configValue!)).toEqual(POLYGONE)
  })
  it('un réglage invalide : 400 avec le code et le chemin, rien d’enregistré', async () => {
    const before = configValue
    const r = await app.inject({ method: 'PUT', url: '/api/v1/admin/creations/config', headers: as('admin'), payload: { config: { ...POLYGONE, types: [{ key: 'jeu', name: 'Jeu', icon: 'inconnue' }] } } })
    expect(r.statusCode).toBe(400)
    expect(r.json()).toEqual({ error: 'Invalid settings', code: 'CREATIONS_CONFIG_BAD_ICON', field: 'types[0].icon' })
    expect(configValue).toBe(before)
  })
  it('un corps sans « config » : 400, et surtout rien d’effacé', async () => {
    const before = configValue
    for (const payload of [{}, { types: [] }, { config: [] }, { config: 'x' }]) {
      const r = await app.inject({ method: 'PUT', url: '/api/v1/admin/creations/config', headers: as('admin'), payload })
      expect(r.statusCode).toBe(400)
      expect(r.json().code).toBe('CREATIONS_CONFIG_INVALID')
    }
    expect(configValue).toBe(before)
  })
  it('une catégorie qui n’existe pas dans cette communauté : 400', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/v1/admin/creations/config', headers: as('admin'), payload: { config: { ...POLYGONE, thread_category: '99999999-9999-4999-8999-999999999999' } } })
    expect(r.json()).toEqual({ error: 'Invalid settings', code: 'CREATIONS_CONFIG_BAD_CATEGORY', field: 'thread_category' })
  })
  it('le formulaire des membres ne reçoit que les types allumés', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/creations/config' })
    expect(r.json().config.types.map((t: { key: string }) => t.key)).not.toContain('chaine')
    expect(r.json().config.thread_category).toBeUndefined()
  })
})

describe('outils', () => {
  it('parseCursor : date + identifiant, sinon null', () => {
    expect(parseCursor(`2026-11-28T10:00:00.000Z_${ID}`)).toEqual({ advanced_at: '2026-11-28T10:00:00.000Z', id: ID })
    // La microseconde est gardée telle quelle (une Date JavaScript la perdrait)
    expect(parseCursor(`2026-11-28T10:00:00.123456Z_${ID}`)).toEqual({ advanced_at: '2026-11-28T10:00:00.123456Z', id: ID })
    for (const bad of ['', '_', `pasunedate_${ID}`, '2026-11-28T10:00:00Z_x', `2026-11-28 10:00:00_${ID}`, `2026-11-28T10:00:00.1234567Z_${ID}`, `2026-13-45T10:00:00Z_${ID}`, 42, 'a'.repeat(90)]) expect(parseCursor(bad)).toBeNull()
  })
  it('ficheView : jamais l’identifiant de compte', () => {
    expect(ficheView(ROW(), true).author_id).toBeUndefined()
  })
})
