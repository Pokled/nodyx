// Lien de réinitialisation fabriqué par l'équipe : il ouvre le compte visé.
// Il faut donc être strictement au-dessus de la personne, jamais viser le
// propriétaire ni soi-même, et chaque lien fabriqué est noté au journal.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }))

vi.mock('../config/database', () => ({
  db:    { query: queryMock },
  redis: { setex: vi.fn().mockResolvedValue('OK'), incr: vi.fn().mockResolvedValue(1), expire: vi.fn().mockResolvedValue(1) },
}))
vi.mock('../socket/io', () => ({ io: null }))
vi.mock('../middleware/rateLimit', () => ({ rateLimit: async () => {} }))
vi.mock('../services/emailService', () => ({ isSmtpConfigured: () => false, sendPasswordResetEmail: vi.fn() }))
// adminOnly réel : laisse passer owner et admin. Ici, l'appelant est dans l'en-tête.
vi.mock('../middleware/adminOnly', () => ({
  adminOnly: vi.fn(async (req: any) => { req.user = { userId: String(req.headers['x-actor']), username: 'acteur' } }),
}))

import { buildApp } from './helpers/buildApp'
import adminRoutes from '../routes/admin'

const COMMUNITY = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'
const ID = {
  owner: '00000000-0000-4000-8000-000000000001',
  admin: '00000000-0000-4000-8000-000000000002',
  admin2:'00000000-0000-4000-8000-000000000003',
  mod:   '00000000-0000-4000-8000-000000000004',
  membre:'00000000-0000-4000-8000-000000000005',
}
const ROLE: Record<string, string> = {
  [ID.owner]: 'owner', [ID.admin]: 'admin', [ID.admin2]: 'admin', [ID.mod]: 'moderator', [ID.membre]: 'member',
}

// Base simulée : répond selon la requête, et garde la trace de chaque écriture.
let ecritures: string[] = []
function fausseBase(sql: string, params: unknown[] = []) {
  const s = sql.replace(/\s+/g, ' ')
  if (/FROM communities/.test(s)) return { rows: [{ id: COMMUNITY }], rowCount: 1 }
  if (/INSERT INTO password_resets/.test(s)) { ecritures.push('password_resets'); return { rows: [], rowCount: 1 } }
  if (/DELETE FROM password_resets/.test(s)) return { rows: [], rowCount: 0 }
  if (/INSERT INTO admin_audit_log/.test(s)) { ecritures.push('journal:' + params[2]); return { rows: [], rowCount: 1 } }
  if (/SELECT username FROM users WHERE id/.test(s)) return { rows: [{ username: 'acteur' }], rowCount: 1 }
  if (/FROM community_members WHERE community_id = \$1 AND user_id = \$2/.test(s)) {
    const r = ROLE[params[1] as string]; return { rows: r ? [{ role: r }] : [], rowCount: r ? 1 : 0 }
  }
  if (/FROM users/.test(s)) {
    const id = params.find(p => typeof p === 'string' && p in ROLE) as string | undefined
    if (!id) return { rows: [], rowCount: 0 }
    return { rows: [{ id, username: 'cible-' + ROLE[id], email: 'cible@example.test', locale: 'fr', role: ROLE[id] }], rowCount: 1 }
  }
  return { rows: [], rowCount: 0 }
}

let app: Awaited<ReturnType<typeof buildApp>>
beforeEach(async () => {
  ecritures = []
  queryMock.mockReset()
  queryMock.mockImplementation(async (sql: string, params?: unknown[]) => fausseBase(sql, params))
  app ??= await buildApp(a => a.register(adminRoutes, { prefix: '/api/v1/admin' }))
})

const lien = (acteur: string, cible: string) =>
  app.inject({ method: 'POST', url: `/api/v1/admin/members/${cible}/reset-link`, headers: { 'x-actor': acteur } })

describe('POST /admin/members/:userId/reset-link — rang', () => {
  it('un admin ne peut pas fabriquer de lien pour le propriétaire', async () => {
    const r = await lien(ID.admin, ID.owner)
    expect(r.statusCode).toBe(403)
    expect(r.json().code).toBe('RANK_TOO_LOW')
    expect(r.json().reset_url).toBeUndefined()
    expect(ecritures).not.toContain('password_resets')
  })

  it('un admin ne peut pas fabriquer de lien pour un autre admin', async () => {
    const r = await lien(ID.admin, ID.admin2)
    expect(r.statusCode).toBe(403)
    expect(ecritures).not.toContain('password_resets')
  })

  it('personne ne vise son propre compte (le propriétaire non plus)', async () => {
    const r = await lien(ID.owner, ID.owner)
    expect(r.statusCode).toBe(403)
    expect(ecritures).not.toContain('password_resets')
  })

  it('un admin peut le faire pour un modérateur ou un membre, et c\'est noté au journal', async () => {
    for (const cible of [ID.mod, ID.membre]) {
      ecritures = []
      const r = await lien(ID.admin, cible)
      expect(r.statusCode).toBe(200)
      expect(r.json().reset_url).toMatch(/\/reset-password\/[0-9a-f]{64}$/)
      expect(ecritures).toEqual(['password_resets', 'journal:reset_link'])
    }
  })

  it('le propriétaire peut le faire pour un admin', async () => {
    const r = await lien(ID.owner, ID.admin)
    expect(r.statusCode).toBe(200)
    expect(ecritures).toContain('journal:reset_link')
  })

  it('identifiant malformé → 400, rien d\'écrit', async () => {
    const r = await lien(ID.admin, 'pas-un-uuid')
    expect(r.statusCode).toBe(400)
    expect(ecritures).toEqual([])
  })

  it('la recherche exclut les comptes système et les comptes effacés', async () => {
    await lien(ID.admin, ID.membre)
    const sql = queryMock.mock.calls.map(c => String(c[0]).replace(/\s+/g, ' ')).find(s => /FROM users u/.test(s)) ?? ''
    expect(sql).toMatch(/is_system = false/)
    expect(sql).toMatch(/deleted_at IS NULL/)
  })
})
