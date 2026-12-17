/**
 * Rapports de bug envoyés par un jeu.
 *
 *  - POST /api/v1/bug-reports            : la porte du jeu (sans compte, clé X-Game-Key)
 *  - GET  /api/v1/bug-reports/:code      : où en est un rapport (état et build du correctif, rien d'autre)
 *  - /api/v1/admin/bug-reports/*         : la zone « Rapports de bug » de l'administration
 *
 * La porte est FERMÉE par défaut : sans BUG_REPORTS_ENABLED=true et une clé
 * BUG_REPORTS_KEY d'au moins 16 signes, tout répond 404, comme si la route
 * n'existait pas. Une seule instance l'ouvre aujourd'hui (Wildlands).
 *
 * La clé est dans le jeu, donc lisible par qui le décompile : c'est un filtre,
 * pas une protection. La protection, c'est ici : 10 envois par heure et par
 * connexion, des tailles bornées, le filtre de contenu d'OctoGuard sur ce que le
 * joueur écrit, une capture ré-encodée (métadonnées retirées), et un affichage
 * en texte brut côté administration.
 * Rien n'identifie le joueur : l'adresse IP ne sert qu'au compteur Redis
 * d'une heure, elle n'est jamais écrite en base.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { createHash, randomInt, timingSafeEqual } from 'crypto'
import sharp from 'sharp'
import { db, redis } from '../config/database'
import { adminOnly, getInstanceCommunityId } from '../middleware/adminOnly'
import { getClientIp } from '../utils/clientIp'
import { checkContent } from '../services/contentFilter'
import { logAction } from './admin'
import * as NotificationModel from '../models/notification'
import { io } from '../socket/io'
import {
  parseBugReport, parseCode, codePrefix, newCode, likeEscape,
  CATEGORIES, STATUSES, type BugStatus,
} from '../services/bugReports'
import { bugReportsEnabled } from '../services/bugReportsGate'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PER_HOUR = 10
/** Le jeu demande l'état de ses rapports au lancement (10 gardés au plus) : 60 par heure laisse de la marge. */
const STATUS_PER_HOUR = 60
const BODY_LIMIT = 3 * 1024 * 1024 + 128 * 1024

/**
 * Plafond global du jour, toutes adresses confondues. La clé du jeu voyage dans chaque copie
 * distribuée : quelqu'un peut l'extraire, et changer d'adresse IP contourne le plafond par heure.
 * Seuls les rapports valides comptent. BUG_REPORTS_MAX_PER_DAY (200 par défaut).
 */
export function maxPerDay(raw: string | undefined): number {
  const n = Number.parseInt(raw ?? '', 10)
  return Number.isFinite(n) && n >= 1 ? n : 200
}

/** Les secondes jusqu'à minuit UTC, quand le compteur du jour repart à zéro. */
export function secondsToUtcMidnight(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000))
}

function keyMatches(given: unknown): boolean {
  if (typeof given !== 'string' || !given) return false
  // Comparer des empreintes de même longueur : aucune fuite par le temps de réponse
  const a = createHash('sha256').update(given).digest()
  const b = createHash('sha256').update(process.env.BUG_REPORTS_KEY ?? '').digest()
  return timingSafeEqual(a, b)
}

function notFound(reply: FastifyReply) {
  return reply.code(404).send({ error: 'Not found', code: 'BUG_REPORTS_DISABLED' })
}

/** La capture : ré-encodée en JPEG, 1920 px de large au plus, sans métadonnées. */
async function cleanShot(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: 1920, withoutEnlargement: true })
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer()
}

/** Prévenir les admins, sans avalanche : pas de nouvelle alerte tant que la précédente n'est pas lue. */
async function notifyAdmins(code: string, title: string): Promise<void> {
  try {
    const communityId = await getInstanceCommunityId()
    const { rows } = await db.query<{ user_id: string }>(
      `SELECT cm.user_id FROM community_members cm JOIN users u ON u.id = cm.user_id AND u.is_system = false
        WHERE cm.community_id = $1 AND cm.role IN ('owner', 'admin')
          AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = cm.user_id AND n.type = 'bug_report' AND n.is_read = false)`,
      [communityId])
    for (const { user_id } of rows) {
      await NotificationModel.create({ user_id, type: 'bug_report', meta: { code, title: title.slice(0, 80) } })
      if (io) io.to(`user:${user_id}`).emit('notification:new', { unreadCount: await NotificationModel.getUnreadCount(user_id) })
    }
  } catch { /* une notification ratée ne fait jamais perdre un rapport */ }
}

