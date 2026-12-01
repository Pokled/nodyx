import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildApp } from './helpers/buildApp'

// Membres en live (lot L10, D-E4). Ce qu'on prouve : un seul appel Twitch par paquet de 100 chaînes,
// seuls les directs « live » de membres qui l'ont activé comptent, rien sans clés Twitch ou module
// éteint, Twitch en panne = on garde la dernière lecture, les membres connectés ne sont prévenus que
// quand la liste change ; et on ne peut pas activer l'affichage sans compte Twitch relié.

const { st } = vi.hoisted(() => ({
  st: { redis: new Map<string, string>(), module: true, cands: [] as unknown[], users: {} as Record<string, { twitch_login: string | null; live_share: boolean }> },
}))
vi.mock('../config/database', () => ({
  db: { query: vi.fn() },
  redis: {
    get: vi.fn(async (k: string) => st.redis.get(k) ?? null), set: vi.fn(async (k: string, v: string) => { st.redis.set(k, v) }),
    setex: vi.fn(), exists: vi.fn().mockResolvedValue(1), incr: vi.fn().mockResolvedValue(1), expire: vi.fn(), del: vi.fn(),
  },
}))
vi.mock('../socket/io', () => ({ io: null }))
vi.mock('../middleware/auth', () => ({
  requireAuth: async (req: any, reply: any) => {
    const who = (req.headers.authorization ?? '').replace('Bearer ', '')
    if (!who) return reply.code(401).send({ code: 'UNAUTHORIZED' })
    req.user = { userId: who, username: who }
  },
  optionalAuth: vi.fn(),
}))
vi.mock('../middleware/requireModule', () => ({ requireModule: () => async () => {}, isModuleEnabled: vi.fn(async () => st.module) }))

import { db } from '../config/database'
import { chunkLogins, helixStreamsUrl, matchLive, signature, refreshMembersLive, getMembersLive, CACHE_KEY, type LiveCandidate, type HelixStream } from '../services/membersLive'
import memberRoutes from '../routes/members'
import { tokenCacheKey } from '../services/twitch/appToken'

const C = (id: string, login: string): LiveCandidate => ({ user_id: id, username: id, avatar: null, twitch_login: login })
const S = (login: string, extra: Partial<HelixStream> = {}): HelixStream => ({ user_login: login, title: 'On code', game_name: 'Software and Game Development', viewer_count: 12, started_at: '2026-12-01T20:00:00Z', type: 'live', ...extra })

beforeEach(() => {
  st.redis.clear(); st.module = true; st.cands = []; st.users = {}
  process.env.TWITCH_CLIENT_ID = 'id'; process.env.TWITCH_CLIENT_SECRET = 'secret'
  vi.mocked(db.query).mockImplementation((async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, ' ').trim()
    if (s.startsWith('SELECT u.id AS user_id, u.username, u.avatar, u.twitch_login')) return { rows: st.cands }
    if (s.startsWith('SELECT u.twitch_login, COALESCE(p.live_share')) return { rows: st.users[params[0] as string] ? [st.users[params[0] as string]] : [] }
    if (s.startsWith('SELECT twitch_login FROM users')) return { rows: st.users[params[0] as string] ? [st.users[params[0] as string]] : [] }
    if (s.startsWith('INSERT INTO user_profiles (user_id, live_share)')) { (st.users[params[0] as string] ??= { twitch_login: null, live_share: false }).live_share = params[1] as boolean; return { rows: [] } }
    return { rows: [] }
  }) as never)
})

describe('la logique (pure)', () => {
  it('paquets de 100, sans doublon, pseudos invalides écartés', () => {
    const logins = [...Array(250).keys()].map(i => `chaine_${i}`)
    const chunks = chunkLogins([...logins, 'CHAINE_0', 'pas valide!', ''])
    expect(chunks.map(c => c.length)).toEqual([100, 100, 50])
    expect(chunks.flat()).not.toContain('pas valide!')
  })
  it('une adresse Helix avec un user_login par chaîne', () => {
    const u = new URL(helixStreamsUrl(['thib', 'yuna']))
    expect(u.searchParams.getAll('user_login')).toEqual(['thib', 'yuna'])
    expect(u.searchParams.get('first')).toBe('100')
  })
  it('seuls les directs « live » de membres connus, sans tenir compte des majuscules, du plus ancien au plus récent', () => {
    const list = matchLive([C('u1', 'Thib'), C('u2', 'yuna')], [
      S('yuna', { started_at: '2026-12-01T21:00:00Z' }), S('thib', { started_at: '2026-12-01T19:00:00Z' }), S('inconnu'), S('yuna', { type: '' }),
    ])
    expect(list.map(m => m.user_id)).toEqual(['u1', 'u2'])
    expect(list[0].url).toBe('https://www.twitch.tv/thib')
  })
  it('un flux qui n’est pas « live » (rediffusion, hors ligne) ne compte pas', () => {
    expect(matchLive([C('u3', 'rediff')], [S('rediff', { type: '' })])).toEqual([])
  })
  it('la signature ne change pas si seuls les spectateurs changent', () => {
    const a = matchLive([C('u1', 'thib')], [S('thib', { viewer_count: 3 })])
    const b = matchLive([C('u1', 'thib')], [S('thib', { viewer_count: 40 })])
    expect(signature(a)).toBe(signature(b))
    expect(signature(a)).not.toBe(signature(matchLive([C('u1', 'thib')], [S('thib', { title: 'Autre chose' })])))
  })
})

