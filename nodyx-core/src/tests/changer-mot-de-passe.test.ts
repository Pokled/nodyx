/**
 * Changer son mot de passe une fois connecté (CDC compte, lot A).
 *
 * Constat du 02/12/2026 : impossible jusque-là ; seul « mot de passe oublié » existait,
 * par e-mail, donc JAMAIS possible sur une instance sans SMTP.
 *
 * Vrai argon2, vrai code TOTP (otplib) ; seules la base et Redis sont simulées, en
 * mémoire, pour lire l'état APRÈS chaque appel (hash, sessions, liens de réinitialisation).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import jwt from 'jsonwebtoken'
import { generateSecret, generate } from 'otplib'
import { buildApp } from './helpers/buildApp'

// ── Base et Redis en mémoire ─────────────────────────────────────────────────
const U = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
let user: { password: string; email: string; username: string; locale: string | null; is_system: boolean; totp_enabled: boolean; totp_secret: string | null }
let resets: { user_id: string; used_at: Date | null }[]
let kv: Map<string, unknown>

vi.mock('../config/database', () => ({
  db: {
    query: vi.fn(async (sql: string, p: unknown[] = []) => {
      if (sql.includes('SELECT password, email, username, locale, is_system FROM users')) return { rows: p[0] === U ? [user] : [] }
      if (sql.includes('SELECT totp_enabled, totp_secret FROM users')) return { rows: [{ totp_enabled: user.totp_enabled, totp_secret: user.totp_secret }] }
      if (sql.startsWith('UPDATE users SET password')) { user.password = p[0] as string; return { rows: [], rowCount: 1 } }
      if (sql.includes('UPDATE password_resets') && sql.includes('token_hash')) return { rows: [{ user_id: U }] }
      if (sql.startsWith('UPDATE password_resets SET used_at')) { for (const r of resets) if (r.user_id === p[0] && !r.used_at) r.used_at = new Date(); return { rows: [] } }
      return { rows: [], rowCount: 0 }
    }),
  },
  redis: {
    exists:   vi.fn(async (k: string) => (kv.has(k) ? 1 : 0)),
    incr:     vi.fn(async (k: string) => { const n = ((kv.get(k) as number) ?? 0) + 1; kv.set(k, n); return n }),
    expire:   vi.fn(async () => 1),
    setex:    vi.fn(async () => 'OK'),
    del:      vi.fn(async (...ks: string[]) => { let n = 0; for (const k of ks) if (kv.delete(k)) n++; return n }),
    smembers: vi.fn(async (k: string) => [...((kv.get(k) as Set<string>) ?? [])]),
    srem:     vi.fn(async (k: string, ...m: string[]) => { const s = kv.get(k) as Set<string> | undefined; m.forEach(x => s?.delete(x)); return m.length }),
    sadd:     vi.fn(async () => 1),
  },
}))
// Connexions en direct : une par appareil, chacune ouverte avec son jeton
let prises: { jeton: string; coupee: boolean; recu: string[] }[]
vi.mock('../socket/io', () => ({
  get io() {
    return { in: () => ({ fetchSockets: async () => prises.map(p => ({
      handshake: { auth: { token: p.jeton } },
      emit: (ev: string) => p.recu.push(ev),
      disconnect: () => { p.coupee = true },
    })) }) }
  },
}))
const envoi = vi.fn(async () => {})
vi.mock('../services/emailService', () => ({
  isSmtpConfigured: () => true,
  sendPasswordResetEmail: vi.fn(), sendVerificationEmail: vi.fn(),
  sendPasswordChangedEmail: (o: unknown) => envoi(o),
}))

import * as UserModel from '../models/user'
import authRoutes from '../routes/auth'

const ICI = 'jeton-de-cette-session', AILLEURS = ['jeton-telephone', 'jeton-autre-pc']
const tok = (t: string) => jwt.sign({ userId: U, username: 'lea', sid: t }, process.env.JWT_SECRET!, { expiresIn: '1h' })
let jetons: Record<string, string>

beforeEach(async () => {
  user = { password: await UserModel.hashPassword('ancien-mdp-123'), email: 'lea@exemple.invalid', username: 'lea', locale: 'fr', is_system: false, totp_enabled: false, totp_secret: null }
  resets = [{ user_id: U, used_at: null }]
  kv = new Map(); envoi.mockClear()
  jetons = Object.fromEntries([ICI, ...AILLEURS].map(t => [t, tok(t)]))
  for (const j of Object.values(jetons)) kv.set(`session:${j}`, '1')
  prises = Object.values(jetons).map(j => ({ jeton: j, coupee: false, recu: [] }))
  kv.set(`user_sessions:${U}`, new Set(Object.values(jetons)))
})

async function changer(body: Record<string, unknown>, jeton = jetons[ICI]) {
  const app = await buildApp(a => a.register(authRoutes, { prefix: '/api/v1/auth' }))
  return app.inject({ method: 'POST', url: '/api/v1/auth/change-password', headers: { authorization: `Bearer ${jeton}` }, payload: body })
}

describe('changer son mot de passe, connecté', () => {
  it('change le mot de passe, coupe les AUTRES appareils, garde celui-ci, prévient par e-mail', async () => {
    const res = await changer({ current_password: 'ancien-mdp-123', new_password: 'nouveau-mdp-456' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, signed_out: 2 })
    expect(await UserModel.verifyPassword('nouveau-mdp-456', user.password)).toBe(true)
    expect(await UserModel.verifyPassword('ancien-mdp-123', user.password)).toBe(false)
    expect(kv.has(`session:${jetons[ICI]}`)).toBe(true)
    for (const t of AILLEURS) expect(kv.has(`session:${jetons[t]}`)).toBe(false)
    expect([...(kv.get(`user_sessions:${U}`) as Set<string>)]).toEqual([jetons[ICI]])
    expect(resets.every(r => r.used_at)).toBe(true)   // un vieux lien « oublié » ne peut plus écraser le nouveau
    expect(envoi).toHaveBeenCalledWith(expect.objectContaining({ to: 'lea@exemple.invalid', username: 'lea', locale: 'fr' }))
  })

  it('ferme aussi les connexions EN DIRECT des autres appareils (le chat ne leur arrive plus), garde celle-ci', async () => {
    await changer({ current_password: 'ancien-mdp-123', new_password: 'nouveau-mdp-456' })
    const ici = prises.find(p => p.jeton === jetons[ICI])!
    expect(ici.coupee).toBe(false)
    for (const t of AILLEURS) {
      const p = prises.find(x => x.jeton === jetons[t])!
      expect(p.coupee).toBe(true)
      expect(p.recu).toContain('session:revoked')
    }
  })

  it('« mot de passe oublié » ferme TOUTES les connexions en direct (même trou)', async () => {
    const app = await buildApp(a => a.register(authRoutes, { prefix: '/api/v1/auth' }))
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/reset-password/jeton-du-lien', payload: { password: 'nouveau-mdp-456' } })
    expect(res.statusCode).toBe(200)
    expect(prises.every(p => p.coupee)).toBe(true)
  })

  it('case décochée : les autres appareils restent connectés', async () => {
    const res = await changer({ current_password: 'ancien-mdp-123', new_password: 'nouveau-mdp-456', logout_others: false })
    expect(res.json()).toEqual({ ok: true, signed_out: 0 })
    for (const t of AILLEURS) expect(kv.has(`session:${jetons[t]}`)).toBe(true)
    expect(prises.some(p => p.coupee)).toBe(false)
  })

  it('mauvais mot de passe actuel : refusé, rien ne change', async () => {
    const avant = user.password
    const res = await changer({ current_password: 'pas-le-bon', new_password: 'nouveau-mdp-456' })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('WRONG_CURRENT_PASSWORD')
    expect(user.password).toBe(avant)
    expect(kv.has(`session:${jetons[AILLEURS[0]]}`)).toBe(true)
    expect(envoi).not.toHaveBeenCalled()
  })

  it('identique à l\'actuel : refusé', async () => {
    const res = await changer({ current_password: 'ancien-mdp-123', new_password: 'ancien-mdp-123' })
    expect(res.json().code).toBe('SAME_PASSWORD')
  })

  it('trop court (moins de 8) : refusé', async () => {
    const res = await changer({ current_password: 'ancien-mdp-123', new_password: 'court' })
    expect(res.statusCode).toBe(400)
  })

  it('2FA activée : code exigé, faux code refusé, bon code accepté', async () => {
    user.totp_secret = generateSecret(); user.totp_enabled = true
    expect((await changer({ current_password: 'ancien-mdp-123', new_password: 'nouveau-mdp-456' })).json().code).toBe('TOTP_REQUIRED')
    expect((await changer({ current_password: 'ancien-mdp-123', new_password: 'nouveau-mdp-456', totp_code: '000000' })).json().code).toBe('INVALID_TOTP')
    const code = await generate({ secret: user.totp_secret })
    const ok = await changer({ current_password: 'ancien-mdp-123', new_password: 'nouveau-mdp-456', totp_code: code })
    expect(ok.statusCode).toBe(200)
    expect(await UserModel.verifyPassword('nouveau-mdp-456', user.password)).toBe(true)
  })

  it('sans session : 401', async () => {
    const app = await buildApp(a => a.register(authRoutes, { prefix: '/api/v1/auth' }))
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/change-password', payload: { current_password: 'ancien-mdp-123', new_password: 'nouveau-mdp-456' } })
    expect(res.statusCode).toBe(401)
  })

  it('au 6e essai en 15 minutes : bloqué, même avec le bon mot de passe', async () => {
    for (let i = 0; i < 5; i++) await changer({ current_password: 'faux-' + i, new_password: 'nouveau-mdp-456' })
    const res = await changer({ current_password: 'ancien-mdp-123', new_password: 'nouveau-mdp-456' })
    expect(res.statusCode).toBe(429)
    expect(res.json().code).toBe('RATE_LIMITED')
    expect(await UserModel.verifyPassword('ancien-mdp-123', user.password)).toBe(true)
  })

  it('un compte technique (is_system) ne peut pas', async () => {
    user.is_system = true
    expect((await changer({ current_password: 'ancien-mdp-123', new_password: 'nouveau-mdp-456' })).statusCode).toBe(403)
  })
})