// ── La porte du jeu ──────────────────────────────────────────────────────────

export async function bugReportsPublicPlugin(app: FastifyInstance) {
  // Porte fermée : 404 avant même de lire le corps
  app.addHook('onRequest', async (_request, reply) => {
    if (!bugReportsEnabled()) return notFound(reply)
  })

  // Corps trop gros ou JSON illisible : réponses du contrat, avec un code stable
  app.setErrorHandler((err: { statusCode?: number; code?: string }, _request, reply) => {
    if (err.statusCode === 413) return reply.code(413).send({ error: 'Report larger than 3 MB', code: 'BUG_REPORT_TOO_LARGE' })
    if (err.statusCode === 400 || err.statusCode === 415) return reply.code(400).send({ error: 'Body must be a JSON object', code: 'BUG_REPORT_INVALID', field: null })
    return reply.code(500).send({ error: 'Server error', code: 'SERVER_ERROR' })
  })

  app.post('/', { bodyLimit: BODY_LIMIT }, async (request: FastifyRequest, reply: FastifyReply) => {
    // Le compteur d'abord : chaque essai compte, même avec une mauvaise clé
    const ipKey = `bugreports:ip:${getClientIp(request)}`
    const n = await redis.incr(ipKey)
    if (n === 1) await redis.expire(ipKey, 3600)
    if (n > PER_HOUR) {
      const ttl = await redis.ttl(ipKey)
      return reply.code(429).header('Retry-After', String(ttl > 0 ? ttl : 3600))
        .send({ error: 'Too many reports, try again later', code: 'BUG_REPORT_RATE_LIMITED' })
    }

    if (!keyMatches(request.headers['x-game-key'])) {
      return reply.code(401).send({ error: 'Invalid game key', code: 'BUG_REPORT_BAD_KEY' })
    }

    const parsed = parseBugReport(request.body)
    if (!parsed.ok) return reply.code(400).send({ error: parsed.error, code: 'BUG_REPORT_INVALID', field: parsed.field })
    const r = parsed.value

    // Ce que le joueur a écrit passe le filtre de contenu d'OctoGuard
    for (const [field, value] of [['title', r.title], ['description', r.description], ['steps', r.steps], ['contact', r.contact]] as const) {
      if (value && !checkContent(value).ok) {
        return reply.code(400).send({ error: 'This text is not allowed', code: 'BUG_REPORT_INVALID', field })
      }
    }

    const now = new Date()
    const dayKey = `bugreports:day:${now.toISOString().slice(0, 10)}`
    const today = await redis.incr(dayKey)
    if (today === 1) await redis.expire(dayKey, 2 * 86400)
    const max = maxPerDay(process.env.BUG_REPORTS_MAX_PER_DAY)
    if (today > max) {
      if (today === max + 1) request.log.warn({ max }, 'bug reports: daily limit reached')
      return reply.code(429).header('Retry-After', String(secondsToUtcMidnight(now)))
        .send({ error: 'Too many reports today, try again tomorrow', code: 'BUG_REPORT_DAILY_LIMIT' })
    }

    let shot: Buffer | null = null
    if (r.screenshot) {
      try { shot = await cleanShot(r.screenshot.bytes) } catch {
        return reply.code(400).send({ error: 'Screenshot could not be read', code: 'BUG_REPORT_INVALID', field: 'screenshot' })
      }
    }

    const prefix = codePrefix(process.env.BUG_REPORTS_PREFIX)
    for (let attempt = 0; attempt < 6; attempt++) {
      const code = newCode(prefix, (max) => randomInt(max))
      try {
        await db.query(
          `INSERT INTO bug_reports (code, category, frequency, title, description, steps, contact,
                                    game_version, game, system, log, screenshot, screenshot_type)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [code, r.category, r.frequency, r.title, r.description, r.steps, r.contact,
           r.game_version, JSON.stringify(r.game), JSON.stringify(r.system), r.log,
           shot, shot ? 'image/jpeg' : null])
        void notifyAdmins(code, r.title)
        return reply.code(201).send({ id: code })
      } catch (err) {
        // Numéro déjà pris (1 chance sur des centaines de milliers) : on en tire un autre
        if ((err as { code?: string }).code === '23505') continue
        throw err
      }
    }
    return reply.code(500).send({ error: 'Could not allocate a report number', code: 'SERVER_ERROR' })
  })

  /**
   * Où en est mon rapport ? Le jeu garde les numéros qu'il a envoyés et affiche
   * au joueur « Ton bug WL-7K3F est corrigé ! ». Rien d'autre ne sort : ni le
   * titre, ni la note de l'équipe, ni la machine. Un doublon renvoie l'état du
   * rapport d'origine, qui est celui que l'équipe fait avancer.
   */
  app.get('/:code', async (request: FastifyRequest<{ Params: { code: string } }>, reply: FastifyReply) => {
    const ipKey = `bugreports:status:${getClientIp(request)}`
    const n = await redis.incr(ipKey)
    if (n === 1) await redis.expire(ipKey, 3600)
    if (n > STATUS_PER_HOUR) {
      const ttl = await redis.ttl(ipKey)
      return reply.code(429).header('Retry-After', String(ttl > 0 ? ttl : 3600))
        .send({ error: 'Too many requests, try again later', code: 'BUG_REPORT_RATE_LIMITED' })
    }

    if (!keyMatches(request.headers['x-game-key'])) {
      return reply.code(401).send({ error: 'Invalid game key', code: 'BUG_REPORT_BAD_KEY' })
    }

    const code = parseCode(request.params.code)
    if (!code) return reply.code(404).send({ error: 'Report not found', code: 'BUG_REPORT_NOT_FOUND' })

    const { rows } = await db.query<{ code: string; status: BugStatus; fixed_in: string | null; o_status: BugStatus | null; o_fixed_in: string | null }>(
      `SELECT r.code, r.status, r.fixed_in, o.status AS o_status, o.fixed_in AS o_fixed_in
         FROM bug_reports r LEFT JOIN bug_reports o ON o.id = r.duplicate_of
        WHERE r.code = $1`, [code])
    const r = rows[0]
    if (!r) return reply.code(404).send({ error: 'Report not found', code: 'BUG_REPORT_NOT_FOUND' })

    reply.header('Cache-Control', 'no-store')
    if (r.status === 'duplicate' && r.o_status) {
      return { id: r.code, status: 'duplicate', original_status: r.o_status, fixed_in: r.o_status === 'fixed' ? r.o_fixed_in : null }
    }
    return { id: r.code, status: r.status, fixed_in: r.status === 'fixed' ? r.fixed_in : null }
  })
}

// ── La zone d'administration ─────────────────────────────────────────────────

const LIST_COLS = `r.id, r.code, r.status, r.category, r.frequency, r.title, r.game_version, r.game,
  r.system->>'gpu' AS gpu, r.fixed_in, r.created_at::text AS created_at,
  (r.screenshot IS NOT NULL) AS has_screenshot, (r.log IS NOT NULL) AS has_log,
  d.code AS duplicate_code,
  1 + (SELECT COUNT(*) FROM bug_reports x WHERE x.duplicate_of = r.id)::int AS players`

export async function bugReportsAdminPlugin(app: FastifyInstance) {
  app.addHook('onRequest', async (_request, reply) => {
    if (!bugReportsEnabled()) return notFound(reply)
  })
  app.addHook('preHandler', adminOnly)

  app.get('/', async (request, reply) => {
    const q = request.query as Record<string, string | undefined>
    const status = q.status && (STATUSES as readonly string[]).includes(q.status) ? q.status : (q.status === 'all' ? null : 'new')
    const cats = (q.category ?? '').split(',').filter((c) => (CATEGORIES as readonly string[]).includes(c))
    const version = (q.version ?? '').trim().slice(0, 32) || null
    const search = (q.q ?? '').trim().slice(0, 100)
    const page = Math.max(0, Math.min(1000, Number.parseInt(q.page ?? '0', 10) || 0))

    const where: string[] = []
    const params: unknown[] = []
    if (status) { params.push(status); where.push(`r.status = $${params.length}`) }
    if (cats.length) { params.push(cats); where.push(`r.category = ANY($${params.length})`) }
    if (version) { params.push(version); where.push(`r.game_version = $${params.length}`) }
    // Solo ou coop (game.players, contrat v1.2) ; sans le champ, la partie compte comme solo
    if (q.party === 'solo') where.push(`COALESCE((r.game->>'players')::int, 1) <= 1`)
    if (q.party === 'coop') where.push(`COALESCE((r.game->>'players')::int, 1) >= 2`)
    if (q.contract === 'guild' || q.contract === 'devil') { params.push(q.contract); where.push(`r.game->>'contract' = $${params.length}`) }
    if (search) {
      params.push(`%${likeEscape(search)}%`)
      const p = `$${params.length}`
      where.push(`(r.title ILIKE ${p} OR r.code ILIKE ${p} OR r.system->>'gpu' ILIKE ${p} OR r.system->>'os' ILIKE ${p}
                  OR r.game->>'place' ILIKE ${p} OR r.game->>'scene' ILIKE ${p} OR r.game->>'hero' ILIKE ${p})`)
    }
    params.push(50, page * 50)
    const { rows: reports } = await db.query(
      `SELECT ${LIST_COLS} FROM bug_reports r LEFT JOIN bug_reports d ON d.id = r.duplicate_of
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY r.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)

    const { rows: counts } = await db.query<{ status: string; n: number }>(
      `SELECT status, COUNT(*)::int AS n FROM bug_reports GROUP BY status`)
    const { rows: versions } = await db.query<{ v: string }>(
      `SELECT game_version AS v FROM bug_reports GROUP BY game_version ORDER BY MAX(created_at) DESC LIMIT 30`)
    const byStatus: Record<string, number> = { new: 0, seen: 0, fixed: 0, duplicate: 0 }
    for (const c of counts) byStatus[c.status] = c.n
    return reply.send({
      reports,
      counts: { ...byStatus, all: Object.values(byStatus).reduce((a, b) => a + b, 0) },
      versions: versions.map((v) => v.v),
    })
  })

  app.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    if (!UUID_RE.test(id)) return reply.code(404).send({ error: 'Report not found', code: 'BUG_REPORT_NOT_FOUND' })
    const { rows } = await db.query(
      `SELECT ${LIST_COLS}, r.description, r.steps, r.contact, r.system, r.log, r.note, r.duplicate_of,
              r.updated_at::text AS updated_at
         FROM bug_reports r LEFT JOIN bug_reports d ON d.id = r.duplicate_of WHERE r.id = $1`, [id])
    if (!rows[0]) return reply.code(404).send({ error: 'Report not found', code: 'BUG_REPORT_NOT_FOUND' })
    const { rows: dups } = await db.query<{ id: string; code: string }>(
      `SELECT id, code FROM bug_reports WHERE duplicate_of = $1 ORDER BY created_at`, [id])
    return reply.send({ report: rows[0], duplicates: dups })
  })

  app.get('/:id/screenshot', async (request, reply) => {
    const { id } = request.params as { id: string }
    if (!UUID_RE.test(id)) return reply.code(404).send({ error: 'Screenshot not found', code: 'BUG_REPORT_NOT_FOUND' })
    const { rows } = await db.query<{ screenshot: Buffer | null; screenshot_type: string | null }>(
      `SELECT screenshot, screenshot_type FROM bug_reports WHERE id = $1`, [id])
    const r = rows[0]
    if (!r?.screenshot) return reply.code(404).send({ error: 'Screenshot not found', code: 'BUG_REPORT_NOT_FOUND' })
    return reply
      .header('Content-Type', r.screenshot_type === 'image/png' ? 'image/png' : 'image/jpeg')
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(r.screenshot)
  })

  app.patch('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    if (!UUID_RE.test(id)) return reply.code(404).send({ error: 'Report not found', code: 'BUG_REPORT_NOT_FOUND' })
    const b = (request.body ?? {}) as Record<string, unknown>

    const { rows: cur } = await db.query<{ code: string; status: BugStatus; duplicate_of: string | null; fixed_in: string | null; note: string | null }>(
      `SELECT code, status, duplicate_of, fixed_in, note FROM bug_reports WHERE id = $1`, [id])
    if (!cur[0]) return reply.code(404).send({ error: 'Report not found', code: 'BUG_REPORT_NOT_FOUND' })
    const next = { ...cur[0] }

    if (b.status !== undefined) {
      if (typeof b.status !== 'string' || !(STATUSES as readonly string[]).includes(b.status)) {
        return reply.code(400).send({ error: 'Unknown status', code: 'BUG_REPORT_BAD_STATUS' })
      }
      next.status = b.status as BugStatus
    }
    if (b.fixed_in !== undefined) {
      const v = typeof b.fixed_in === 'string' ? b.fixed_in.trim().slice(0, 32) : ''
      next.fixed_in = v || null
    }
    if (b.note !== undefined) {
      const v = typeof b.note === 'string' ? b.note.trim().slice(0, 4000) : ''
      next.note = v || null
    }
    if (b.duplicate_of !== undefined) next.duplicate_of = typeof b.duplicate_of === 'string' && b.duplicate_of ? b.duplicate_of : null
    // L'équipe tape le numéro montré au joueur (WL-7K3F) : on retrouve le rapport
    if (typeof b.duplicate_code === 'string' && b.duplicate_code.trim()) {
      const { rows: byCode } = await db.query<{ id: string }>(
        `SELECT id FROM bug_reports WHERE code = $1`, [b.duplicate_code.trim().toUpperCase().slice(0, 16)])
      if (!byCode[0]) return reply.code(400).send({ error: 'No report with this number', code: 'BUG_REPORT_BAD_DUPLICATE' })
      next.duplicate_of = byCode[0].id
    }

    if (next.status === 'duplicate') {
      if (!next.duplicate_of || !UUID_RE.test(next.duplicate_of) || next.duplicate_of === id) {
        return reply.code(400).send({ error: 'A duplicate must point to another report', code: 'BUG_REPORT_BAD_DUPLICATE' })
      }
      // Toujours vers l'original : un doublon d'un doublon remonte à sa source
      const { rows: t } = await db.query<{ id: string; duplicate_of: string | null }>(
        `SELECT id, duplicate_of FROM bug_reports WHERE id = $1`, [next.duplicate_of])
      if (!t[0]) return reply.code(400).send({ error: 'The original report does not exist', code: 'BUG_REPORT_BAD_DUPLICATE' })
      if (t[0].duplicate_of) next.duplicate_of = t[0].duplicate_of
      if (next.duplicate_of === id) return reply.code(400).send({ error: 'A report cannot duplicate itself', code: 'BUG_REPORT_BAD_DUPLICATE' })
    } else {
      next.duplicate_of = null
    }
    if (next.status !== 'fixed') next.fixed_in = null

    await db.query(
      `UPDATE bug_reports SET status = $2, fixed_in = $3, duplicate_of = $4, note = $5, updated_at = NOW() WHERE id = $1`,
      [id, next.status, next.fixed_in, next.duplicate_of, next.note])
    // Ce rapport devient un doublon : ceux qui pointaient vers lui suivent vers l'original
    if (next.status === 'duplicate' && next.duplicate_of) {
      await db.query(`UPDATE bug_reports SET duplicate_of = $2, updated_at = NOW() WHERE duplicate_of = $1`, [id, next.duplicate_of])
    }
    if (next.status !== cur[0].status) {
      await logAction(request.user!.userId, 'bug_report_status', 'bug_report', id, cur[0].code,
        { from: cur[0].status, to: next.status, fixed_in: next.fixed_in }).catch(() => {})
    }
    return reply.send({ ok: true, status: next.status, fixed_in: next.fixed_in, duplicate_of: next.duplicate_of, note: next.note })
  })

  app.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    if (!UUID_RE.test(id)) return reply.code(404).send({ error: 'Report not found', code: 'BUG_REPORT_NOT_FOUND' })
    const { rows } = await db.query<{ code: string }>(`DELETE FROM bug_reports WHERE id = $1 RETURNING code`, [id])
    if (!rows[0]) return reply.code(404).send({ error: 'Report not found', code: 'BUG_REPORT_NOT_FOUND' })
    await logAction(request.user!.userId, 'bug_report_delete', 'bug_report', id, rows[0].code).catch(() => {})
    return reply.send({ ok: true })
  })
}
