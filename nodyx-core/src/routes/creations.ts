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
import { FicheError, STATUSES, validateDraft, type CreationStatus } from '../services/creations/fiche'
import * as Store from '../services/creations/store'
import { logAction } from './admin'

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
  const { author_id: _a, author_username, author_avatar, state, removed_reason, ...rest } = row
  return {
    ...rest,
    author: { username: author_username, avatar: author_avatar ?? null },
    ...(forAuthor ? { state, removed_reason } : {}),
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
    return reply.send({ creation: ficheView(row, isAuthor) })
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

    let values
    try { values = validateDraft(request.body, await Store.loadConfig(q)) } catch (e) { return ficheError(reply, e) }
    const updated = await Store.updateDraft(q, id, userId, values)
    return updated ? reply.send({ creation: updated }) : notFound(reply)
  })

  app.delete('/:id', { preHandler: [rateLimit, requireAuth, gate] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    if (!UUID_RE.test(id)) return notFound(reply)
    return (await Store.deleteDraft(q, id, request.user!.userId)) ? reply.send({ ok: true }) : notFound(reply)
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
}
