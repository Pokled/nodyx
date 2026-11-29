import { describe, it, expect, vi, beforeEach } from 'vitest'

// Lot C2a : une fiche création RETENUE par OctoGuard suit le chemin de la file « À relire ».
// Ce qu'on prouve : approuver publie la fiche et son sujet lié par la fonction tout-ou-rien
// (depuis l'état « held », dans la catégorie de la retenue), une seule fois ; un échec remet la
// retenue en attente ; refuser ou laisser expirer remet la fiche en BROUILLON ; la
// notification de l'auteur mène au sujet publié. Les autres types ne sont pas touchés.

const { st, calls, publishMock, afterMock, releaseMock, notifMock, applyMock, advanceMock } = vi.hoisted(() => ({
  applyMock: vi.fn(),
  advanceMock: vi.fn(),
  st: { held: null as null | Record<string, unknown>, claimable: true, banned: false },
  calls: [] as Array<{ sql: string; params: unknown[] }>,
  publishMock: vi.fn(),
  afterMock: vi.fn(),
  releaseMock: vi.fn(),
  notifMock: vi.fn(),
}))

vi.mock('../config/database', () => ({
  db: { query: vi.fn() },
  redis: { get: vi.fn().mockResolvedValue(null), set: vi.fn(), setex: vi.fn(), exists: vi.fn().mockResolvedValue(0), incr: vi.fn().mockResolvedValue(1), expire: vi.fn() },
}))
vi.mock('../services/creations/publish', () => ({ publishCreation: publishMock, afterPublish: afterMock, releaseHeldCreation: releaseMock, applyPublishedEdit: applyMock, advanceOnAuthorPost: advanceMock }))
vi.mock('../models/thread', () => ({ findById: vi.fn().mockResolvedValue({ id: 'th-1', author_id: 'lea', is_locked: false }), create: vi.fn(), remove: vi.fn() }))
vi.mock('../models/post', () => ({ create: vi.fn().mockResolvedValue({ id: 'p-new' }), updateContent: vi.fn() }))
vi.mock('../models/reputation', () => ({ awardPoints: vi.fn(), REPUTATION: { THREAD: 10, REPLY: 2 } }))
vi.mock('../models/notification', () => ({ create: notifMock, getUnreadCount: vi.fn().mockResolvedValue(1) }))
vi.mock('../services/octoguard/logger', () => ({ logOctoGuardAction: vi.fn() }))
vi.mock('../services/webhooks/announce', () => ({ announceThread: vi.fn() }))
vi.mock('../socket/io', () => ({ io: { to: () => ({ emit: vi.fn() }) } }))

import { db } from '../config/database'
import { approveHeld, refuseHeld, expireHeld } from '../services/octoguard/held'

const HELD = '44444444-4444-4444-8444-444444444444'
const FICHE = '55555555-5555-4555-8555-555555555555'
const CAT = '66666666-6666-4666-8666-666666666666'
const who = { id: 'mod', username: 'mod' }

const heldCreation = (extra: Record<string, unknown> = {}) => ({
  id: HELD, kind: 'creation', author_id: 'lea', channel_id: null, thread_id: null, post_id: null, category_id: CAT,
  payload: { title: 'Cartouche', content: '<p>Cartouche</p><p>https://bit-de-lien.example</p>', creation_id: FICHE },
  rule_id: 'r1', rule_name: 'Liens des comptes tout neufs', excerpt: 'https://…', status: 'pending',
  decided_by: null, decided_at: null, published_id: null, created_at: '2026-11-28T10:00:00Z', ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  calls.length = 0
  st.held = heldCreation(); st.claimable = true; st.banned = false
  notifMock.mockResolvedValue({})
  publishMock.mockResolvedValue({ thread_id: 'th-new', slug: 'cartouche-55555555', title: 'Cartouche', author_id: 'lea' })
  afterMock.mockResolvedValue(undefined)
  releaseMock.mockResolvedValue(undefined)
  applyMock.mockResolvedValue({ id: FICHE, thread_id: 'th-1' })
  advanceMock.mockResolvedValue(undefined)
  vi.mocked(db.query).mockImplementation((async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, ' ').trim()
    calls.push({ sql: s, params })
    if (s.startsWith('UPDATE octoguard_held SET status = $2')) {
      if (!st.claimable) return { rows: [] }
      st.claimable = false
      return { rows: [{ ...st.held, status: params[1] }] }
    }
    if (s.startsWith("UPDATE octoguard_held SET status = 'expired'")) return { rows: st.claimable ? [st.held] : [] }
    if (s.includes('AS banned')) return { rows: [{ banned: st.banned, locked: false }] }
    return { rows: [] }
  }) as never)
})

