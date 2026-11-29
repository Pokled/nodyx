import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildApp } from './helpers/buildApp'
import { POLYGONE } from './helpers/creationsFixture'

// Lot C1 du module Créations : les routes. Ce qu'on prouve : un brouillon ne se voit et ne se
// touche que par son auteur (404 pour les autres, sans dire qu'il existe), le module éteint
// ferme tout côté membres, la charte et le bannissement sont vérifiés, la limite par membre
// tient, les réglages ne passent que validés et seulement par un admin.

const { charterMock, moduleOn, og } = vi.hoisted(() => ({
  charterMock: vi.fn(), moduleOn: { v: true },
  og: { moderate: vi.fn(), hold: vi.fn(), publish: vi.fn(), after: vi.fn(), release: vi.fn(), report: vi.fn(), muted: vi.fn(), apply: vi.fn() },
}))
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
vi.mock('../services/octoguard/moderate', () => ({
  moderateText: og.moderate,
  blockedBody: (v: { reason: string; i18n_key: string }) => ({ error: v.reason, code: 'OCTOGUARD_BLOCKED', i18n_key: v.i18n_key }),
  heldBody: (h: { id: string }) => ({ held: true, held_id: h.id, code: 'OCTOGUARD_HELD', i18n_key: 'octoguard.held' }),
}))
vi.mock('../services/octoguard/held', () => ({
  holdContent: og.hold,
  holdRefusal: (code: string) => ({ error: 'x', code: code === 'HELD_LIMIT' ? 'OCTOGUARD_HELD_LIMIT' : 'OCTOGUARD_BLOCKED' }),
}))
vi.mock('../services/creations/publish', async (orig) => ({
  ...(await orig() as object),
  publishCreation: og.publish, afterPublish: og.after, releaseHeldCreation: og.release, applyPublishedEdit: og.apply,
}))
vi.mock('../services/octoguard/autoReport', () => ({ fileAutoReport: og.report }))
vi.mock('../services/octoguard/mutes', () => ({ isUserMuted: og.muted }))

import { db } from '../config/database'
import creationsRoutes, { creationsAdminRoutes, parseCursor, ficheView } from '../routes/creations'

const ID = '22222222-2222-4222-8222-222222222222'
type Call = { sql: string; params: unknown[] }
let calls: Call[]
let fiche: Record<string, unknown> | null
let banned: boolean
let owned: number
let configValue: string | null
let pendingEdit: boolean

const ROW = (over: Record<string, unknown> = {}) => ({
  id: ID, slug: 'cartouche-22222222', type_key: 'jeu', type_label: 'Un jeu', title: 'Cartouche', state: 'draft', removed_reason: '',
  author_id: 'lea', author_username: 'Léa', author_avatar: null, ...over,
})

function fakeDb() {
  vi.mocked(db.query).mockImplementation((async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, ' ')
    calls.push({ sql: s, params })
    if (s.includes('FROM octoguard_held') && s.includes("kind = 'creation_edit'")) return { rows: pendingEdit && params[0] === ID ? [{ '?column?': 1 }] : [] }
    if (s.includes('FROM instance_settings')) return { rows: configValue ? [{ value: configValue }] : [] }
    if (s.includes('INSERT INTO instance_settings')) { configValue = params[1] as string; return { rows: [] } }
    if (s.includes('FROM categories WHERE id = $1 AND community_id = $2')) return { rows: params[0] === POLYGONE.thread_category && params[1] === 'c1' ? [{ '?column?': 1 }] : [] }
    if (s.includes('FROM community_bans')) return { rows: banned ? [{ '?column?': 1 }] : [] }
    if (s.includes('COUNT(*)::int AS n FROM creations')) return { rows: [{ n: owned }] }
    if (s.startsWith('INSERT INTO creations')) return { rows: [] }
    if (s.startsWith("UPDATE creations SET state = 'held'")) { if (fiche && fiche.author_id === params[1] && fiche.state === 'draft') { fiche.state = 'held'; return { rows: [{ id: ID }] } } return { rows: [] } }
    if (s.startsWith('UPDATE creations')) return { rows: fiche && fiche.author_id === params[1] && fiche.state === 'draft' ? [{ id: ID, slug: fiche.slug }] : [] }
    if (s.startsWith('DELETE FROM creations')) return { rows: fiche && fiche.author_id === params[1] && ['draft', 'published'].includes(fiche.state as string) ? [{ id: ID }] : [] }
    if (s.includes('c.id = $2 AND c.author_id = $3')) return { rows: fiche && fiche.author_id === params[2] ? [fiche] : [] }
    if (s.startsWith('WITH old AS')) return { rows: fiche && fiche.author_id === params[1] && fiche.state === 'published' ? [{ status: params[2], advanced: true }] : [] }
    if (s.includes('c.slug = $2')) return { rows: fiche && fiche.slug === params[1] ? [fiche] : [] }
    if (s.includes("c.state = 'published'")) return { rows: [] }
    if (s.includes('c.author_id = $2')) return { rows: fiche ? [fiche] : [] }
    return { rows: [] }
  }) as never)
}

