/**
 * Jour 7 : l'effacement en « pierre tombale » (CDC compte, B4).
 * La base est simulée et ENREGISTRE chaque requête : on vérifie ce qui part, ce qui reste,
 * et qu'aucun contenu (forum, chat, messages privés) n'est jamais supprimé. Les requêtes
 * elles-mêmes sont exécutées contre un vrai PostgreSQL sur le banc jetable.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const U = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
let du: boolean
let sqls: { sql: string; p: unknown[] }[]
const client = {
  query: vi.fn(async (sql: string, p: unknown[] = []) => {
    sqls.push({ sql, p })
    if (sql.includes('FOR UPDATE')) return { rows: du ? [{ id: U }] : [] }
    if (sql.includes('SELECT avatar_url, banner_url')) return { rows: [{ avatar_url: 'https://instance.example/uploads/avatars/11111111-2222-4333-8444-555555555555.png', banner_url: 'https://ailleurs.example/x.png' }] }
    if (sql.includes('SELECT avatar FROM users')) return { rows: [{ avatar: null }] }
    return { rows: [], rowCount: 0 }
  }),
  release: vi.fn(),
}
vi.mock('../config/database', () => ({
  db: { connect: vi.fn(async () => client), query: vi.fn(async () => ({ rows: [{ id: U }] })) },
  redis: { smembers: vi.fn(async () => []), del: vi.fn(async () => 1) },
}))
const effaces: string[] = []
vi.mock('fs/promises', () => ({ default: { unlink: vi.fn(async (f: string) => { effaces.push(f) }) } }))

import { eraseAccount } from '../services/accountClosure'

beforeEach(() => { du = true; sqls = []; effaces.length = 0 })

describe('effacement du jour 7', () => {
  it('vide le compte : pseudo de pierre tombale, e-mail neutre, plus de mot de passe utilisable', async () => {
    expect(await eraseAccount(U)).toBe(true)
    const maj = sqls.find(s => s.sql.includes('UPDATE users SET') && s.sql.includes('deleted_at = NOW()'))!
    expect(maj.p[1]).toMatch(/^membre-parti-[0-9a-f]{8}$/)
    expect(maj.p[2]).toBe(`${U}@efface.invalid`)
    expect(String(maj.p[3])).toMatch(/^\$argon2id\$/)
    for (const champ of ['avatar = NULL', 'bio = NULL', 'totp_secret = NULL', 'registration_ip = NULL', 'last_seen_ip = NULL', 'twitch_id = NULL'])
      expect(maj.sql).toContain(champ)
    expect(maj.sql).not.toContain('public_key')   // gardée : l'autre relit ses messages privés chiffrés
    expect(sqls.at(-1)!.sql).toBe('COMMIT')
  })

  it('supprime le personnel (profil, créations D5, notifications, sauvegarde de clé, appareils…)', async () => {
    await eraseAccount(U)
    const supprime = sqls.filter(s => s.sql.startsWith('DELETE FROM')).map(s => s.sql.split(' ')[2])
    for (const t of ['user_profiles', 'creations', 'status_posts', 'notifications', 'push_subscriptions', 'e2e_key_backups', 'authenticator_devices', 'follows', 'member_notes', 'streamer_oauth_tokens'])
      expect(supprime).toContain(t)
  })

  it('ne supprime JAMAIS un contenu : sujets, réponses, chat, messages privés, réactions, votes', async () => {
    await eraseAccount(U)
    const supprime = sqls.filter(s => s.sql.startsWith('DELETE FROM')).map(s => s.sql.split(' ')[2])
    for (const t of ['threads', 'posts', 'channel_messages', 'dm_messages', 'dm_participants', 'post_reactions', 'poll_votes', 'channel_message_reactions', 'users'])
      expect(supprime).not.toContain(t)
  })

  it('le pseudo recopié en texte (journal de l\'équipe, salons éphémères) devient celui de la pierre tombale', async () => {
    await eraseAccount(U)
    const tomb = sqls.find(s => s.sql.includes('deleted_at = NOW()'))!.p[1]
    expect(sqls.find(s => s.sql.startsWith('UPDATE admin_audit_log'))!.p).toEqual([U, tomb])
    expect(sqls.find(s => s.sql.startsWith('UPDATE whisper_messages'))!.p).toEqual([U, tomb])
  })

  it('supprime le fichier d\'avatar envoyé ICI, jamais une adresse d\'ailleurs', async () => {
    await eraseAccount(U)
    expect(effaces).toHaveLength(1)
    expect(effaces[0]).toMatch(/uploads\/avatars\/11111111-2222-4333-8444-555555555555\.png$/)
  })

  it('un compte qui n\'est pas à son jour 7 n\'est pas touché', async () => {
    du = false
    expect(await eraseAccount(U)).toBe(false)
    expect(sqls.some(s => s.sql.startsWith('DELETE') || s.sql.startsWith('UPDATE'))).toBe(false)
    expect(sqls.at(-1)!.sql).toBe('ROLLBACK')
  })
})
