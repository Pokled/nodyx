/**
 * Fermer son compte, et changer d'avis (CDC « Mon compte », lot B, étapes B1 à B3).
 *
 * Les routes, avec un vrai argon2 et un vrai code TOTP. Le service de fermeture est simulé
 * ici (ses requêtes SQL sont prouvées contre un vrai PostgreSQL sur le banc jetable) ;
 * le jeton de retour, lui, est le vrai (Redis en mémoire).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import jwt from 'jsonwebtoken'
import { generateSecret, generate } from 'otplib'
import { buildApp } from './helpers/buildApp'

const U = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
let user: { id: string; username: string; email: string; password: string; is_system: boolean; email_verified: boolean; totp_enabled: boolean; totp_secret: string | null }
let proprietaire: boolean
let fermeture: { scheduled_for: string } | null
let kv: Map<string, unknown>

vi.mock('../config/database', () => ({
  db: {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('SELECT password, is_system FROM users')) return { rows: [user] }
      if (sql.includes('FROM communities WHERE owner_id')) return { rows: proprietaire ? [{ '?column?': 1 }] : [] }
      if (sql.includes('SELECT totp_enabled, totp_secret FROM users')) return { rows: [{ totp_enabled: user.totp_enabled, totp_secret: user.totp_secret }] }
      if (sql.includes('SELECT username FROM users WHERE id')) return { rows: [{ username: user.username }] }
      return { rows: [], rowCount: 0 }  // bans, appareils Signet, etc. : aucun
    }),
  },
  redis: {
    get:      vi.fn(async (k: string) => (kv.get(k) as string) ?? null),
    set:      vi.fn(async (k: string, v: string) => { kv.set(k, v); return 'OK' }),
    setex:    vi.fn(async () => 'OK'),
    del:      vi.fn(async (...ks: string[]) => { let n = 0; for (const k of ks) if (kv.delete(k)) n++; return n }),
    exists:   vi.fn(async (k: string) => (kv.has(k) ? 1 : 0)),
    incr:     vi.fn(async (k: string) => { const n = ((kv.get(k) as number) ?? 0) + 1; kv.set(k, n); return n }),
    expire:   vi.fn(async () => 1),
    ttl:      vi.fn(async () => 60),
    sadd:     vi.fn(async (k: string, m: string) => { const s = (kv.get(k) as Set<string>) ?? new Set(); s.add(m); kv.set(k, s); return 1 }),
    smembers: vi.fn(async (k: string) => [...((kv.get(k) as Set<string>) ?? [])]),
    srem:     vi.fn(async () => 1),
  },
}))
vi.mock('../models/user', async (orig) => {
  const vrai = await orig<typeof import('../models/user')>()
  return { ...vrai, findByEmail: vi.fn(async () => user), findByUsername: vi.fn(async () => null) }
})
const fermer = vi.fn(async () => ({ scheduled_for: '2026-12-09T12:00:00.000Z' }))
const rendre = vi.fn(async () => true)
vi.mock('../services/accountClosure', async (orig) => {
  const vrai = await orig<typeof import('../services/accountClosure')>()
  return { ...vrai, closingOf: vi.fn(async () => fermeture), closeAccount: (id: string) => fermer(id), restoreAccount: (id: string) => rendre(id) }
})

import * as UserModel from '../models/user'
import authRoutes from '../routes/auth'
import totpRoutes from '../routes/totp'

const jeton = () => jwt.sign({ userId: U, username: 'lea' }, process.env.JWT_SECRET!, { expiresIn: '1h' })
const appAuth = () => buildApp(a => a.register(authRoutes, { prefix: '/api/v1/auth' }))

beforeEach(async () => {
  user = { id: U, username: 'lea', email: 'lea@exemple.invalid', password: await UserModel.hashPassword('mon-mdp-1234'), is_system: false, email_verified: true, totp_enabled: false, totp_secret: null }
  proprietaire = false; fermeture = null; kv = new Map(); fermer.mockClear(); rendre.mockClear()
})

async function fermerCompte(body: Record<string, unknown>) {
  const t = jeton(); kv.set(`session:${t}`, U)
  return (await appAuth()).inject({ method: 'POST', url: '/api/v1/auth/close-account', headers: { authorization: `Bearer ${t}` }, payload: body })
}

describe('fermer son compte', () => {
  it('bon mot de passe : fermé, date d\'effacement rendue', async () => {
    const res = await fermerCompte({ password: 'mon-mdp-1234' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, scheduled_for: '2026-12-09T12:00:00.000Z' })
    expect(fermer).toHaveBeenCalledWith(U)
  })
  it('mauvais mot de passe : refusé, rien ne se ferme', async () => {
    const res = await fermerCompte({ password: 'pas-le-bon' })
    expect(res.json().code).toBe('WRONG_CURRENT_PASSWORD')
    expect(fermer).not.toHaveBeenCalled()
  })
  it('la propriétaire ne peut pas partir sans transfert (B5)', async () => {
    proprietaire = true
    const res = await fermerCompte({ password: 'mon-mdp-1234' })
    expect(res.statusCode).toBe(409)
    expect(res.json().code).toBe('OWNER_MUST_TRANSFER')
    expect(fermer).not.toHaveBeenCalled()
  })
  it('2FA activée : code exigé, faux refusé, bon accepté (D6)', async () => {
    user.totp_secret = generateSecret(); user.totp_enabled = true
    expect((await fermerCompte({ password: 'mon-mdp-1234' })).json().code).toBe('TOTP_REQUIRED')
    expect((await fermerCompte({ password: 'mon-mdp-1234', totp_code: '000000' })).json().code).toBe('INVALID_TOTP')
    expect(fermer).not.toHaveBeenCalled()
    expect((await fermerCompte({ password: 'mon-mdp-1234', totp_code: await generate({ secret: user.totp_secret }) })).statusCode).toBe(200)
  })
  it('sans session : 401', async () => {
    const res = await (await appAuth()).inject({ method: 'POST', url: '/api/v1/auth/close-account', payload: { password: 'mon-mdp-1234' } })
    expect(res.statusCode).toBe(401)
  })
})

describe('se reconnecter pendant les 7 jours', () => {
  it('connexion d\'un compte fermé : PAS de session, la date et un jeton de retour', async () => {
    fermeture = { scheduled_for: '2026-12-09T12:00:00.000Z' }
    const res = await (await appAuth()).inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: user.email, password: 'mon-mdp-1234' } })
    expect(res.statusCode).toBe(409)
    const j = res.json()
    expect(j.code).toBe('ACCOUNT_CLOSING')
    expect(j.scheduled_for).toBe('2026-12-09T12:00:00.000Z')
    expect(j.restore_token).toMatch(/^[0-9a-f]{64}$/)
    expect(j.token).toBeUndefined()
    expect([...kv.keys()].some(k => k.startsWith('session:'))).toBe(false)
  })

  it('compte fermé avec 2FA : le jeton de retour n\'arrive qu\'APRÈS le bon code, sans session', async () => {
    fermeture = { scheduled_for: '2026-12-09T12:00:00.000Z' }
    user.totp_secret = generateSecret(); user.totp_enabled = true
    const t = jeton(); kv.set('totp_pending:attente-1', JSON.stringify({ userId: U, token: t }))
    const app = await buildApp(a => a.register(totpRoutes, { prefix: '/api/v1/auth/totp' }))
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/totp/validate', payload: { totp_pending: 'attente-1', code: await generate({ secret: user.totp_secret! }) } })
    expect(res.statusCode).toBe(409)
    expect(res.json().code).toBe('ACCOUNT_CLOSING')
    expect(kv.has(`session:${t}`)).toBe(false)
  })

  it('« Garder mon compte » : le compte revient, une session s\'ouvre ; le jeton ne sert qu\'une fois', async () => {
    fermeture = { scheduled_for: '2026-12-09T12:00:00.000Z' }
    const login = await (await appAuth()).inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: user.email, password: 'mon-mdp-1234' } })
    const restore_token = login.json().restore_token
    const app = await appAuth()
    const ok = await app.inject({ method: 'POST', url: '/api/v1/auth/restore-account', payload: { restore_token } })
    expect(ok.statusCode).toBe(200)
    expect(rendre).toHaveBeenCalledWith(U)
    const tok = ok.json().token
    expect(kv.get(`session:${tok}`)).toBe(U)
    const encore = await app.inject({ method: 'POST', url: '/api/v1/auth/restore-account', payload: { restore_token } })
    expect(encore.statusCode).toBe(400)
    expect(encore.json().code).toBe('INVALID_TOKEN')
    expect(rendre).toHaveBeenCalledTimes(1)
  })

  it('un jeton inventé ne rend rien', async () => {
    const res = await (await appAuth()).inject({ method: 'POST', url: '/api/v1/auth/restore-account', payload: { restore_token: 'a'.repeat(64) } })
    expect(res.json().code).toBe('INVALID_TOKEN')
    expect(rendre).not.toHaveBeenCalled()
  })

  it('compte non fermé : la connexion est normale', async () => {
    const res = await (await appAuth()).inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: user.email, password: 'mon-mdp-1234' } })
    expect(res.statusCode).toBe(200)
    expect(res.json().token).toBeTruthy()
  })
})