let app: Awaited<ReturnType<typeof buildApp>>
beforeEach(async () => {
  calls = []; fiche = ROW(); banned = false; owned = 0; moduleOn.v = true; pendingEdit = false
  for (const m of Object.values(og)) m.mockReset()
  og.moderate.mockResolvedValue({ blocked: false })
  og.hold.mockResolvedValue({ ok: true, row: { id: 'held-1' } })
  og.publish.mockResolvedValue({ thread_id: 'th-1', slug: 'cartouche-22222222', title: 'Cartouche', author_id: 'lea' })
  og.after.mockResolvedValue(undefined); og.release.mockResolvedValue(undefined); og.report.mockResolvedValue(undefined)
  og.muted.mockResolvedValue({ muted: false })
  og.apply.mockResolvedValue({ id: ID, thread_id: 'th-1' })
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
  it('la page d’une fiche reçoit ses compléments (avancées, réponses, autres créations) ; l’auteur compte sa fiche publiée', async () => {
    fiche = ROW({ state: 'published', thread_id: null })
    const r = (await app.inject({ method: 'GET', url: '/api/v1/creations/cartouche-22222222' })).json()
    expect(r).toMatchObject({ advances: [], replies: 0, others: [], author_published: 1 })
    fiche = ROW({ state: 'draft', thread_id: null })
    expect((await app.inject({ method: 'GET', url: '/api/v1/creations/cartouche-22222222', headers: as('lea') })).json().author_published).toBe(0)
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

describe('publier (lot C2a)', () => {
  const pub = (who = 'lea') => app.inject({ method: 'POST', url: `/api/v1/creations/${ID}/publish`, headers: as(who) })

  it('publiée : 201, la fiche et son sujet par la fonction tout-ou-rien, depuis le brouillon, dans la catégorie réglée', async () => {
    const r = await pub()
    expect(r.statusCode).toBe(201)
    expect(r.json()).toEqual({ creation: { slug: 'cartouche-22222222', thread_id: 'th-1' } })
    expect(og.publish).toHaveBeenCalledWith(ID, 'draft', POLYGONE.thread_category)
    expect(og.hold).not.toHaveBeenCalled()
  })

  it('OctoGuard relit tout, y compris les adresses des liens (règle « liens des comptes tout neufs »)', async () => {
    fiche = ROW({ pitch: 'Un RPG', links: [{ name: 'GOG', url: 'https://www.gog.com/game/c' }], try_url: 'https://lea.itch.io/c', extra: {}, needs: [], screenshots: [] })
    await pub()
    const [userId, surface, texts] = og.moderate.mock.calls[0]
    expect(userId).toBe('lea')
    expect(surface).toBe('forum')
    expect(texts).toEqual(expect.arrayContaining(['Cartouche', 'Un RPG', 'GOG', 'https://www.gog.com/game/c', 'https://lea.itch.io/c']))
  })

  it('bloquée par OctoGuard : 422, rien publié, la fiche reste un brouillon', async () => {
    og.moderate.mockResolvedValue({ blocked: true, reason: 'octoguard', i18n_key: 'octoguard.blocked' })
    const r = await pub()
    expect(r.statusCode).toBe(422)
    expect(og.publish).not.toHaveBeenCalled()
    expect(fiche!.state).toBe('draft')
  })

  it('retenue : 202, la fiche passe « held », la retenue « creation » porte l’identifiant de la fiche, rien publié', async () => {
    og.moderate.mockResolvedValue({ blocked: false, hold: { rule_id: 'r1', rule_name: 'Liens', excerpt: 'https://…' } })
    const r = await pub()
    expect(r.statusCode).toBe(202)
    expect(r.json()).toMatchObject({ held: true, code: 'OCTOGUARD_HELD' })
    expect(fiche!.state).toBe('held')
    expect(og.hold).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'creation', authorId: 'lea', categoryId: POLYGONE.thread_category,
      payload: expect.objectContaining({ title: 'Cartouche', creation_id: ID }),
    }))
    expect(og.publish).not.toHaveBeenCalled()
  })

  it('la file de l’auteur est pleine : 422, et la fiche redevient un brouillon (rien ne reste coincé)', async () => {
    og.moderate.mockResolvedValue({ blocked: false, hold: { rule_id: 'r1', rule_name: 'Liens', excerpt: 'x' } })
    og.hold.mockResolvedValue({ ok: false, code: 'HELD_LIMIT' })
    const r = await pub()
    expect(r.statusCode).toBe(422)
    expect(r.json().code).toBe('OCTOGUARD_HELD_LIMIT')
    expect(og.release).toHaveBeenCalledWith(ID)
  })

  it('signalée (règle « signaler ») : publiée, et un dossier s’ouvre sur le sujet lié', async () => {
    og.moderate.mockResolvedValue({ blocked: false, report: { rule_name: 'Mots', excerpt: 'x' } })
    expect((await pub()).statusCode).toBe(201)
    expect(og.report).toHaveBeenCalledWith({ targetType: 'thread', targetId: 'th-1', ruleName: 'Mots', excerpt: 'x' })
  })

  it('l’admin n’a pas choisi la catégorie des sujets : 409 CREATIONS_NOT_READY, OctoGuard pas même appelé', async () => {
    configValue = JSON.stringify({ ...POLYGONE, thread_category: '' })
    const r = await pub()
    expect(r.json().code).toBe('CREATIONS_NOT_READY')
    expect(og.moderate).not.toHaveBeenCalled()
  })

  it('la catégorie réglée n’existe plus : 409 CREATIONS_NOT_READY', async () => {
    configValue = JSON.stringify({ ...POLYGONE, thread_category: '99999999-9999-4999-8999-999999999999' })
    expect((await pub()).json().code).toBe('CREATIONS_NOT_READY')
  })

  it('le type a été éteint depuis le brouillon : 400, la fiche est revérifiée contre les réglages actuels', async () => {
    configValue = JSON.stringify({ ...POLYGONE, types: POLYGONE.types.map(t => (t.key === 'jeu' ? { ...t, enabled: false } : t)) })
    const r = await pub()
    expect(r.json()).toMatchObject({ code: 'CREATION_UNKNOWN_TYPE', field: 'type_key' })
    expect(og.publish).not.toHaveBeenCalled()
  })

  it('sourdine globale : 403 MUTED', async () => {
    og.muted.mockResolvedValue({ muted: true, channel_id: null, expires_at: null })
    expect((await pub()).json().code).toBe('MUTED')
  })

  it('banni : 403', async () => {
    banned = true
    expect((await pub()).json().code).toBe('BANNED')
  })

  it('la fiche d’un autre : 404', async () => {
    expect((await pub('kev')).statusCode).toBe(404)
  })

  it('déjà publiée : 409 ; en relecture : 409', async () => {
    fiche = ROW({ state: 'published' })
    expect((await pub()).json().code).toBe('CREATION_ALREADY_PUBLISHED')
    fiche = ROW({ state: 'held' })
    expect((await pub()).json().code).toBe('CREATION_UNDER_REVIEW')
  })

  it('l’écriture tout-ou-rien a échoué : 409, rien n’est annoncé', async () => {
    og.publish.mockResolvedValue(null)
    const r = await pub()
    expect(r.json().code).toBe('CREATION_PUBLISH_FAILED')
    expect(og.after).not.toHaveBeenCalled()
  })
})

describe('changer l’état, supprimer une fiche publiée', () => {
  it('l’auteur change l’état de sa fiche publiée', async () => {
    fiche = ROW({ state: 'published' })
    const r = await app.inject({ method: 'POST', url: `/api/v1/creations/${ID}/status`, headers: as('lea'), payload: { status: 'demo' } })
    expect(r.json()).toEqual({ status: 'demo', advanced: true })
  })
  it('un état inconnu : 400 ; la fiche d’un autre : 404', async () => {
    fiche = ROW({ state: 'published' })
    expect((await app.inject({ method: 'POST', url: `/api/v1/creations/${ID}/status`, headers: as('lea'), payload: { status: 'abandonne' } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url: `/api/v1/creations/${ID}/status`, headers: as('kev'), payload: { status: 'demo' } })).statusCode).toBe(404)
  })
  it('l’auteur supprime sa fiche publiée', async () => {
    fiche = ROW({ state: 'published' })
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/creations/${ID}`, headers: as('lea') })).json()).toEqual({ ok: true })
  })
  it('pendant une relecture : 409, on ne peut pas faire disparaître ce que l’équipe relit', async () => {
    fiche = ROW({ state: 'held' })
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/creations/${ID}`, headers: as('lea') })).json().code).toBe('CREATION_UNDER_REVIEW')
  })
})

