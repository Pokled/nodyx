import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { buildApp } from './helpers/buildApp'

// Clés Twitch unifiées + fin du 500. Ce qu'on prouve :
//  - une seule app Twitch suffit : sans les clés du widget, la lecture publique prend celles du Hub ;
//    l'inverse n'existe pas (OAuth et jetons du streamer restent à l'app du Hub) ;
//  - le jeton d'application est rangé par app (un jeton ne sert qu'avec le Client-ID qui l'a obtenu) ;
//  - « Lier mon compte Twitch » sans app du Hub : 409 TWITCH_NOT_CONFIGURED, plus de 500 ;
//    même chose pour la connexion du streamer ; la page du membre sait si la liaison est possible.

const { st } = vi.hoisted(() => ({ st: { redis: new Map<string, string>() } }))
vi.mock('../config/database', () => ({
  db: { query: vi.fn().mockResolvedValue({ rows: [] }) },
  redis: { get: vi.fn(async (k: string) => st.redis.get(k) ?? null), set: vi.fn(async (k: string, v: string) => { st.redis.set(k, v) }), incr: vi.fn().mockResolvedValue(1), expire: vi.fn() },
}))
vi.mock('../middleware/auth', () => ({
  requireAuth: async (req: any, reply: any) => {
    const who = (req.headers.authorization ?? '').replace('Bearer ', '')
    if (!who) return reply.code(401).send({ code: 'UNAUTHORIZED' })
    req.user = { userId: who, username: who }
  },
  optionalAuth: vi.fn(),
}))
vi.mock('../middleware/adminOnly', () => ({
  adminOnly: async (req: any) => { req.user = { userId: 'admin', username: 'admin' } },
  getInstanceCommunityId: vi.fn().mockResolvedValue('c1'),
}))
vi.mock('../services/streamer/streamerHubService', () => ({
  createOAuthState: vi.fn().mockResolvedValue('etat'),
  getProvider: vi.fn(() => ({ buildAuthorizeUrl: ({ state }: { state: string }) => `https://id.twitch.tv/oauth2/authorize?state=${state}` })),
  getViewerLink: vi.fn().mockResolvedValue(null),
  VIEWER_SCOPES: ['user:read:email'], STREAMER_HUB_SCOPES: [],
}))
vi.mock('../services/streamer/audioLibraryService')
vi.mock('../services/streamer/audioPlaylistService')
vi.mock('../services/streamer/audit')
vi.mock('../services/streamer/chatCommandsService')
vi.mock('../services/streamer/chatTimersService')
vi.mock('../services/streamer/deckService')
vi.mock('../services/streamer/eventService')
vi.mock('../services/streamer/eventsubService')
vi.mock('../services/streamer/goalBarState')
vi.mock('../services/streamer/leaderboardState')
vi.mock('../services/streamer/linkedViewersService')
vi.mock('../services/streamer/obsScenesService')
vi.mock('../services/streamer/overlayService')
vi.mock('../services/streamer/soundboardQueueService')
vi.mock('../services/streamer/tickerState')
vi.mock('../services/streamer/tokenService')
vi.mock('../services/streamer/twitchChannelPoints')
vi.mock('../services/streamer/twitchClipExtraction')
vi.mock('../services/streamer/twitchClips')
vi.mock('../services/streamer/twitchEngagement')
vi.mock('../services/streamer/twitchProfile')
vi.mock('../services/streamer/twitchStreamControl')

import { twitchCredentials, twitchHubReady, tokenCacheKey, getAppToken } from '../services/twitch/appToken'
import { streamerAdminPlugin } from '../routes/streamer'

const HUB = { STREAMER_TWITCH_CLIENT_ID: 'hub-id', STREAMER_TWITCH_CLIENT_SECRET: 'hub-secret', STREAMER_OAUTH_REDIRECT_URI: 'https://x.org/api/v1/streamer/twitch/callback' }
const WIDGET = { TWITCH_CLIENT_ID: 'widget-id', TWITCH_CLIENT_SECRET: 'widget-secret' }
const KEYS = [...Object.keys(HUB), ...Object.keys(WIDGET)]
const saved: Record<string, string | undefined> = {}
beforeEach(() => { st.redis.clear(); for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k] } })
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } vi.restoreAllMocks() })

