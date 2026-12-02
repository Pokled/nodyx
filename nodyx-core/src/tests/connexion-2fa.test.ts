/**
 * Connexion avec 2FA : la validation du code doit OUVRIR la session.
 *
 * Constat du 02/12/2026 (banc jetable) : /auth/totp/validate rendait un jeton sans créer
 * `session:<jeton>` ; requireAuth répondait 401 juste après. Avec le champ du code bloqué
 * côté page (pattern « [0-9]6 »), la connexion 2FA était impossible. Vrai code TOTP (otplib).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import jwt from 'jsonwebtoken'
import { generateSecret, generate } from 'otplib'
import { buildApp } from './helpers/buildApp'

const U = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
let secret: string
let kv: Map<string, unknown>

vi.mock('../config/database', () => ({
  db: { query: vi.fn(async (sql: string) => sql.includes('SELECT totp_enabled, totp_secret FROM users') ? { rows: [{ totp_enabled: true, totp_secret: secret }] } : { rows: [] }) },
  redis: {
    get:    vi.fn(async (k: string) => (kv.get(k) as string) ?? null),
    set:    vi.fn(async (k: string, v: string) => { kv.set(k, v); return 'OK' }),
    del:    vi.fn(async (...ks: string[]) => { ks.forEach(k => kv.delete(k)); return ks.length }),
    sadd:   vi.fn(async (k: string, m: string) => { const s = (kv.get(k) as Set<string>) ?? new Set(); s.add(m); kv.set(k, s); return 1 }),
    expire: vi.fn(async () => 1),
    incr:   vi.fn(async () => 1),
    exists: vi.fn(async (k: string) => (kv.has(k) ? 1 : 0)),
    setex:  vi.fn(async () => 'OK'),
  },
}))

import totpRoutes from '../routes/totp'

const jeton = () => jwt.sign({ userId: U, username: 'cyd' }, process.env.JWT_SECRET!, { expiresIn: '1h' })

beforeEach(() => { secret = generateSecret(); kv = new Map() })

async function valider(code: string) {
  const token = jeton()
  kv.set('totp_pending:attente-1', JSON.stringify({ userId: U, token }))
  const app = await buildApp(a => a.register(totpRoutes, { prefix: '/api/v1/auth/totp' }))
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/totp/validate', payload: { totp_pending: 'attente-1', code } })
  return { res, token }
}

describe('connexion avec 2FA', () => {
  it('bon code : le jeton rendu a une session ouverte (requireAuth l\'acceptera)', async () => {
    const { res, token } = await valider(await generate({ secret }))
    expect(res.statusCode).toBe(200)
    expect(res.json().token).toBe(token)
    expect(kv.get(`session:${token}`)).toBe(U)
    expect([...(kv.get(`user_sessions:${U}`) as Set<string>)]).toEqual([token])
    expect(kv.has('totp_pending:attente-1')).toBe(false)
  })

  it('mauvais code : aucune session ouverte', async () => {
    const { res, token } = await valider('000000')
    expect(res.statusCode).toBe(401)
    expect(kv.has(`session:${token}`)).toBe(false)
  })
})
