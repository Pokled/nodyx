/**
 * Lot B1b : le membre banni peut effacer son compte (D8), et un compte avec Signet peut
 * « garder son compte » (le jeton de retour passe par l'attente Signet, jamais une session).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { generateSecret, generate } from 'otplib'
import { buildApp } from './helpers/buildApp'

const U = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
let user: { id: string; username: string; email: string; password: string; is_system: boolean; email_verified: boolean; totp_enabled: boolean; totp_secret: string | null }
let banni: boolean
let fermeture: { scheduled_for: string } | null
let defi: { session_token: string | null }
let kv: Map<string, unknown>

vi.mock('../config/database', () => ({
  db: {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM community_bans WHERE user_id = $1 AND (expires_at')) return { rows: banni ? [{ x: 1 }] : [] }
      if (sql.includes('deletion_requested_at + make_interval')) return { rows: fermeture ? [{ scheduled_for: fermeture.scheduled_for }] : [] }
      if (sql.includes('SELECT totp_enabled, totp_secret FROM users')) return { rows: [{ totp_enabled: user.totp_enabled, totp_secret: user.totp_secret }] }
      if (sql.includes('SELECT username FROM users WHERE id')) return { rows: [{ username: user.username }] }
      if (sql.includes('SELECT id, status, session_token, expires_at, poll_nonce')) return { rows: [{ id: 'd1', status: 'approved', session_token: defi.session_token, expires_at: new Date(Date.now() + 60000), poll_nonce: 'n1' }] }
      if (sql.includes('SET session_token = NULL')) { const t = defi.session_token; defi.session_token = null; return { rows: t ? [{ session_token: t }] : [] } }
      if (sql.includes('COALESCE(c.user_id, d.user_id)')) return { rows: [{ user_id: U }] }
      return { rows: [], rowCount: 0 }
    }),
  },
  redis: {
    get:      vi.fn(async (k: string) => (kv.get(k) as string) ?? null),
    set:      vi.fn(async (k: string, v: string) => { kv.set(k, v); return 'OK' }),
    setex:    vi.fn(async () => 'OK'),
    del:      vi.fn(async (...ks: string[]) => { let n = 0; for (const k of ks) if (kv.delete(k)) n++; return n }),
    exists:   vi.fn(async (k: string) => (k === `banned:${U}` ? (banni ? 1 : 0) : kv.has(k) ? 1 : 0)),
    incr:     vi.fn(async () => 1),
    expire:   vi.fn(async () => 1),
    ttl:      vi.fn(async () => 60),
    sadd:     vi.fn(async () => 1),
    smembers: vi.fn(async () => []),
  },
}))
vi.mock('../models/user', async (orig) => {
  const vrai = await orig<typeof import('../models/user')>()
  return { ...vrai, findByEmail: vi.fn(async () => user) }
})
const fermer = vi.fn(async () => ({ scheduled_for: '2026-12-09T12:00:00.000Z' }))
const rendre = vi.fn(async () => true)
vi.mock('../services/accountClosure', async (orig) => {
  const vrai = await orig<typeof import('../services/accountClosure')>()
  // closingOf reste le VRAI (bannedExtras l'appelle de l'intérieur du module) ; la base simulée lui répond
  return { ...vrai, closeAccount: (id: string) => fermer(id), restoreAccount: (id: string) => rendre(id) }
})

import * as UserModel from '../models/user'
import authRoutes from '../routes/auth'
import authenticatorRoutes from '../routes/authenticator'

const app = () => buildApp(a => a.register(authRoutes, { prefix: '/api/v1/auth' }))
const connexion = async (password: string) => (await app()).inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: user.email, password } })

beforeEach(async () => {
  user = { id: U, username: 'lea', email: 'lea@exemple.invalid', password: await UserModel.hashPassword('mon-mdp-1234'), is_system: false, email_verified: true, totp_enabled: false, totp_secret: null }
  banni = true; fermeture = null; defi = { session_token: null }; kv = new Map(); fermer.mockClear(); rendre.mockClear()
})

describe('membre banni (D8)', () => {
  it('bon mot de passe : BANNED, avec un jeton d\'effacement ; jamais de session', async () => {
    const res = await connexion('mon-mdp-1234')
    expect(res.statusCode).toBe(403)
    expect(res.json().code).toBe('BANNED')
    expect(res.json().erase_token).toMatch(/^[0-9a-f]{64}$/)
    expect(res.json().token).toBeUndefined()
  })
  it('mauvais mot de passe : aucun jeton', async () => {
    const res = await connexion('pas-le-bon')
    expect(res.json().code).toBe('INVALID_CREDENTIALS')
    expect(res.json().erase_token).toBeUndefined()
  })
  it('déjà en fermeture : BANNED avec la date et de quoi annuler', async () => {
    fermeture = { scheduled_for: '2026-12-09T12:00:00.000Z' }
    const j = (await connexion('mon-mdp-1234')).json()
    expect(j).toMatchObject({ code: 'BANNED', closing: true, scheduled_for: '2026-12-09T12:00:00.000Z' })
    expect(j.restore_token).toMatch(/^[0-9a-f]{64}$/)
    expect(j.erase_token).toBeUndefined()
  })
  it('effacer : le jeton ferme le compte, une seule fois', async () => {
    const erase_token = (await connexion('mon-mdp-1234')).json().erase_token
    const a = await app()
    expect((await a.inject({ method: 'POST', url: '/api/v1/auth/close-banned', payload: { erase_token } })).json()).toEqual({ ok: true, scheduled_for: '2026-12-09T12:00:00.000Z' })
    expect(fermer).toHaveBeenCalledWith(U)
    expect((await a.inject({ method: 'POST', url: '/api/v1/auth/close-banned', payload: { erase_token } })).json().code).toBe('INVALID_TOKEN')
    expect(fermer).toHaveBeenCalledTimes(1)
  })
  it('2FA : une faute dans le code ne fait PAS perdre le jeton ; le bon code ferme', async () => {
    user.totp_secret = generateSecret(); user.totp_enabled = true
    const erase_token = (await connexion('mon-mdp-1234')).json().erase_token
    const a = await app()
    expect((await a.inject({ method: 'POST', url: '/api/v1/auth/close-banned', payload: { erase_token, totp_code: '000000' } })).json().code).toBe('INVALID_TOTP')
    expect((await a.inject({ method: 'POST', url: '/api/v1/auth/close-banned', payload: { erase_token } })).json().code).toBe('TOTP_REQUIRED')
    const ok = await a.inject({ method: 'POST', url: '/api/v1/auth/close-banned', payload: { erase_token, totp_code: await generate({ secret: user.totp_secret! }) } })
    expect(ok.statusCode).toBe(200)
    expect(fermer).toHaveBeenCalledTimes(1)
  })
  it('un compte qui n\'est (plus) pas banni ne passe pas par là', async () => {
    const erase_token = (await connexion('mon-mdp-1234')).json().erase_token
    banni = false
    const res = await (await app()).inject({ method: 'POST', url: '/api/v1/auth/close-banned', payload: { erase_token } })
    expect(res.json().code).toBe('NOT_BANNED')
    expect(fermer).not.toHaveBeenCalled()
  })
  it('annuler l\'effacement : le compte revient, mais PAS de session (toujours banni)', async () => {
    fermeture = { scheduled_for: '2026-12-09T12:00:00.000Z' }
    const restore_token = (await connexion('mon-mdp-1234')).json().restore_token
    const res = await (await app()).inject({ method: 'POST', url: '/api/v1/auth/restore-account', payload: { restore_token } })
    expect(res.json()).toEqual({ ok: true, banned: true })
    expect(rendre).toHaveBeenCalledWith(U)
    expect([...kv.keys()].some(k => k.startsWith('session:'))).toBe(false)
  })
})

describe('compte avec Signet, en fermeture', () => {
  const attendre = async () => (await buildApp(a => a.register(authenticatorRoutes, { prefix: '/api/auth' }))).inject({ method: 'GET', url: '/api/auth/challenges/status/11111111-1111-4111-8111-111111111111?nonce=n1' })
  it('l\'attente rend « closing », la date et le jeton de retour, JAMAIS un jeton de session', async () => {
    fermeture = { scheduled_for: '2026-12-09T12:00:00.000Z' }
    defi.session_token = 'closing:' + 'b'.repeat(64)
    const j = (await attendre()).json()
    expect(j).toEqual({ status: 'closing', restore_token: 'b'.repeat(64), scheduled_for: '2026-12-09T12:00:00.000Z' })
    expect(j.token).toBeUndefined()
  })
  it('compte normal : l\'attente rend le jeton de session comme avant', async () => {
    defi.session_token = 'jeton-de-session'
    expect((await attendre()).json()).toEqual({ status: 'approved', token: 'jeton-de-session' })
  })
})
