/**
 * NODYX — Le module Créations, socle (lot C1, SPECS/NODYX_CREATIONS_CDC.md).
 *
 * /api/v1/creations (module « creations », éteint par défaut) :
 *   GET    /config        ce que le formulaire propose (types allumés, outils, besoins, champs)
 *   GET    /              les fiches publiées, filtres + curseur
 *   GET    /mine          mes fiches (brouillons compris)
 *   GET    /:slug         une fiche : publiée pour tous, sinon son auteur seulement
 *   POST   /              nouveau brouillon
 *   PATCH  /:id           modifier MON brouillon
 *   DELETE /:id           supprimer MON brouillon
 * /api/v1/admin/creations (admin, même module éteint : on prépare avant d'allumer) :
 *   GET/PUT /config       les réglages, validés par le cœur
 *
 * Publier (OctoGuard, sujet lié) est le lot C2 : ici, un brouillon n'est visible que de son
 * auteur. Une fiche d'un autre membre, ou un brouillon qui n'est pas à toi : 404 (on ne dit
 * jamais qu'elle existe).
 */

import { FastifyInstance, FastifyReply } from 'fastify'
import { db } from '../config/database'
import { requireAuth, optionalAuth } from '../middleware/auth'
import { adminOnly, getInstanceCommunityId } from '../middleware/adminOnly'
import { rateLimit } from '../middleware/rateLimit'
import { requireModule } from '../middleware/requireModule'
import { charterGate, charterRefusal } from '../services/charter'
import { ConfigError, publicConfig, validateConfig } from '../services/creations/config'
import { FicheError, STATUSES, validateDraft, inputFromRow, type CreationStatus } from '../services/creations/fiche'
import { moderationTexts, reviewHtml, publishCreation, afterPublish, releaseHeldCreation, applyPublishedEdit, hasPendingEdit } from '../services/creations/publish'
import { moderateText, blockedBody, heldBody } from '../services/octoguard/moderate'
import { holdContent, holdRefusal } from '../services/octoguard/held'
import { fileAutoReport } from '../services/octoguard/autoReport'
import { isUserMuted } from '../services/octoguard/mutes'
import * as Store from '../services/creations/store'
import { logAction } from './admin'
import { requirePermission } from '../middleware/permissions'
import { getInstanceAccess, outranks, rankOf } from '../services/permissions'
import * as NotificationModel from '../models/notification'

const q: Store.Query = (sql, params) => db.query(sql, params)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,23}$/

const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'Creation not found', code: 'CREATION_NOT_FOUND' })
const noCommunity = (reply: FastifyReply) => reply.code(503).send({ error: 'Community not configured', code: 'COMMUNITY_NOT_CONFIGURED' })

function ficheError(reply: FastifyReply, e: unknown) {
  if (e instanceof FicheError) return reply.code(400).send({ error: 'Invalid creation', code: e.code, field: e.field })
  throw e
}

/** Ce qui sort d'une fiche : jamais l'identifiant de compte de l'auteur ; état et motif pour l'auteur seulement. */
export function ficheView(row: Record<string, unknown>, forAuthor: boolean): Record<string, unknown> {
  const { author_id: _a, author_username, author_avatar, state, removed_reason, removed_category, ...rest } = row
  return {
    ...rest,
    author: { username: author_username, avatar: author_avatar ?? null },
    ...(forAuthor ? { state, removed_reason, removed_category } : {}),
  }
}

const CURSOR_AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/
/**
 * Le curseur de la liste : « <date UTC à la microseconde>_<identifiant> ». Rendu tel quel à
 * PostgreSQL, jamais converti en Date JavaScript (qui perdrait les microsecondes). Abîmé :
 * null (la route répond 400).
 */
export function parseCursor(v: unknown): { advanced_at: string; id: string } | null {
  if (typeof v !== 'string' || v.length > 80) return null
  const i = v.lastIndexOf('_')
  const at = v.slice(0, i), id = v.slice(i + 1)
  if (i < 1 || !UUID_RE.test(id) || !CURSOR_AT_RE.test(at) || !Number.isFinite(Date.parse(at))) return null
  return { advanced_at: at, id }
}

/** Sourdine globale (posée par l'équipe, sans salon précis) : corps du refus, sinon null. */
async function globalMute(userId: string): Promise<{ error: string; code: string; expires_at: string | null } | null> {
  const state = await isUserMuted(userId)
  if (!state.muted || state.channel_id) return null
  return { error: 'You are muted', code: 'MUTED', expires_at: state.expires_at ?? null }
}