describe('approuver une fiche retenue', () => {
  it('publie la fiche ET son sujet par la fonction tout-ou-rien, depuis « held », dans la catégorie de la retenue', async () => {
    const r = await approveHeld(HELD, who)
    expect(r).toMatchObject({ ok: true, published_id: 'th-new' })
    expect(publishMock).toHaveBeenCalledWith(FICHE, 'held', CAT)
    expect(afterMock).toHaveBeenCalledTimes(1)
    expect(calls.some(c => c.sql.startsWith('UPDATE octoguard_held SET published_id') && c.params[1] === 'th-new')).toBe(true)
  })

  it('la notification de l’auteur mène au sujet publié', async () => {
    await approveHeld(HELD, who)
    await new Promise(r => setTimeout(r, 10))
    expect(notifMock).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'lea', type: 'held_approved', thread_id: 'th-new', meta: expect.objectContaining({ kind: 'creation' }) }))
  })

  it('un second clic ne publie pas une seconde fois', async () => {
    await approveHeld(HELD, who)
    expect(await approveHeld(HELD, who)).toEqual({ ok: false, code: 'ALREADY_DECIDED' })
    expect(publishMock).toHaveBeenCalledTimes(1)
  })

  it('rien publié (fiche supprimée, catégorie disparue) : la retenue repasse en attente, la fiche reste retenue', async () => {
    publishMock.mockResolvedValueOnce(null)
    expect(await approveHeld(HELD, who)).toEqual({ ok: false, code: 'PUBLISH_FAILED' })
    expect(calls.some(c => c.sql.startsWith("UPDATE octoguard_held SET status = 'pending'"))).toBe(true)
    expect(releaseMock).not.toHaveBeenCalled()
  })

  it('auteur banni depuis : rien publié', async () => {
    st.banned = true
    expect(await approveHeld(HELD, who)).toEqual({ ok: false, code: 'AUTHOR_BANNED' })
    expect(publishMock).not.toHaveBeenCalled()
  })

  it('les effets secondaires échouent APRÈS la publication : publié quand même, pas de remise en attente', async () => {
    afterMock.mockRejectedValueOnce(new Error('redis down'))
    expect(await approveHeld(HELD, who)).toMatchObject({ ok: true, published_id: 'th-new' })
    expect(calls.some(c => c.sql.startsWith("UPDATE octoguard_held SET status = 'pending'"))).toBe(false)
  })
})

describe('refuser, laisser expirer : la fiche redevient un brouillon', () => {
  it('refuser', async () => {
    expect(await refuseHeld(HELD, who)).toMatchObject({ ok: true })
    expect(releaseMock).toHaveBeenCalledWith(FICHE)
    expect(publishMock).not.toHaveBeenCalled()
  })
  it('72 h sans décision', async () => {
    expect(await expireHeld()).toBe(1)
    expect(releaseMock).toHaveBeenCalledWith(FICHE)
  })
  it('un message du chat refusé ne touche à aucune fiche', async () => {
    st.held = { ...heldCreation(), kind: 'chat', channel_id: 'c', category_id: null, payload: { content: '<p>x</p>' } }
    await refuseHeld(HELD, who)
    expect(releaseMock).not.toHaveBeenCalled()
  })
  it('le retour en brouillon échoue : le refus reste acquis (jamais d’exception)', async () => {
    releaseMock.mockRejectedValueOnce(new Error('db down'))
    expect(await refuseHeld(HELD, who)).toMatchObject({ ok: true })
  })
})

describe('une MODIFICATION de fiche publiée retenue (lot C2a-2)', () => {
  const VALUES = { type_key: 'jeu', type_label: 'Un jeu', title: 'Cartouche II', try_url: 'https://lea.itch.io/c' }
  const heldEdit = () => ({ ...heldCreation(), kind: 'creation_edit', category_id: null, thread_id: 'th-1', payload: { title: 'Cartouche II', content: '<p>Cartouche II</p>', creation_id: FICHE, values: VALUES } })

  it('approuver applique les valeurs retenues, pour l’auteur de la retenue, par la fonction tout-ou-rien', async () => {
    st.held = heldEdit()
    expect(await approveHeld(HELD, who)).toMatchObject({ ok: true, published_id: FICHE })
    expect(applyMock).toHaveBeenCalledWith(FICHE, 'lea', VALUES)
    expect(publishMock).not.toHaveBeenCalled()
  })
  it('rien appliqué (fiche supprimée ou plus publiée) : la retenue repasse en attente', async () => {
    st.held = heldEdit(); applyMock.mockResolvedValueOnce(null)
    expect(await approveHeld(HELD, who)).toEqual({ ok: false, code: 'PUBLISH_FAILED' })
  })
  it('refuser ou expirer : la version en ligne reste, la fiche n’est PAS remise en brouillon', async () => {
    st.held = heldEdit()
    await refuseHeld(HELD, who)
    st.held = heldEdit(); st.claimable = true
    await expireHeld()
    expect(releaseMock).not.toHaveBeenCalled()
    expect(applyMock).not.toHaveBeenCalled()
  })
  it('la notification mène au sujet lié', async () => {
    st.held = heldEdit()
    await approveHeld(HELD, who)
    await new Promise(r => setTimeout(r, 10))
    expect(notifMock).toHaveBeenCalledWith(expect.objectContaining({ type: 'held_approved', thread_id: 'th-1', meta: expect.objectContaining({ kind: 'creation_edit' }) }))
  })
})

describe('une réponse retenue puis approuvée fait remonter la fiche de son auteur (lot C2a-2)', () => {
  it('comme une réponse publiée directement', async () => {
    st.held = { ...heldCreation(), kind: 'post', category_id: null, thread_id: 'th-1', payload: { content: '<p>Nouvelle démo !</p>' } }
    expect(await approveHeld(HELD, who)).toMatchObject({ ok: true })
    expect(advanceMock).toHaveBeenCalledWith('th-1', 'lea')
  })
  it('la remontée échoue : la réponse reste publiée', async () => {
    advanceMock.mockRejectedValueOnce(new Error('db'))
    st.held = { ...heldCreation(), kind: 'post', category_id: null, thread_id: 'th-1', payload: { content: '<p>x</p>' } }
    expect(await approveHeld(HELD, who)).toMatchObject({ ok: true, published_id: 'p-new' })
  })
})