describe('une seule app Twitch suffit', () => {
  it('rien de posé : rien', () => { expect(twitchCredentials({})).toBeNull() })
  it('seulement le Hub : la lecture publique prend le Hub', () => { expect(twitchCredentials(HUB)).toEqual({ clientId: 'hub-id', clientSecret: 'hub-secret', source: 'hub' }) })
  it('seulement le widget : le widget', () => { expect(twitchCredentials(WIDGET)?.source).toBe('widget') })
  it('les deux (nodyx.org) : le widget garde son app, rien ne change', () => { expect(twitchCredentials({ ...HUB, ...WIDGET })?.clientId).toBe('widget-id') })
  it('une paire à moitié posée ne compte pas (on passe à l’autre)', () => {
    expect(twitchCredentials({ TWITCH_CLIENT_ID: 'widget-id', ...HUB })?.source).toBe('hub')
    expect(twitchCredentials({ TWITCH_CLIENT_ID: '  ', TWITCH_CLIENT_SECRET: 's' })).toBeNull()
  })
  it('le Hub n’est prêt pour OAuth qu’avec son adresse de retour ; les clés du widget ne le rendent jamais prêt', () => {
    expect(twitchHubReady(HUB)).toBe(true)
    expect(twitchHubReady({ ...HUB, STREAMER_OAUTH_REDIRECT_URI: '' })).toBe(false)
    expect(twitchHubReady({ ...WIDGET, STREAMER_OAUTH_REDIRECT_URI: HUB.STREAMER_OAUTH_REDIRECT_URI })).toBe(false)
  })
})

describe('le jeton d’application, rangé par app', () => {
  it('deux apps, deux jetons : celui de l’une ne sert jamais à l’autre', async () => {
    let n = 0
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation((async (_u: string, init: { body: URLSearchParams }) =>
      new Response(JSON.stringify({ access_token: `jeton-${init.body.get('client_id')}-${++n}`, expires_in: 3600 }))) as never)
    expect(await getAppToken('widget-id', 's')).toBe('jeton-widget-id-1')
    expect(await getAppToken('hub-id', 's')).toBe('jeton-hub-id-2')
    expect(await getAppToken('widget-id', 's')).toBe('jeton-widget-id-1') // en cache, pas de nouvel appel
    expect(f).toHaveBeenCalledTimes(2)
    expect(tokenCacheKey('a')).not.toBe(tokenCacheKey('b'))
  })
})

describe('plus de 500 quand Twitch n’est pas configuré', () => {
  const app = async () => buildApp(async a => { await a.register(streamerAdminPlugin, { prefix: '/api/v1/streamer' }) })
  it('membre, « Lier mon compte Twitch » sans app du Hub : 409 TWITCH_NOT_CONFIGURED', async () => {
    Object.assign(process.env, WIDGET) // même avec les clés du widget : la liaison OAuth est l'affaire du Hub
    const r = await (await app()).inject({ method: 'GET', url: '/api/v1/streamer/twitch/viewer/auth-init', headers: { authorization: 'Bearer lea' } })
    expect(r.statusCode).toBe(409); expect(r.json().code).toBe('TWITCH_NOT_CONFIGURED')
  })
  it('streamer (admin), connexion sans app du Hub : 409 aussi', async () => {
    const r = await (await app()).inject({ method: 'GET', url: '/api/v1/streamer/twitch/auth-init' })
    expect(r.statusCode).toBe(409); expect(r.json().code).toBe('TWITCH_NOT_CONFIGURED')
  })
  it('avec l’app du Hub : l’adresse Twitch, comme avant', async () => {
    Object.assign(process.env, HUB)
    const r = await (await app()).inject({ method: 'GET', url: '/api/v1/streamer/twitch/viewer/auth-init', headers: { authorization: 'Bearer lea' } })
    expect(r.json()).toMatchObject({ authorizeUrl: expect.stringContaining('id.twitch.tv') }); expect(r.statusCode).toBe(200)
  })
  it('la page du membre sait si la liaison est possible', async () => {
    const a = await app()
    expect((await a.inject({ method: 'GET', url: '/api/v1/streamer/twitch/viewer/me', headers: { authorization: 'Bearer lea' } })).json()).toEqual({ link: null, configured: false })
    Object.assign(process.env, HUB)
    expect((await a.inject({ method: 'GET', url: '/api/v1/streamer/twitch/viewer/me', headers: { authorization: 'Bearer lea' } })).json()).toEqual({ link: null, configured: true })
  })
})