async function isBanned(communityId: string, userId: string): Promise<boolean> {
  const { rows } = await db.query(`SELECT 1 FROM community_bans WHERE community_id = $1 AND user_id = $2 LIMIT 1`, [communityId, userId])
  return rows.length > 0
}

export default async function creationsRoutes(app: FastifyInstance) {
  const gate = requireModule('creations')

  app.get('/config', { preHandler: [rateLimit, gate] }, async (_request, reply) => {
    return reply.send({ config: publicConfig(await Store.loadConfig(q)) })
  })

  app.get('/', { preHandler: [rateLimit, gate] }, async (request, reply) => {
    const communityId = await getInstanceCommunityId()
    if (!communityId) return noCommunity(reply)
    const r = request.query as Record<string, unknown>
    const filters: Store.ListFilters = {}
    if (typeof r.type === 'string' && KEY_RE.test(r.type)) filters.type = r.type
    if (typeof r.status === 'string' && (STATUSES as readonly string[]).includes(r.status)) filters.status = r.status as CreationStatus
    if (typeof r.tool === 'string' && r.tool.trim() && r.tool.length <= 40) filters.tool = r.tool.trim()
    if (r.testable === '1') filters.testable = true
    if (r.seeking === '1') filters.seeking = true
    if (r.after !== undefined) {
      const after = parseCursor(r.after)
      if (!after) return reply.code(400).send({ error: 'Invalid cursor', code: 'CREATIONS_BAD_CURSOR' })
      filters.after = after
    }
    const { items, next } = await Store.listPublished(q, communityId, filters)
    return reply.send({
      creations: (items as Record<string, unknown>[]).map(row => ficheView(row, false)),
      next: next ? `${next.advanced_at}_${next.id}` : null,
    })
  })

  app.get('/mine', { preHandler: [rateLimit, requireAuth, gate] }, async (request, reply) => {
    const communityId = await getInstanceCommunityId()
    if (!communityId) return noCommunity(reply)
    const rows = await Store.listMine(q, communityId, request.user!.userId)
    return reply.send({ creations: (rows as Record<string, unknown>[]).map(row => ficheView(row, true)) })
  })

  app.get('/:slug', { preHandler: [rateLimit, optionalAuth, gate] }, async (request, reply) => {
    const { slug } = request.params as { slug: string }
    if (!SLUG_RE.test(slug)) return notFound(reply)
    const communityId = await getInstanceCommunityId()
    if (!communityId) return noCommunity(reply)
    const row = await Store.getBySlug(q, communityId, slug)
    if (!row) return notFound(reply)
    const isAuthor = !!request.user && row.author_id === request.user.userId
    if (row.state !== 'published' && !isAuthor) return notFound(reply)
    // Ce qui accompagne la fiche sur sa page (lot C2b-2) : avancées, réponses, autres créations
    const extras = await Store.ficheExtras(q, communityId, { id: row.id as string, author_id: row.author_id as string, thread_id: (row.thread_id as string | null) ?? null })
    extras.author_published += row.state === 'published' ? 1 : 0
    return reply.send({ creation: ficheView(row, isAuthor), ...extras })
  })

  app.post('/', { preHandler: [rateLimit, requireAuth, gate] }, async (request, reply) => {
    const userId = request.user!.userId
    const communityId = await getInstanceCommunityId()
    if (!communityId) return noCommunity(reply)
    if (await isBanned(communityId, userId)) return reply.code(403).send({ error: 'You are banned from this community', code: 'BANNED' })
    // D-C4 : présenter une création demande d'avoir signé la charte des membres
    if (!(await charterGate(userId)).allow) return reply.code(403).send(charterRefusal)

    const config = await Store.loadConfig(q)
    let values
    try { values = validateDraft(request.body, config) } catch (e) { return ficheError(reply, e) }
    if (await Store.countByAuthor(q, communityId, userId) >= config.max_per_member) {
      return reply.code(409).send({ error: 'Too many creations', code: 'CREATIONS_LIMIT_REACHED', limit: config.max_per_member })
    }
    const created = await Store.createDraft(q, communityId, userId, values)
    return reply.code(201).send({ creation: created })
  })

  app.patch('/:id', { preHandler: [rateLimit, requireAuth, gate] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    if (!UUID_RE.test(id)) return notFound(reply)
    const userId = request.user!.userId
    const communityId = await getInstanceCommunityId()
    if (!communityId) return noCommunity(reply)
    if (await isBanned(communityId, userId)) return reply.code(403).send({ error: 'You are banned from this community', code: 'BANNED' })
    if (!(await charterGate(userId)).allow) return reply.code(403).send(charterRefusal)

    const row = await Store.getOwned(q, communityId, id, userId)
    if (!row) return notFound(reply)
    if (row.state === 'held') return reply.code(409).send({ error: 'Under review', code: 'CREATION_UNDER_REVIEW' })
    if (row.state !== 'draft' && row.state !== 'published') return notFound(reply)

    let values
    try { values = validateDraft(request.body, await Store.loadConfig(q)) } catch (e) { return ficheError(reply, e) }

    // Un brouillon : privé, enregistré tel quel
    if (row.state === 'draft') {
      const updated = await Store.updateDraft(q, id, userId, values)
      return updated ? reply.send({ creation: updated }) : notFound(reply)
    }

    // Une fiche PUBLIÉE (lot C2a-2) : ce qui change devient public, donc les mêmes contrôles
    // que publier. Retenue : la version en ligne RESTE, la nouvelle attend l'équipe. Une seule
    // modification en attente à la fois (approuver l'ancienne après la nouvelle ramènerait la
    // fiche en arrière).
    const mute = await globalMute(userId)
    if (mute) return reply.code(403).send(mute)
    if (await hasPendingEdit(id)) return reply.code(409).send({ error: 'An edit is already under review', code: 'CREATION_EDIT_UNDER_REVIEW' })

    const verdict = await moderateText(userId, 'forum', moderationTexts(values))
    if (verdict.blocked) return reply.code(422).send(blockedBody(verdict))
    if (verdict.hold) {
      const held = await holdContent({
        kind: 'creation_edit', authorId: userId, threadId: (row.thread_id as string | null) ?? null,
        payload: { title: values.title, content: reviewHtml(values), creation_id: id, values }, rule: verdict.hold,
      })
      return held.ok ? reply.code(202).send(heldBody(held.row)) : reply.code(422).send(holdRefusal(held.code))
    }
    const done = await applyPublishedEdit(id, userId, values)
    if (!done) return notFound(reply)
    if (verdict.report && done.thread_id) void fileAutoReport({ targetType: 'thread', targetId: done.thread_id, ruleName: verdict.report.rule_name, excerpt: verdict.report.excerpt })
    return reply.send({ creation: { id, slug: row.slug } })
  })

  // Supprimer SA fiche, brouillon ou publiée (le sujet lié reste). Pas pendant une relecture
  // (ni de la fiche, ni d'une modification : on ne fait pas disparaître ce que l'équipe relit).
  app.delete('/:id', { preHandler: [rateLimit, requireAuth, gate] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    if (!UUID_RE.test(id)) return notFound(reply)
    const userId = request.user!.userId
    const communityId = await getInstanceCommunityId()
    if (!communityId) return noCommunity(reply)
    const row = await Store.getOwned(q, communityId, id, userId)
    if (!row) return notFound(reply)
    if (row.state === 'held' || await hasPendingEdit(id)) return reply.code(409).send({ error: 'Under review', code: 'CREATION_UNDER_REVIEW' })
    return (await Store.deleteOwn(q, id, userId)) ? reply.send({ ok: true }) : notFound(reply)
  })

  // ── Publier (lot C2a) ──────────────────────────────────────────────────────
  // Ban, sourdine, charte, revérification contre les réglages actuels, OctoGuard ; puis la
  // fiche et son sujet lié tout ou rien, ou la fiche part en relecture (file « À relire »).
  app.post('/:id/publish', { preHandler: [rateLimit, requireAuth, gate] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    if (!UUID_RE.test(id)) return notFound(reply)
    const userId = request.user!.userId
    const communityId = await getInstanceCommunityId()
    if (!communityId) return noCommunity(reply)
    if (await isBanned(communityId, userId)) return reply.code(403).send({ error: 'You are banned from this community', code: 'BANNED' })
    const mute = await globalMute(userId)
    if (mute) return reply.code(403).send(mute)

    const row = await Store.getOwned(q, communityId, id, userId)
    if (!row) return notFound(reply)
    if (row.state === 'held') return reply.code(409).send({ error: 'Under review', code: 'CREATION_UNDER_REVIEW' })
    if (row.state === 'published') return reply.code(409).send({ error: 'Already published', code: 'CREATION_ALREADY_PUBLISHED' })
    if (row.state !== 'draft') return notFound(reply)

    // L'admin doit avoir choisi où naissent les sujets liés, et la catégorie doit exister
    const config = await Store.loadConfig(q)
    const cat = config.thread_category
      ? (await db.query(`SELECT id FROM categories WHERE id = $1 AND community_id = $2`, [config.thread_category, communityId])).rows[0]
      : null
    if (!cat) return reply.code(409).send({ error: 'Creations are not set up yet', code: 'CREATIONS_NOT_READY' })

    let values
    try { values = validateDraft(inputFromRow(row), config) } catch (e) { return ficheError(reply, e) }

    const verdict = await moderateText(userId, 'forum', moderationTexts(values))
    if (verdict.blocked) return reply.code(422).send(blockedBody(verdict))

    if (verdict.hold) {
      // Retenue : la fiche n'est visible de personne d'autre que son auteur, elle attend l'équipe
      if (!(await Store.markHeld(q, id, userId))) return notFound(reply)
      const held = await holdContent({
        kind: 'creation', authorId: userId, categoryId: config.thread_category,
        payload: { title: values.title, content: reviewHtml(values), creation_id: id }, rule: verdict.hold,
      })
      if (!held.ok) {
        await releaseHeldCreation(id)
        return reply.code(422).send(holdRefusal(held.code))
      }
      return reply.code(202).send(heldBody(held.row))
    }

    const done = await publishCreation(id, 'draft', config.thread_category)
    if (!done) return reply.code(409).send({ error: 'Could not publish', code: 'CREATION_PUBLISH_FAILED' })
    void afterPublish(done).catch(() => {})
    if (verdict.report) void fileAutoReport({ targetType: 'thread', targetId: done.thread_id, ruleName: verdict.report.rule_name, excerpt: verdict.report.excerpt })
    return reply.code(201).send({ creation: { slug: done.slug, thread_id: done.thread_id } })
  })

  // Changer l'état d'une fiche publiée (idée, en développement, démo, sorti)
  app.post('/:id/status', { preHandler: [rateLimit, requireAuth, gate] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    if (!UUID_RE.test(id)) return notFound(reply)
    const status = (request.body as { status?: unknown } | null)?.status
    if (typeof status !== 'string' || !(STATUSES as readonly string[]).includes(status)) {
      return reply.code(400).send({ error: 'Invalid creation', code: 'CREATION_BAD_VALUE', field: 'status' })
    }
    const r = await Store.setStatus(q, id, request.user!.userId, status)
    return r ? reply.send(r) : notFound(reply)
  })
}