describe('la lecture toutes les 2 minutes', () => {
  const twitch = (streams: HelixStream[] | 'panne') => vi.spyOn(globalThis, 'fetch').mockImplementation((async (url: string) => {
    if (String(url).startsWith('https://id.twitch.tv')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }))
    if (streams === 'panne') return new Response('', { status: 503 })
    return new Response(JSON.stringify({ data: streams }))
  }) as never)

  it('un membre en direct apparaît, et les membres connectés sont prévenus une seule fois', async () => {
    st.cands = [C('u1', 'thib')]
    const f = twitch([S('thib')]); const emit = vi.fn(); const io = { to: () => ({ emit }) } as never
    expect((await refreshMembersLive(io)).map(m => m.user_id)).toEqual(['u1'])
    await refreshMembersLive(io)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(f.mock.calls.filter(c => String(c[0]).includes('helix/streams'))).toHaveLength(2)
    expect((await getMembersLive()).map(m => m.user_id)).toEqual(['u1'])
    f.mockRestore()
  })
  it('sans clés Twitch : aucun appel, liste vide', async () => {
    delete process.env.TWITCH_CLIENT_ID; st.cands = [C('u1', 'thib')]
    const f = twitch([S('thib')])
    expect(await refreshMembersLive(null)).toEqual([])
    expect(f).not.toHaveBeenCalled(); f.mockRestore()
  })
  it('module éteint par l’admin : aucun appel, et la liste publique est vide même si le cache est plein', async () => {
    st.redis.set(CACHE_KEY, JSON.stringify(matchLive([C('u1', 'thib')], [S('thib')]))); st.module = false
    const f = twitch([S('thib')])
    expect(await getMembersLive()).toEqual([])
    await refreshMembersLive(null); expect(f).not.toHaveBeenCalled(); f.mockRestore()
  })
  it('Twitch en panne : on garde la dernière lecture', async () => {
    st.cands = [C('u1', 'thib')]
    st.redis.set(CACHE_KEY, JSON.stringify(matchLive([C('u1', 'thib')], [S('thib')])))
    st.redis.set(tokenCacheKey('id'), 't')
    const f = twitch('panne')
    expect((await refreshMembersLive(null)).map(m => m.user_id)).toEqual(['u1']); f.mockRestore()
  })
})

describe('les routes', () => {
  const app = async () => buildApp(async a => { await a.register(memberRoutes, { prefix: '/api/v1/members' }) })
  it('GET /live : public, la liste en cache', async () => {
    st.redis.set(CACHE_KEY, JSON.stringify(matchLive([C('u1', 'thib')], [S('thib')])))
    const r = await (await app()).inject({ method: 'GET', url: '/api/v1/members/live' })
    expect(r.json().members.map((m: { login: string }) => m.login)).toEqual(['thib'])
  })
  it('activer sans compte Twitch relié : 409, rien n’est enregistré', async () => {
    st.users.lea = { twitch_login: null, live_share: false }
    const r = await (await app()).inject({ method: 'PUT', url: '/api/v1/members/live/me', headers: { authorization: 'Bearer lea' }, payload: { share: true } })
    expect(r.statusCode).toBe(409); expect(r.json().code).toBe('TWITCH_NOT_LINKED'); expect(st.users.lea.live_share).toBe(false)
  })
  it('activer avec un compte relié, puis relire son réglage', async () => {
    st.users.thib = { twitch_login: 'thib', live_share: false }
    const a = await app()
    const r = await a.inject({ method: 'PUT', url: '/api/v1/members/live/me', headers: { authorization: 'Bearer thib' }, payload: { share: true } })
    expect(r.json()).toEqual({ share: true })
    const me = await a.inject({ method: 'GET', url: '/api/v1/members/live/me', headers: { authorization: 'Bearer thib' } })
    expect(me.json()).toEqual({ share: true, linked: true, available: true })
  })
  it.each([[undefined], ['oui'], [1]])('une valeur qui n’est pas vrai/faux (%s) : 400', async (share) => {
    const r = await (await app()).inject({ method: 'PUT', url: '/api/v1/members/live/me', headers: { authorization: 'Bearer lea' }, payload: { share } })
    expect(r.json().code).toBe('LIVE_SHARE_INVALID')
  })
  it('sans être connecté : 401', async () => {
    const r = await (await app()).inject({ method: 'PUT', url: '/api/v1/members/live/me', payload: { share: true } })
    expect(r.statusCode).toBe(401)
  })
})