describe('modifier une fiche publiée (lot C2a-2)', () => {
  const edit = (payload: Record<string, unknown> = { type_key: 'jeu', title: 'Cartouche II', try_url: 'https://lea.itch.io/c' }, who = 'lea') =>
    app.inject({ method: 'PATCH', url: `/api/v1/creations/${ID}`, headers: as(who), payload })
  beforeEach(() => { fiche = ROW({ state: 'published', thread_id: 'th-1' }) })

  it('appliquée : OctoGuard a relu la NOUVELLE version, la modification passe par la fonction tout-ou-rien', async () => {
    const r = await edit()
    expect(r.statusCode).toBe(200)
    expect(og.moderate.mock.calls[0][2]).toEqual(expect.arrayContaining(['Cartouche II', 'https://lea.itch.io/c']))
    expect(og.apply).toHaveBeenCalledWith(ID, 'lea', expect.objectContaining({ title: 'Cartouche II' }))
    expect(calls.some(c => c.sql.startsWith('UPDATE creations SET type_key'))).toBe(false)
  })

  it('retenue : 202, la version en ligne RESTE (rien appliqué), la modification attend avec ses valeurs', async () => {
    og.moderate.mockResolvedValue({ blocked: false, hold: { rule_id: 'r1', rule_name: 'Liens', excerpt: 'x' } })
    const r = await edit()
    expect(r.statusCode).toBe(202)
    expect(og.apply).not.toHaveBeenCalled()
    expect(fiche!.state).toBe('published')
    expect(og.hold).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'creation_edit', authorId: 'lea', threadId: 'th-1',
      payload: expect.objectContaining({ creation_id: ID, title: 'Cartouche II', values: expect.objectContaining({ title: 'Cartouche II', try_url: 'https://lea.itch.io/c' }) }),
    }))
  })

  it('une modification attend déjà : 409, OctoGuard pas même appelé (pas d’empilement)', async () => {
    pendingEdit = true
    const r = await edit()
    expect(r.json().code).toBe('CREATION_EDIT_UNDER_REVIEW')
    expect(og.moderate).not.toHaveBeenCalled()
  })

  it('bloquée : 422, rien appliqué', async () => {
    og.moderate.mockResolvedValue({ blocked: true, reason: 'octoguard', i18n_key: 'octoguard.blocked' })
    expect((await edit()).statusCode).toBe(422)
    expect(og.apply).not.toHaveBeenCalled()
  })

  it('signalée : appliquée, et un dossier s’ouvre sur le sujet lié', async () => {
    og.moderate.mockResolvedValue({ blocked: false, report: { rule_name: 'Mots', excerpt: 'x' } })
    expect((await edit()).statusCode).toBe(200)
    expect(og.report).toHaveBeenCalledWith({ targetType: 'thread', targetId: 'th-1', ruleName: 'Mots', excerpt: 'x' })
  })

  it('sourdine : 403 MUTED pour une fiche publiée (le brouillon, lui, reste privé et modifiable)', async () => {
    og.muted.mockResolvedValue({ muted: true, channel_id: null, expires_at: null })
    expect((await edit()).json().code).toBe('MUTED')
    fiche = ROW({ state: 'draft' })
    expect((await edit()).statusCode).toBe(200)
  })

  it('une modification invalide : 400, OctoGuard pas appelé', async () => {
    expect((await edit({ type_key: 'jeu', title: 'C', try_url: 'javascript:alert(1)' })).json().code).toBe('CREATION_LINK_NOT_HTTPS')
    expect(og.moderate).not.toHaveBeenCalled()
  })

  it('la fiche d’un autre : 404', async () => {
    expect((await edit(undefined, 'kev')).statusCode).toBe(404)
  })

  it('une modification attend : la fiche ne peut pas être supprimée', async () => {
    pendingEdit = true
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/creations/${ID}`, headers: as('lea') })).json().code).toBe('CREATION_UNDER_REVIEW')
  })
})