export async function creationsAdminRoutes(app: FastifyInstance) {
  app.get('/config', { preHandler: [rateLimit, adminOnly] }, async (_request, reply) => {
    return reply.send({ config: await Store.loadConfig(q) })
  })

  app.put('/config', { preHandler: [rateLimit, adminOnly] }, async (request, reply) => {
    // Le réglage complet est attendu dans « config » : un corps mal formé ne doit jamais
    // passer pour un réglage vide (il effacerait tout en silence)
    const raw = (request.body as { config?: unknown } | null)?.config
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return reply.code(400).send({ error: 'Invalid settings', code: 'CREATIONS_CONFIG_INVALID', field: 'config' })
    }
    let config
    try { config = validateConfig(raw) } catch (e) {
      if (e instanceof ConfigError) return reply.code(400).send({ error: 'Invalid settings', code: e.code, field: e.detail })
      throw e
    }
    // La catégorie des sujets liés doit exister dans CETTE communauté
    if (config.thread_category) {
      const communityId = await getInstanceCommunityId()
      const { rows } = await db.query(`SELECT 1 FROM categories WHERE id = $1 AND community_id = $2`, [config.thread_category, communityId])
      if (!rows.length) return reply.code(400).send({ error: 'Invalid settings', code: 'CREATIONS_CONFIG_BAD_CATEGORY', field: 'thread_category' })
    }
    const userId = request.user!.userId
    await Store.saveConfig(q, config, userId)
    void logAction(userId, 'creations_config', 'module', 'creations', 'creations', { types: config.types.length, fields: config.fields.length }).catch(() => {})
    return reply.send({ config })
  })

  // ── L'équipe : les fiches, retirer, remettre, la création de la semaine (lot C4b) ──
  // Permission « modérer le contenu », comme les sujets du forum. On ne juge pas un pair : un
  // modérateur ne retire pas la fiche d'un membre de rang égal ou supérieur (comme la file OctoGuard).
  const mod = requirePermission('moderate_content')

  app.get('/list', { preHandler: [rateLimit, mod] }, async (request, reply) => {
    const communityId = await getInstanceCommunityId()
    if (!communityId) return noCommunity(reply)
    const state = (request.query as { state?: string }).state === 'removed' ? 'removed' : 'published'
    const rows = await Store.listForStaff(q, communityId, state) as Record<string, unknown>[]
    return reply.send({ creations: rows.map(({ author_id: _a, author_username, ...r }) => ({ ...r, author: { username: author_username } })) })
  })

  async function staffTarget(request: { params: unknown; user?: { userId: string }; access?: unknown }, reply: FastifyReply) {
    const { id } = request.params as { id: string }
    if (!UUID_RE.test(id)) { notFound(reply); return null }
    const communityId = await getInstanceCommunityId()
    if (!communityId) { noCommunity(reply); return null }
    const fiche = await Store.getForStaff(q, communityId, id)
    if (!fiche) { notFound(reply); return null }
    const access = await getInstanceAccess(request.user!.userId)
    // Sa propre fiche : seul un admin y touche. Sinon un modérateur remettrait en ligne la fiche
    // qu'un admin lui a retirée, ou se mettrait lui-même à la une.
    if (fiche.author_id === request.user!.userId && access.rank < rankOf('admin')) { reply.code(403).send({ error: 'Only an admin can act on their own page', code: 'CREATION_OWN_PAGE' }); return null }
    if (fiche.author_id !== request.user!.userId && access.rank < rankOf('admin')) {
      const author = await getInstanceAccess(fiche.author_id)
      if (!outranks(access, author.role)) { reply.code(403).send({ error: 'Cannot act on a member of equal or higher rank', code: 'RANK_TOO_LOW' }); return null }
    }
    return { communityId, fiche }
  }

  app.post('/:id/remove', { preHandler: [rateLimit, mod] }, async (request, reply) => {
    const b = (request.body ?? {}) as { category?: unknown; note?: unknown }
    if (typeof b.category !== 'string' || !(Store.REMOVAL_CATEGORIES as readonly string[]).includes(b.category)) {
      return reply.code(400).send({ error: 'A reason from the list is required', code: 'CREATION_REMOVAL_REASON' })
    }
    const note = typeof b.note === 'string' ? b.note.replace(/\s+/g, ' ').trim() : ''
    if (note.length > 200) return reply.code(400).send({ error: 'Note too long', code: 'CREATION_REMOVAL_NOTE_TOO_LONG' })
    const t = await staffTarget(request, reply); if (!t) return
    if (!(await Store.removeCreation(q, t.fiche.id, b.category, note))) return reply.code(409).send({ error: 'Only a published page can be removed', code: 'CREATION_NOT_PUBLISHED' })
    void logAction(request.user!.userId, 'creation_removed', 'creation', t.fiche.id, t.fiche.title, { category: b.category, note }).catch(() => {})
    void NotificationModel.create({ user_id: t.fiche.author_id, type: 'creation_removed', meta: { title: t.fiche.title, category: b.category, ...(note ? { reason: note } : {}) } }).catch(() => {})
    return reply.send({ ok: true })
  })

  app.post('/:id/restore', { preHandler: [rateLimit, mod] }, async (request, reply) => {
    const t = await staffTarget(request, reply); if (!t) return
    if (!(await Store.restoreCreation(q, t.fiche.id))) return reply.code(409).send({ error: 'This page is not removed', code: 'CREATION_NOT_REMOVED' })
    void logAction(request.user!.userId, 'creation_restored', 'creation', t.fiche.id, t.fiche.title, {}).catch(() => {})
    void NotificationModel.create({ user_id: t.fiche.author_id, type: 'creation_restored', meta: { title: t.fiche.title, slug: t.fiche.slug } }).catch(() => {})
    return reply.send({ ok: true })
  })

  app.post('/:id/feature', { preHandler: [rateLimit, mod] }, async (request, reply) => {
    const on = (request.body as { on?: unknown } | null)?.on === true
    const t = await staffTarget(request, reply); if (!t) return
    if (!(await Store.featureCreation(q, t.communityId, t.fiche.id, on)) && on) return reply.code(409).send({ error: 'Only a published page can be featured', code: 'CREATION_NOT_PUBLISHED' })
    void logAction(request.user!.userId, on ? 'creation_featured' : 'creation_unfeatured', 'creation', t.fiche.id, t.fiche.title, {}).catch(() => {})
    return reply.send({ ok: true, featured: on })
  })
}
