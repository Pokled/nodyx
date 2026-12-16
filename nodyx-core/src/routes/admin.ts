/**
 * NODYX — Admin routes
 * All routes require owner or admin role (adminOnly middleware).
 * Prefix: /api/v1/admin
 */

import { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { db, redis } from '../config/database'
import { maskEmail } from '../utils/maskEmail'
import { adminOnly } from '../middleware/adminOnly'
import { validate } from '../middleware/validate'
import { rateLimit } from '../middleware/rateLimit'
import * as ChannelModel from '../models/channel'
import { generateCategorySlug } from '../models/community'
import { io } from '../socket/io'
import { invalidateUserSessions } from './auth'
import { isSmtpConfigured, sendPasswordResetEmail } from '../services/emailService'
import { resolveServerLocale } from '../i18n/serverStrings'
import { scanBuffer } from '../services/fileScanner'
import { NODYX_VERSION } from '../utils/version'
import { randomUUID, createHash, randomBytes } from 'crypto'
import { createWriteStream, mkdirSync } from 'fs'
import { pipeline } from 'stream/promises'
import path from 'path'
import { getClientIp } from '../utils/clientIp'
import { buildMemberFile } from '../services/memberFile'
import * as NotificationModel from '../models/notification'
import { requirePermission, requireAnyPermission, requireStaff } from '../middleware/permissions'
import { invalidatePermissions, rankOf, outranks, type MemberAccess } from '../services/permissions'

// Garde-fou de rang des actions sur un membre : un admin ou le propriétaire
// peut viser tout le monde sauf le propriétaire (vérifié à part) ; en dessous,
// on ne vise qu'un rang STRICTEMENT inférieur au sien.
function mayTarget(actor: MemberAccess | undefined, targetRole: string | null | undefined): boolean {
  if (!actor) return false
  return actor.rank >= rankOf('admin') || outranks(actor, targetRole)
}
import { countActiveMembers, ACTIVE_MEMBERS_FROM } from '../models/memberCount'
import { restoreAfterBan } from '../services/octoguard/bans'
import { newBugReportsCount } from '../services/bugReportsGate'

// Les couleurs du bandeau d'annonce (la barre du haut ne sait en dessiner aucune autre)
const ANNOUNCEMENT_COLORS: readonly string[] = ['indigo', 'amber', 'green', 'red', 'sky', 'rose']
const ANNOUNCEMENT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const UPLOADS_DIR = path.join(process.cwd(), 'uploads')
const ALLOWED_MIME_BRANDING = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

// ── Resolve instance community (cached) ──────────────────────────────────────

let _communityId: string | null = null

export async function getCommunityId(): Promise<string | null> {
  if (_communityId) return _communityId
  const slug = process.env.NODYX_COMMUNITY_SLUG
  if (slug) {
    const { rows } = await db.query(`SELECT id FROM communities WHERE slug = $1`, [slug])
    if (rows[0]) { _communityId = rows[0].id; return _communityId }
  }
  const { rows } = await db.query(`SELECT id FROM communities ORDER BY created_at ASC LIMIT 1`)
  if (rows[0]) { _communityId = rows[0].id; return _communityId }
  return null
}

// ── Schemas ──────────────────────────────────────────────────────────────────

const PatchModuleBody = z.object({
  enabled: z.boolean().optional(),
  config:  z.record(z.string(), z.unknown()).optional(),
})

const PatchMemberBody = z.object({
  role: z.enum(['admin', 'moderator', 'member']).optional(),
})

const PatchThreadBody = z.object({
  is_pinned:   z.boolean().optional(),
  is_locked:   z.boolean().optional(),
  category_id: z.string().uuid().optional(),
})

const PatchCategoryBody = z.object({
  name:          z.string().min(1).max(100).optional(),
  description:   z.string().max(500).optional(),
  position:      z.number().int().min(0).optional(),
  parent_id:     z.string().uuid().nullable().optional(),
  post_min_role: z.enum(['member', 'moderator', 'admin', 'owner']).optional(),
})

const HexColor    = z.string().regex(/^#[0-9A-Fa-f]{6}$/)
// icon_emoji accepte soit un emoji brut, soit un identifiant
// d'icône bibliothèque ('lucide:hash', 'twemoji:flag-france', etc.)
const EmojiIcon   = z.string().min(1).max(64)

const CreateChannelBody = z.object({
  name:           z.string().min(1).max(100),
  description:    z.string().max(500).optional(),
  type:           z.enum(['text', 'voice']).optional(),
  name_color:     HexColor.nullable().optional(),
  name_bold:      z.boolean().optional(),
  name_italic:    z.boolean().optional(),
  name_underline: z.boolean().optional(),
  icon_emoji:     EmojiIcon.nullable().optional(),
})

const UpdateChannelBody = z.object({
  name:           z.string().min(1).max(100).optional(),
  description:    z.string().max(500).nullable().optional(),
  name_color:     HexColor.nullable().optional(),
  name_bold:      z.boolean().optional(),
  name_italic:    z.boolean().optional(),
  name_underline: z.boolean().optional(),
  icon_emoji:     EmojiIcon.nullable().optional(),
})

const ReorderChannelsBody = z.object({ ids: z.array(z.string().uuid()).min(1) })

// ── Audit log helper ──────────────────────────────────────────────────────────

export async function logAction(
  actorId: string,
  action: string,
  targetType: string | null,
  targetId: string | null,
  targetLabel: string | null,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  try {
    const { rows } = await db.query(`SELECT username FROM users WHERE id = $1`, [actorId])
    const actorUsername = rows[0]?.username ?? 'unknown'
    await db.query(
      `INSERT INTO admin_audit_log (actor_id, actor_username, action, target_type, target_id, target_label, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [actorId, actorUsername, action, targetType, targetId, targetLabel, JSON.stringify(metadata)]
    )
  } catch { /* never fail the main operation */ }
}

// ── Routes ───────────────────────────────────────────────────────────────────

export default async function adminRoutes(app: FastifyInstance) {

  // ── Mes droits dans l'administration ───────────────────────────────────────
  // Ouvert à toute l'équipe (au moins une permission) : l'interface admin s'en
  // sert pour n'afficher que les pages auxquelles on a droit (D3).
  app.get('/me', {
    preHandler: [rateLimit, requireStaff],
  }, async (request, reply) => {
    const access = request.access!
    // Dossiers en attente dans la file de signalements : le compteur du menu
    // (dossiers ouverts + contenus retenus à relire, cran « Retenir »)
    let open_reports: number | null = null
    let held_pending: number | null = null
    if (access.permissions.includes('moderate_members') || access.permissions.includes('manage_octoguard')) {
      const { rows } = await db.query<{ n: number; h: number }>(
        `SELECT (SELECT COUNT(DISTINCT (target_type, target_id)) FROM reports WHERE status = 'open')::int AS n,
                (SELECT COUNT(*) FROM octoguard_held WHERE status = 'pending')::int AS h`)
      held_pending = rows[0]?.h ?? 0
      open_reports = (rows[0]?.n ?? 0) + held_pending
    }
    // Rapports de bug d'un jeu : seulement si la porte est ouverte, et pour les admins
    const isAdmin = access.role === 'owner' || access.role === 'admin'
    const bug_reports_new = isAdmin ? await newBugReportsCount() : null
    return reply.send({ role: access.role, permissions: access.permissions, open_reports, held_pending, bug_reports_new })
  })

  // ── Dashboard stats ────────────────────────────────────────────────────────

  app.get('/stats', {
    preHandler: [rateLimit, requireStaff],
  }, async (_req, reply) => {
    const communityId = await getCommunityId()

    const [members, usersRes, threadsRes, postsRes, catRes, presenceSockets,
           eventsRes, pollsRes, assetsRes, chatRes, dmRes] = await Promise.all([
      // Les membres : la définition unique de l'instance (models/memberCount.ts).
      countActiveMembers(),
      // Les comptes : toutes les lignes de users, bots, bannis et inscriptions
      // non validées comprises. Un chiffre technique, PAS le nombre de membres.
      db.query(`SELECT COUNT(*)::int AS total,
                       COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days')::int AS new_this_week
                FROM users`),
      db.query(`SELECT COUNT(*)::int AS total,
                       COUNT(*) FILTER (WHERE t.created_at > NOW() - INTERVAL '7 days')::int AS new_this_week,
                       COUNT(*) FILTER (WHERE t.is_locked = true)::int AS locked,
                       COUNT(*) FILTER (WHERE t.is_pinned = true)::int AS pinned
                FROM threads t
                JOIN categories c ON c.id = t.category_id
                WHERE c.community_id = $1`, [communityId]),
      db.query(`SELECT COUNT(*)::int AS total,
                       COUNT(*) FILTER (WHERE p.created_at > NOW() - INTERVAL '7 days')::int AS new_this_week
                FROM posts p
                JOIN threads t ON t.id = p.thread_id
                JOIN categories c ON c.id = t.category_id
                WHERE c.community_id = $1`, [communityId]),
      db.query(`SELECT COUNT(*)::int AS total FROM categories WHERE community_id = $1`, [communityId]),
      io ? io.in('presence').fetchSockets() : Promise.resolve([]),
      // Events
      db.query(`SELECT COUNT(*)::int AS total,
                       COUNT(*) FILTER (WHERE starts_at >= NOW() AND is_cancelled = false)::int AS upcoming
                FROM events`).catch(() => ({ rows: [{ total: 0, upcoming: 0 }] })),
      // Polls
      db.query(`SELECT COUNT(*)::int AS total,
                       COUNT(*) FILTER (WHERE closed_at IS NULL)::int AS open
                FROM polls`).catch(() => ({ rows: [{ total: 0, open: 0 }] })),
      // Assets
      db.query(`SELECT COUNT(*)::int AS total
                FROM community_assets
                WHERE is_public = true AND is_banned = false`).catch(() => ({ rows: [{ total: 0 }] })),
      // Chat messages
      db.query(`SELECT COUNT(*)::int AS total,
                       COUNT(*) FILTER (WHERE cm.created_at > NOW() - INTERVAL '7 days')::int AS new_this_week
                FROM channel_messages cm
                JOIN channels ch ON ch.id = cm.channel_id
                WHERE ch.community_id = $1`, [communityId]).catch(() => ({ rows: [{ total: 0, new_this_week: 0 }] })),
      // DM conversations
      db.query(`SELECT COUNT(*)::int AS total FROM dm_conversations`).catch(() => ({ rows: [{ total: 0 }] })),
    ])

    const seenOnline = new Set<string>()
    for (const s of presenceSockets) { if (s.data.userId) seenOnline.add(s.data.userId) }

    // Activity by day — last 7 days, one row per day even when empty.
    // Before: only days with forum posts were returned (signups on a day without
    // posts vanished), chat was never counted, and DATE() came back as a JS Date
    // whose toISOString() shifts by one day on a server not running in UTC.
    // `day` is now text (YYYY-MM-DD), so no timezone conversion can touch it.
    // Each table is read once over the whole window, then grouped by day
    // (a subquery per day read ~6x more pages on nodyx.org, for the same result).
    const activityRes = await db.query(
      `WITH days AS (
         SELECT generate_series(CURRENT_DATE - 6, CURRENT_DATE, interval '1 day')::date AS day
       ), p AS (
         SELECT p.created_at::date AS day, COUNT(*)::int AS n
           FROM posts p
           JOIN threads t ON t.id = p.thread_id
           JOIN categories c ON c.id = t.category_id
          WHERE c.community_id = $1 AND p.created_at >= CURRENT_DATE - 6
          GROUP BY 1
       ), cm AS (
         SELECT cm.created_at::date AS day, COUNT(*)::int AS n
           FROM channel_messages cm
           JOIN channels ch ON ch.id = cm.channel_id
          WHERE ch.community_id = $1 AND cm.is_deleted = false
            AND cm.created_at >= CURRENT_DATE - 6
          GROUP BY 1
       ), m AS (
         SELECT joined_at::date AS day, COUNT(*)::int AS n
           FROM community_members
          WHERE community_id = $1 AND joined_at >= CURRENT_DATE - 6
          GROUP BY 1
       )
       SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
              COALESCE(p.n, 0)  AS posts,
              COALESCE(cm.n, 0) AS chat_messages,
              COALESCE(m.n, 0)  AS new_members
         FROM days
         LEFT JOIN p  ON p.day  = days.day
         LEFT JOIN cm ON cm.day = days.day
         LEFT JOIN m  ON m.day  = days.day
        ORDER BY days.day ASC`,
      [communityId]
    ).catch(() => ({ rows: [] as any[] }))

    const activity = activityRes.rows.map((r: any) => ({
      day: r.day,
      posts: r.posts,
      chat_messages: r.chat_messages,
      new_members: r.new_members,
    }))

    // Top contributors (last 30 days)
    const topContribRes = await db.query(
      `SELECT u.username, u.avatar, COUNT(p.id)::int AS post_count
       FROM posts p
       JOIN users u ON u.id = p.author_id
       JOIN threads t ON t.id = p.thread_id
       JOIN categories c ON c.id = t.category_id
       WHERE c.community_id = $1 AND p.created_at > NOW() - INTERVAL '30 days'
       GROUP BY u.id, u.username, u.avatar
       ORDER BY post_count DESC
       LIMIT 5`,
      [communityId]
    ).catch(() => ({ rows: [] as any[] }))

    // Recent registrations (last 5)
    const recentMembersRes = await db.query(
      // L'adresse ne sort PAS du tableau de bord : on veut y voir qui vient
      // d'arriver, pas son courriel. Ouvrir cette page en direct diffusait
      // les adresses des membres.
      // Mêmes membres que le compteur (ni bot, ni banni).
      `SELECT u.username, u.avatar, cm.joined_at, cm.role
       ${ACTIVE_MEMBERS_FROM}
         AND cm.community_id = $1
       ORDER BY cm.joined_at DESC
       LIMIT 5`,
      [communityId]
    ).catch(() => ({ rows: [] as any[] }))

    return reply.send({
      members,
      users:    usersRes.rows[0],
      threads:  threadsRes.rows[0],
      posts:    postsRes.rows[0],
      categories: catRes.rows[0],
      online:   seenOnline.size,
      events:   eventsRes.rows[0],
      polls:    pollsRes.rows[0],
      assets:   assetsRes.rows[0],
      chat:     chatRes.rows[0],
      dms:      dmRes.rows[0],
      activity_last_7_days: activity,
      top_contributors:     topContribRes.rows,
      recent_members:       recentMembersRes.rows,
    })
  })

  // ── Members ────────────────────────────────────────────────────────────────

  app.get('/members', {
    preHandler: [rateLimit, requireAnyPermission('moderate_members', 'ban_members', 'manage_grades')],
  }, async (_req, reply) => {
    const communityId = await getCommunityId()

    // Les compteurs se calculent en UN passage par table, regroupé par auteur, au lieu de
    // deux sous-requêtes PAR MEMBRE (20/11 : 40 ms -> 2,5 ms sur nodyx.org, 153 membres,
    // résultats identiques vérifiés sur les 4 instances ; l'écart grandit avec le forum).
    const { rows } = await db.query(
      `WITH tc AS (
         SELECT t.author_id, COUNT(*)::int AS n FROM threads t
           JOIN categories c ON c.id = t.category_id
          WHERE c.community_id = $1 GROUP BY t.author_id
       ), pc AS (
         SELECT p.author_id, COUNT(*)::int AS n FROM posts p
           JOIN threads t ON t.id = p.thread_id
           JOIN categories c ON c.id = t.category_id
          WHERE c.community_id = $1 GROUP BY p.author_id
       )
       SELECT
         cm.user_id, cm.role, cm.joined_at,
         u.username, u.email, u.avatar, u.created_at AS registered_at,
         cg.id   AS grade_id,
         cg.name AS grade_name,
         cg.color AS grade_color,
         COALESCE(tc.n, 0) AS thread_count,
         COALESCE(pc.n, 0) AS post_count
       FROM community_members cm
       JOIN users u ON u.id = cm.user_id
       LEFT JOIN community_grades cg ON cg.id = cm.grade_id
       LEFT JOIN tc ON tc.author_id = cm.user_id
       LEFT JOIN pc ON pc.author_id = cm.user_id
       WHERE cm.community_id = $1
         AND u.is_system = false
         AND NOT EXISTS (
           SELECT 1 FROM community_bans cb
           WHERE cb.community_id = $1 AND cb.user_id = cm.user_id
         )
       ORDER BY
         CASE cm.role
           WHEN 'owner'     THEN 1
           WHEN 'admin'     THEN 2
           WHEN 'moderator' THEN 3
           ELSE 4
         END,
         cm.joined_at ASC`,
      [communityId]
    )

    // L'adresse part MASQUEE. Le masquage se fait ici, au serveur, et pas a
    // l'affichage : une adresse qui ne quitte pas la base ne peut pas fuir par
    // une capture d'ecran, un journal de navigateur ou un partage de session.
    // Un admin qui a besoin de l'adresse complete la demande par la route
    // dediee, et cette demande est tracee.
    const members = (rows as Array<Record<string, unknown>>).map((m) => ({
      ...m,
      email: maskEmail(m.email as string | null),
    }))

    return reply.send({ members })
  })

  app.patch('/members/:userId', {
    preHandler: [rateLimit, adminOnly, validate({ body: PatchMemberBody })],
  }, async (request, reply) => {
    const { userId }  = request.params as { userId: string }
    const body        = request.body as z.infer<typeof PatchMemberBody>
    const communityId = await getCommunityId()
    const adminUser   = (request as any).user as { userId: string }

    // Cannot change owner's role
    const { rows: check } = await db.query(
      `SELECT cm.role, u.username FROM community_members cm JOIN users u ON u.id = cm.user_id WHERE cm.community_id = $1 AND cm.user_id = $2`,
      [communityId, userId]
    )
    if (!check[0]) return reply.code(404).send({ error: 'Member not found' })
    if (check[0].role === 'owner') return reply.code(403).send({ error: 'Cannot change owner role' })

    if (body.role) {
      await db.query(
        `UPDATE community_members SET role = $1 WHERE community_id = $2 AND user_id = $3`,
        [body.role, communityId, userId]
      )
      await invalidatePermissions(communityId)
      logAction(adminUser.userId, 'change_role', 'user', userId, check[0].username,
        { old_role: check[0].role, new_role: body.role })
    }

    return reply.send({ ok: true })
  })

  // ── GET /api/v1/admin/members/:userId/email ─────────────────────────────
  //
  // Reveler une adresse est une ACTION, et elle est tracee.
  //
  // Un admin garde le pouvoir de voir une adresse quand il en a besoin, pour
  // un support ou un bannissement. Mais ce n'est plus quelque chose qui
  // s'affiche par accident sur une capture d'ecran : c'est un geste
  // deliberе, et le journal d'audit garde qui l'a fait et pour qui. Ca protege
  // le membre, et ca protege aussi l'admin.
  app.get('/members/:userId/email', { preHandler: [rateLimit, adminOnly] }, async (request, reply) => {
    const { userId }  = request.params as { userId: string }
    const adminUser   = (request as any).user as { userId: string }

    // Un identifiant malforme se refuse ICI. Sans ce garde, PostgreSQL leve sur
    // le transtypage et la route rend un 500, ce qui fait passer une faute
    // d'appel pour une panne du serveur. Vu en production avec un `undefined`.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId ?? '')) {
      return reply.code(400).send({ error: 'Identifiant de membre invalide', code: 'INVALID_USER_ID' })
    }

    const { rows } = await db.query(`SELECT username, email FROM users WHERE id = $1`, [userId])
    const target = rows[0] as { username: string; email: string } | undefined
    if (!target) return reply.code(404).send({ error: 'Membre introuvable', code: 'MEMBER_NOT_FOUND' })

    await logAction(adminUser.userId, 'reveal_email', 'user', userId, target.username)

    return reply.send({ email: target.email })
  })

  // POST /api/v1/admin/members/:userId/reset-link
  // Génère un lien de réinitialisation de mot de passe pour un membre.
  // Utile quand le SMTP n'est pas configuré — l'admin envoie le lien manuellement.
  //
  // Ce lien ouvre le compte de la personne visée : il faut donc être STRICTEMENT
  // au-dessus d'elle (un admin vise un modérateur ou un membre, le propriétaire
  // vise aussi les admins), jamais le propriétaire, jamais soi-même. Chaque lien
  // fabriqué est noté dans le journal de l'équipe.
  app.post('/members/:userId/reset-link', {
    preHandler: [rateLimit, adminOnly],
  }, async (request, reply) => {
    const { userId } = request.params as { userId: string }
    if (!UuidParam.test(userId ?? '')) return reply.code(400).send({ error: 'Invalid user id', code: 'VALIDATION_ERROR' })
    const actorId     = request.user!.userId
    const communityId = await getCommunityId()

    const { rows: userRows } = await db.query<{ id: string; username: string; email: string; locale: string | null; role: string | null }>(
      `SELECT u.id, u.username, u.email, u.locale, cm.role
         FROM users u
         LEFT JOIN community_members cm ON cm.user_id = u.id AND cm.community_id = $1
        WHERE u.id = $2 AND u.is_system = false AND u.deleted_at IS NULL`,
      [communityId, userId]
    )
    if (!userRows[0]) return reply.code(404).send({ error: 'User not found', code: 'NOT_FOUND' })

    const user = userRows[0]
    const { rows: actorRows } = await db.query<{ role: string }>(
      `SELECT role FROM community_members WHERE community_id = $1 AND user_id = $2`,
      [communityId, actorId]
    )
    if (userId === actorId || user.role === 'owner' || rankOf(actorRows[0]?.role) <= rankOf(user.role)) {
      return reply.code(403).send({ error: 'Cannot act on a member of equal or higher rank', code: 'RANK_TOO_LOW' })
    }

    // Invalider les tokens existants non utilisés
    await db.query(
      `DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL`,
      [userId]
    )

    const rawToken  = randomBytes(32).toString('hex')
    const tokenHash = createHash('sha256').update(rawToken).digest('hex')
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000) // 1h

    await db.query(
      `INSERT INTO password_resets (user_id, token_hash, expires_at, ip_address)
       VALUES ($1, $2, $3, $4)`,
      [userId, tokenHash, expiresAt, getClientIp(request)]
    )

    const resetUrl = `${process.env.FRONTEND_URL}/reset-password/${rawToken}`

    let emailSent = false
    if (isSmtpConfigured()) {
      try {
        const locale = resolveServerLocale(user.locale, process.env.NODYX_COMMUNITY_LANGUAGE)
        await sendPasswordResetEmail({ to: user.email, username: user.username, resetUrl, locale })
        emailSent = true
      } catch {
        // SMTP configuré mais échec — on retourne quand même le lien
      }
    }

    logAction(actorId, 'reset_link', 'user', userId, user.username, { email_sent: emailSent })

    return reply.send({
      username:   user.username,
      email:      user.email,
      reset_url:  resetUrl,
      expires_at: expiresAt.toISOString(),
      email_sent: emailSent,
    })
  })

  // Kick member from community (not a full ban — can re-join if public)
  app.delete('/members/:userId', {
    preHandler: [rateLimit, requirePermission('moderate_members')],
  }, async (request, reply) => {
    const { userId }  = request.params as { userId: string }
    const communityId = await getCommunityId()
    const adminUser   = (request as any).user as { userId: string }

    const { rows: check } = await db.query(
      `SELECT cm.role, u.username FROM community_members cm JOIN users u ON u.id = cm.user_id WHERE cm.community_id = $1 AND cm.user_id = $2`,
      [communityId, userId]
    )
    if (!check[0]) return reply.code(404).send({ error: 'Member not found' })
    if (check[0].role === 'owner') return reply.code(403).send({ error: 'Cannot kick the owner' })
    // Garde-fou de rang : sous le rang d'admin, on ne vise qu'un rang inférieur
    if (!mayTarget(request.access, check[0].role)) {
      return reply.code(403).send({ error: 'Cannot act on a member of equal or higher rank', code: 'RANK_TOO_LOW' })
    }

    await db.query(
      `DELETE FROM community_members WHERE community_id = $1 AND user_id = $2`,
      [communityId, userId]
    )
    await invalidatePermissions(communityId)
    logAction(adminUser.userId, 'kick_member', 'user', userId, check[0].username, {})
    return reply.send({ ok: true })
  })

  // ── Fiche membre (CDC modération, E3) ──────────────────────────────────────

  const UuidParam = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

  // Tout ce que l'équipe sait d'un membre, en une fiche
  app.get('/members/:userId/file', {
    preHandler: [rateLimit, requireAnyPermission('moderate_members', 'ban_members')],
  }, async (request, reply) => {
    const { userId } = request.params as { userId: string }
    if (!UuidParam.test(userId)) return reply.code(400).send({ error: 'Invalid user id', code: 'VALIDATION_ERROR' })
    const file = await buildMemberFile((await getCommunityId())!, userId)
    if (!file) return reply.code(404).send({ error: 'Member not found', code: 'NOT_FOUND' })
    return reply.send(file)
  })

  // Note de l'équipe (D5 : jamais visible du membre, effacée avec son compte)
  app.post('/members/:userId/notes', {
    preHandler: [rateLimit, requirePermission('moderate_members'), validate({ body: z.object({ body: z.string().trim().min(1).max(2000) }) })],
  }, async (request, reply) => {
    const { userId } = request.params as { userId: string }
    if (!UuidParam.test(userId)) return reply.code(400).send({ error: 'Invalid user id', code: 'VALIDATION_ERROR' })
    const { body } = request.body as { body: string }
    const { rows } = await db.query(
      `INSERT INTO member_notes (community_id, user_id, author_id, body)
       SELECT $1, u.id, $3, $4 FROM users u WHERE u.id = $2
       RETURNING id, created_at::text AS created_at`,
      [await getCommunityId(), userId, request.user!.userId, body]
    )
    if (!rows[0]) return reply.code(404).send({ error: 'Member not found', code: 'NOT_FOUND' })
    return reply.code(201).send({ note: rows[0] })
  })

  // Supprimer une note : son auteur, ou un admin
  app.delete('/members/:userId/notes/:noteId', {
    preHandler: [rateLimit, requirePermission('moderate_members')],
  }, async (request, reply) => {
    const { userId, noteId } = request.params as { userId: string; noteId: string }
    if (!UuidParam.test(userId) || !UuidParam.test(noteId)) return reply.code(400).send({ error: 'Invalid id', code: 'VALIDATION_ERROR' })
    const isAdmin = (request.access?.rank ?? -1) >= rankOf('admin')
    const { rowCount } = await db.query(
      `DELETE FROM member_notes
        WHERE id = $1 AND user_id = $2 AND community_id = $3 AND ($4 OR author_id = $5)`,
      [noteId, userId, await getCommunityId(), isAdmin, request.user!.userId]
    )
    if (!rowCount) return reply.code(404).send({ error: 'Note not found', code: 'NOT_FOUND' })
    return reply.send({ ok: true })
  })

  // Avertir : le membre reçoit le motif en notification, l'avertissement entre
  // dans sa fiche (et compte pour l'escalade d'OctoGuard).
  app.post('/members/:userId/warn', {
    preHandler: [rateLimit, requirePermission('moderate_members'), validate({ body: z.object({ reason: z.string().trim().min(3).max(500) }) })],
  }, async (request, reply) => {
    const { userId } = request.params as { userId: string }
    if (!UuidParam.test(userId)) return reply.code(400).send({ error: 'Invalid user id', code: 'VALIDATION_ERROR' })
    const { reason } = request.body as { reason: string }
    const communityId = await getCommunityId()
    const { rows: target } = await db.query<{ role: string | null; username: string }>(
      `SELECT cm.role, u.username FROM users u
       LEFT JOIN community_members cm ON cm.user_id = u.id AND cm.community_id = $1
       WHERE u.id = $2 AND u.is_system = false`, [communityId, userId])
    if (!target[0]) return reply.code(404).send({ error: 'Member not found', code: 'NOT_FOUND' })
    if (target[0].role === 'owner' || !mayTarget(request.access, target[0].role) || userId === request.user!.userId) {
      return reply.code(403).send({ error: 'Cannot act on a member of equal or higher rank', code: 'RANK_TOO_LOW' })
    }
    const { rows } = await db.query(
      `INSERT INTO octoguard_warns (user_id, reason, issued_by) VALUES ($1, $2, $3)
       RETURNING id, created_at::text AS created_at`,
      [userId, reason, request.user!.userId]
    )
    logAction(request.user!.userId, 'warn_user', 'user', userId, target[0].username, { reason })
    try {
      // warn_id : l'écran du membre y accroche « Contester » (OctoGuard lot 8)
      await NotificationModel.create({ user_id: userId, type: 'moderation_warning', meta: { reason, warn_id: rows[0].id } })
      if (io) {
        const count = await NotificationModel.getUnreadCount(userId)
        io.to(`user:${userId}`).emit('notification:new', { unreadCount: count })
      }
    } catch { /* la notification ne bloque jamais l'avertissement */ }
    return reply.code(201).send({ warn: rows[0] })
  })

  // ── Bans ───────────────────────────────────────────────────────────────────

  // GET /api/v1/admin/bans — list banned users
  app.get('/bans', {
    preHandler: [rateLimit, requirePermission('ban_members')],
  }, async (_req, reply) => {
    const communityId = await getCommunityId()
    const { rows } = await db.query(
      `SELECT
         cb.user_id, cb.banned_at, cb.reason,
         u.username, u.email, u.avatar,
         bu.username AS banned_by_username
       FROM community_bans cb
       JOIN users u  ON u.id  = cb.user_id
       LEFT JOIN users bu ON bu.id = cb.banned_by
       WHERE cb.community_id = $1
       ORDER BY cb.banned_at DESC`,
      [communityId]
    )
    // Même règle que GET /members (#540) : l'adresse part masquée, le geste
    // de la révéler passe par GET /members/:userId/email et laisse une trace
    // d'audit. Cette route servait l'adresse en clair, angle mort du fix #540
    // qui n'avait couvert que le tableau de bord et la liste des membres.
    const bans = (rows as Array<Record<string, unknown>>).map((b) => ({
      ...b,
      email: maskEmail(b.email as string | null),
    }))
    return reply.send(bans)
  })

  // POST /api/v1/admin/members/:userId/ban — ban member (kick + blacklist)
  app.post('/members/:userId/ban', {
    preHandler: [rateLimit, requirePermission('ban_members')],
  }, async (request, reply) => {
    const { userId }  = request.params as { userId: string }
    const communityId = await getCommunityId()
    const adminUser   = (request as any).user as { userId: string }
    const body        = (request.body ?? {}) as { reason?: string; ban_ip?: boolean; ban_email?: boolean }

    // Fetch user info (role + registration_ip + last_seen_ip + email)
    const { rows: userRows } = await db.query(
      `SELECT u.username, u.email, u.registration_ip, u.last_seen_ip,
              cm.role
       FROM users u
       LEFT JOIN community_members cm ON cm.community_id = $1 AND cm.user_id = u.id
       WHERE u.id = $2`,
      [communityId, userId]
    )
    if (!userRows[0]) return reply.code(404).send({ error: 'User not found' })
    if (userRows[0].role === 'owner') return reply.code(403).send({ error: 'Cannot ban the owner' })
    if (!mayTarget(request.access, userRows[0].role)) {
      return reply.code(403).send({ error: 'Cannot act on a member of equal or higher rank', code: 'RANK_TOO_LOW' })
    }

    const { username: targetUsername, email, registration_ip, last_seen_ip } = userRows[0]

    // Insert community ban (upsert — idempotent)
    await db.query(
      `INSERT INTO community_bans (community_id, user_id, banned_by, reason)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (community_id, user_id) DO UPDATE SET reason = EXCLUDED.reason, banned_by = EXCLUDED.banned_by, banned_at = now(),
         expires_at = NULL`,
      [communityId, userId, adminUser.userId, body.reason ?? null]
    )
    // Remove from members if still present
    await db.query(
      `DELETE FROM community_members WHERE community_id = $1 AND user_id = $2`,
      [communityId, userId]
    )
    await invalidatePermissions(communityId)

    // Optional: ban IP — jamais une adresse interne/loopback. On préfère
    // last_seen_ip (vraie adresse captée au login) à registration_ip, qui vaut
    // 127.0.0.1 pour tout le monde depuis la bascule tunnel. Quand aucune
    // adresse publique n'est connue, on le signale au lieu de prétendre.
    const PROTECTED_IPS = ['127.0.0.1', '::1', '0.0.0.0', 'localhost']
    const banCandidateIp = [last_seen_ip, registration_ip]
      .find(ip => ip && !PROTECTED_IPS.includes(ip)) ?? null
    let ipBanApplied: string | null = null
    if (body.ban_ip && banCandidateIp) {
      try {
        await db.query(
          `INSERT INTO ip_bans (ip, reason, banned_by)
           VALUES ($1::inet, $2, $3)
           ON CONFLICT (ip) DO UPDATE SET reason = EXCLUDED.reason, banned_by = EXCLUDED.banned_by, banned_at = now()`,
          [banCandidateIp, body.reason ?? null, adminUser.userId]
        )
        ipBanApplied = banCandidateIp
      } catch { /* IP malformée en base : on n'échoue pas le ban pour autant */ }
    }

    // Optional: ban email
    if (body.ban_email && email) {
      await db.query(
        `INSERT INTO email_bans (email, reason, banned_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (email) DO UPDATE SET reason = EXCLUDED.reason, banned_by = EXCLUDED.banned_by, banned_at = now()`,
        [email, body.reason ?? null, adminUser.userId]
      ).catch(() => {})
    }

    // Mark user as banned in Redis — blocks requireAuth immediately
    await redis.set(`banned:${userId}`, '1')

    // Invalider toutes les sessions Redis de l'utilisateur banni (via index inversé)
    try {
      await invalidateUserSessions(userId)
    } catch { /* non-critical */ }

    // Kick active socket connections for this user immediately
    if (io) {
      const sockets = await io.in(`user:${userId}`).fetchSockets()
      for (const s of sockets) {
        s.emit('banned', { message: 'You have been banned from this community.' })
        s.disconnect(true)
      }
    }

    logAction(adminUser.userId, 'ban_user', 'user', userId, targetUsername,
      { reason: body.reason ?? null, ban_ip: !!body.ban_ip, ban_email: !!body.ban_email, ip_ban_applied: ipBanApplied })
    return reply.send({
      ok: true,
      registration_ip: registration_ip ?? null,
      // null quand ban_ip était demandé mais qu'aucune IP publique n'est connue :
      // le front affiche « IP réelle indisponible, non bannie » au lieu d'un succès.
      ip_ban_applied: ipBanApplied,
      ip_ban_requested: !!body.ban_ip,
    })
  })

  // DELETE /api/v1/admin/members/:userId/ban — unban
  app.delete('/members/:userId/ban', {
    preHandler: [rateLimit, requirePermission('ban_members')],
  }, async (request, reply) => {
    const { userId }  = request.params as { userId: string }
    const communityId = await getCommunityId()
    const adminUser   = (request as any).user as { userId: string }

    const { rows: targetRows } = await db.query(`SELECT username FROM users WHERE id = $1`, [userId])

    const { rows: lifted } = await db.query(
      `DELETE FROM community_bans WHERE community_id = $1 AND user_id = $2
       RETURNING user_id, community_id, prev_role, prev_grade_id, prev_joined_at::text AS prev_joined_at`,
      [communityId, userId]
    )
    // Efface la marque Redis (le membre peut se reconnecter) et, si c'était une
    // exclusion temporaire, lui rend son rôle et son grade (lot 4a, D32)
    await redis.del(`banned:${userId}`)
    if (lifted.length) await restoreAfterBan(lifted as never)
    logAction(adminUser.userId, 'unban_user', 'user', userId, targetRows[0]?.username ?? null, {})
    return reply.send({ ok: true })
  })

  // ── IP Bans ────────────────────────────────────────────────────────────────

  // GET /api/v1/admin/ip-bans
  app.get('/ip-bans', {
    preHandler: [rateLimit, requirePermission('ban_members')],
  }, async (_req, reply) => {
    const { rows } = await db.query(
      `SELECT ib.ip, ib.reason, ib.banned_at, u.username AS banned_by_username
       FROM ip_bans ib
       LEFT JOIN users u ON u.id = ib.banned_by
       ORDER BY ib.banned_at DESC`
    )
    return reply.send(rows)
  })

  // POST /api/v1/admin/ip-bans
  app.post('/ip-bans', {
    preHandler: [rateLimit, requirePermission('ban_members')],
  }, async (request, reply) => {
    const adminUser = (request as any).user as { userId: string }
    const body = (request.body ?? {}) as { ip: string; reason?: string }
    if (!body.ip) return reply.code(400).send({ error: 'ip required' })
    const PROTECTED_IPS = ['127.0.0.1', '::1', '0.0.0.0', 'localhost']
    if (PROTECTED_IPS.includes(body.ip)) {
      return reply.code(400).send({ error: 'Cette IP ne peut pas être bannie.', code: 'PROTECTED_IP' })
    }
    await db.query(
      `INSERT INTO ip_bans (ip, reason, banned_by)
       VALUES ($1::inet, $2, $3)
       ON CONFLICT (ip) DO UPDATE SET reason = EXCLUDED.reason, banned_by = EXCLUDED.banned_by, banned_at = now()`,
      [body.ip, body.reason ?? null, adminUser.userId]
    )
    logAction(adminUser.userId, 'ip_ban_add', 'ip', body.ip, body.ip, { reason: body.reason })
    return reply.send({ ok: true })
  })

  // DELETE /api/v1/admin/ip-bans/:ip
  app.delete('/ip-bans/:ip', {
    preHandler: [rateLimit, requirePermission('ban_members')],
  }, async (request, reply) => {
    const adminUser = (request as any).user as { userId: string }
    const { ip } = request.params as { ip: string }
    await db.query(`DELETE FROM ip_bans WHERE ip = $1::inet`, [ip])
    logAction(adminUser.userId, 'ip_ban_remove', 'ip', ip, ip, {})
    return reply.send({ ok: true })
  })

  // ── Email Bans ─────────────────────────────────────────────────────────────

  // GET /api/v1/admin/email-bans
  app.get('/email-bans', {
    preHandler: [rateLimit, requirePermission('ban_members')],
  }, async (_req, reply) => {
    const { rows } = await db.query(
      `SELECT eb.email, eb.reason, eb.banned_at, u.username AS banned_by_username
       FROM email_bans eb
       LEFT JOIN users u ON u.id = eb.banned_by
       ORDER BY eb.banned_at DESC`
    )
    return reply.send(rows)
  })

  // POST /api/v1/admin/email-bans
  // Garde-fou : on refuse de bannir un domain mainstream (gmail.com, outlook.com,
  // etc.) sans force=true explicite. Bannir le domain entier flinguerait tous
  // les comptes légitimes sur ce provider — c'est une erreur facile à faire
  // depuis le formulaire admin, on protège l'admin contre lui-même.
  app.post('/email-bans', {
    preHandler: [rateLimit, requirePermission('ban_members')],
  }, async (request, reply) => {
    const adminUser = (request as any).user as { userId: string }
    const body = (request.body ?? {}) as { email: string; reason?: string; force?: boolean }
    if (!body.email) return reply.code(400).send({ error: 'email required' })

    const normalized = body.email.trim().toLowerCase()

    // Liste de domains email mainstream à protéger contre un ban accidentel.
    // Tout admin qui veut RÉELLEMENT bannir un de ces domains doit passer
    // force=true (ou utiliser SQL direct, mais ce sera audit-loggé).
    const MAINSTREAM_DOMAINS = new Set([
      // Webmail grand public
      'gmail.com', 'googlemail.com',
      'outlook.com', 'outlook.fr', 'hotmail.com', 'hotmail.fr', 'live.com', 'live.fr', 'msn.com',
      'yahoo.com', 'yahoo.fr', 'ymail.com',
      'icloud.com', 'me.com', 'mac.com',
      'proton.me', 'protonmail.com', 'pm.me', 'tutanota.com',
      'aol.com', 'gmx.com', 'gmx.fr', 'mail.com', 'zoho.com',
      // ISP français
      'free.fr', 'orange.fr', 'sfr.fr', 'laposte.net', 'wanadoo.fr', 'club-internet.fr',
      'bbox.fr', 'numericable.fr', 'neuf.fr',
      // Education FR (pas exhaustif)
      'etu.univ-paris.fr',
    ])

    // Si l'input ressemble à un domain (pas de @), on check directement.
    // Si c'est un email complet, on extrait le domain et on check pour info
    // mais on n'empêche PAS le ban (c'est le but de bannir un email exact).
    const isDomainOnly = !normalized.includes('@')
    if (isDomainOnly && MAINSTREAM_DOMAINS.has(normalized) && !body.force) {
      return reply.code(409).send({
        error:    `Le domaine "${normalized}" est un service email mainstream. Bannir ce domaine bloquerait tous les comptes légitimes l'utilisant. Si tu es SÛR, renvoie la requête avec force=true.`,
        code:     'MAINSTREAM_DOMAIN_GUARD',
        domain:   normalized,
      })
    }

    await db.query(
      `INSERT INTO email_bans (email, reason, banned_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET reason = EXCLUDED.reason, banned_by = EXCLUDED.banned_by, banned_at = now()`,
      [normalized, body.reason ?? null, adminUser.userId]
    )
    logAction(adminUser.userId, 'email_ban_add', 'email', normalized, normalized, { reason: body.reason, force: body.force ?? false })
    return reply.send({ ok: true })
  })

  // DELETE /api/v1/admin/email-bans/:email
  app.delete('/email-bans/:email', {
    preHandler: [rateLimit, requirePermission('ban_members')],
  }, async (request, reply) => {
    const adminUser = (request as any).user as { userId: string }
    const { email } = request.params as { email: string }
    const decoded = decodeURIComponent(email)
    await db.query(`DELETE FROM email_bans WHERE email = $1`, [decoded])
    logAction(adminUser.userId, 'email_ban_remove', 'email', decoded, decoded, {})
    return reply.send({ ok: true })
  })

  // ── Threads (moderation) ───────────────────────────────────────────────────

  app.get('/threads', {
    preHandler: [rateLimit, requirePermission('moderate_content')],
  }, async (request, reply) => {
    const communityId = await getCommunityId()
    const q = request.query as { limit?: string; offset?: string; category_id?: string }
    const limit  = Math.min(Number(q.limit  ?? 50), 100)
    const offset = Math.max(0, Math.min(Number(q.offset ?? 0), 100000))

    let where = `c.community_id = $1`
    const params: unknown[] = [communityId]

    if (q.category_id) {
      params.push(q.category_id)
      where += ` AND t.category_id = $${params.length}`
    }

    const { rows } = await db.query(
      `SELECT
         t.id, t.title, t.is_pinned, t.is_locked, t.views, t.created_at,
         t.category_id,
         c.name  AS category_name,
         u.username AS author_username,
         u.avatar   AS author_avatar,
         COUNT(p.id)::int AS post_count
       FROM threads t
       JOIN categories c ON c.id = t.category_id
       JOIN users     u ON u.id = t.author_id
       LEFT JOIN posts p ON p.thread_id = t.id
       WHERE ${where}
       GROUP BY t.id, c.name, u.username, u.avatar
       ORDER BY t.is_pinned DESC, t.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    )

    // Total count
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*)::int AS total
       FROM threads t
       JOIN categories c ON c.id = t.category_id
       WHERE ${where}`,
      params
    )

    return reply.send({ threads: rows, total: countRows[0].total })
  })

  app.patch('/threads/:id', {
    preHandler: [rateLimit, requirePermission('moderate_content'), validate({ body: PatchThreadBody })],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const body   = request.body as z.infer<typeof PatchThreadBody>
    const adminUser = (request as any).user as { userId: string }

    const fields: string[] = []
    const values: unknown[] = []
    let i = 1

    if (body.is_pinned   !== undefined) { fields.push(`is_pinned = $${i++}`);   values.push(body.is_pinned)   }
    if (body.is_locked   !== undefined) { fields.push(`is_locked = $${i++}`);   values.push(body.is_locked)   }
    if (body.category_id !== undefined) { fields.push(`category_id = $${i++}`); values.push(body.category_id) }

    if (fields.length === 0) return reply.code(400).send({ error: 'Nothing to update' })

    values.push(id)
    const { rows } = await db.query(
      `UPDATE threads SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${i} RETURNING *`,
      values
    )
    if (!rows[0]) return reply.code(404).send({ error: 'Thread not found' })

    if (body.is_pinned !== undefined) {
      logAction(adminUser.userId, body.is_pinned ? 'pin_thread' : 'unpin_thread', 'thread', id, rows[0].title, {})
    }
    if (body.is_locked !== undefined) {
      logAction(adminUser.userId, body.is_locked ? 'lock_thread' : 'unlock_thread', 'thread', id, rows[0].title, {})
    }

    return reply.send({ thread: rows[0] })
  })

  app.delete('/threads/:id', {
    preHandler: [rateLimit, requirePermission('moderate_content')],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const adminUser = (request as any).user as { userId: string }

    const { rows: threadRows } = await db.query(`SELECT title FROM threads WHERE id = $1`, [id])
    const { rowCount } = await db.query(`DELETE FROM threads WHERE id = $1`, [id])
    if (!rowCount) return reply.code(404).send({ error: 'Thread not found' })
    logAction(adminUser.userId, 'delete_thread', 'thread', id, threadRows[0]?.title ?? null, {})
    return reply.send({ ok: true })
  })

  // ── Categories ────────────────────────────────────────────────────────────

  app.patch('/categories/:id', {
    preHandler: [rateLimit, requirePermission('manage_categories'), validate({ body: PatchCategoryBody })],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const body   = request.body as z.infer<typeof PatchCategoryBody>
    const adminUser = (request as any).user as { userId: string }

    const fields: string[] = []
    const values: unknown[] = []
    let i = 1

    if (body.name          !== undefined) { fields.push(`name = $${i++}`);        values.push(body.name);                                fields.push(`slug = $${i++}`); values.push(generateCategorySlug(body.name)) }
    if (body.description   !== undefined) { fields.push(`description = $${i++}`); values.push(body.description) }
    if (body.position      !== undefined) { fields.push(`position = $${i++}`);    values.push(body.position)    }
    if (body.parent_id     !== undefined) { fields.push(`parent_id = $${i++}`);   values.push(body.parent_id)   }
    if (body.post_min_role !== undefined) { fields.push(`post_min_role = $${i++}`); values.push(body.post_min_role) }

    if (fields.length === 0) return reply.code(400).send({ error: 'Nothing to update' })

    values.push(id)
    const { rows } = await db.query(
      `UPDATE categories SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${i} RETURNING *`,
      values
    )
    if (!rows[0]) return reply.code(404).send({ error: 'Category not found' })

    if (body.post_min_role !== undefined) {
      logAction(adminUser.userId, 'category_set_post_role', 'category', id, rows[0].name,
        { post_min_role: body.post_min_role })
    }

    return reply.send({ category: rows[0] })
  })

  app.delete('/categories/:id', {
    preHandler: [rateLimit, requirePermission('manage_categories')],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }

    // Count threads in this category (and all subcategories)
    const { rows: countRows } = await db.query(
      `WITH RECURSIVE sub AS (
         SELECT id FROM categories WHERE id = $1
         UNION ALL
         SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id
       )
       SELECT COUNT(*)::int AS total FROM threads WHERE category_id IN (SELECT id FROM sub)`,
      [id]
    )

    if (countRows[0].total > 0) {
      return reply.code(409).send({
        error: `Cette catégorie contient ${countRows[0].total} fil(s). Supprimez-les d'abord ou déplacez-les.`,
        code: 'CATEGORY_NOT_EMPTY',
        thread_count: countRows[0].total,
      })
    }

    const { rowCount } = await db.query(`DELETE FROM categories WHERE id = $1`, [id])
    if (!rowCount) return reply.code(404).send({ error: 'Category not found' })

    return reply.send({ ok: true })
  })

  // ── Channels ──────────────────────────────────────────────────────────────

  app.get('/channels', {
    preHandler: [rateLimit, adminOnly],
  }, async (_req, reply) => {
    const communityId = await getCommunityId()
    if (!communityId) return reply.code(503).send({ error: 'Community not configured' })
    const channels = await ChannelModel.listByCommunity(communityId)
    return reply.send({ channels })
  })

  app.post('/channels', {
    preHandler: [rateLimit, adminOnly, validate({ body: CreateChannelBody })],
  }, async (request, reply) => {
    const body        = request.body as z.infer<typeof CreateChannelBody>
    const communityId = await getCommunityId()
    if (!communityId) return reply.code(503).send({ error: 'Community not configured' })

    // Check slug uniqueness
    const slug = body.name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 100)

    const { rows: existing } = await db.query(
      `SELECT id FROM channels WHERE community_id = $1 AND slug = $2`,
      [communityId, slug]
    )
    if (existing[0]) {
      return reply.code(409).send({ error: 'Un canal avec ce nom existe déjà', code: 'CONFLICT' })
    }

    const channel = await ChannelModel.create({
      community_id:   communityId,
      name:           body.name,
      description:    body.description,
      type:           body.type,
      name_color:     body.name_color ?? null,
      name_bold:      body.name_bold ?? false,
      name_italic:    body.name_italic ?? false,
      name_underline: body.name_underline ?? false,
      icon_emoji:     body.icon_emoji ?? null,
    })
    return reply.code(201).send({ channel })
  })

  app.put('/channels/reorder', {
    preHandler: [rateLimit, adminOnly, validate({ body: ReorderChannelsBody })],
  }, async (request, reply) => {
    const { ids } = request.body as z.infer<typeof ReorderChannelsBody>
    await ChannelModel.reorder(ids)
    return reply.send({ ok: true })
  })

  app.put('/channels/:id', {
    preHandler: [rateLimit, adminOnly, validate({ body: UpdateChannelBody })],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const patch  = request.body as z.infer<typeof UpdateChannelBody>
    const channel = await ChannelModel.update(id, patch)
    if (!channel) return reply.code(404).send({ error: 'Channel not found' })
    return reply.send({ channel })
  })

  app.delete('/channels/:id', {
    preHandler: [rateLimit, adminOnly],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const channel = await ChannelModel.findById(id)
    if (!channel) return reply.code(404).send({ error: 'Channel not found' })
    await ChannelModel.remove(id)
    return reply.send({ ok: true })
  })

  // PATCH /api/v1/admin/branding — update instance logo_url and/or banner_url
  app.patch('/branding', {
    preHandler: [rateLimit, adminOnly],
  }, async (request, reply) => {
    const communityId = await getCommunityId()
    if (!communityId) return reply.code(404).send({ error: 'Community not found' })

    const body = request.body as { logo_url?: string | null; banner_url?: string | null; sidebar_bg?: Record<string, unknown> | null }
    const fields: string[] = []
    const values: unknown[] = []
    let i = 1

    if (body.logo_url   !== undefined) { fields.push(`logo_url = $${i++}`);   values.push(body.logo_url)   }
    if (body.banner_url !== undefined) { fields.push(`banner_url = $${i++}`); values.push(body.banner_url) }
    if (body.sidebar_bg !== undefined) { fields.push(`sidebar_bg = $${i++}`); values.push(body.sidebar_bg ? JSON.stringify(body.sidebar_bg) : null) }

    if (fields.length === 0) return reply.code(400).send({ error: 'Nothing to update' })

    values.push(communityId)
    const { rows } = await db.query(
      `UPDATE communities SET ${fields.join(', ')} WHERE id = $${i} RETURNING logo_url, banner_url, sidebar_bg`,
      values
    )
    return reply.send({ branding: rows[0] })
  })

  // POST /api/v1/admin/branding/upload?type=logo|banner|sidebar — upload image file
  app.post('/branding/upload', {
    preHandler: [rateLimit, adminOnly],
  }, async (request, reply) => {
    const { type } = request.query as { type?: string }
    if (!type || !['logo', 'banner', 'sidebar'].includes(type)) {
      return reply.code(400).send({ error: 'type must be "logo", "banner" or "sidebar"' })
    }

    const data = await request.file()
    if (!data) return reply.code(400).send({ error: 'No file provided' })
    if (!ALLOWED_MIME_BRANDING.includes(data.mimetype)) {
      return reply.code(400).send({ error: 'Format non supporté (JPEG, PNG, WebP, GIF)' })
    }

    // Buffer the file so we can scan magic bytes before writing to disk
    const chunks: Buffer[] = []
    for await (const chunk of data.file) chunks.push(chunk as Buffer)
    const fileBuffer = Buffer.concat(chunks)

    const scan = scanBuffer(fileBuffer, data.mimetype)
    if (!scan.ok) {
      return reply.code(400).send({ error: `Fichier rejeté : ${scan.reason}` })
    }

    const ext      = data.mimetype.split('/')[1].replace('jpeg', 'jpg')
    const folder   = `${type}s`
    const filename = `${randomUUID()}.${ext}`
    const dir      = path.join(UPLOADS_DIR, folder)
    mkdirSync(dir, { recursive: true })
    await import('fs/promises').then(fs => fs.writeFile(path.join(dir, filename), fileBuffer))

    return reply.send({ url: `/uploads/${folder}/${filename}` })
  })

  // ── Update check ─────────────────────────────────────────────────────────
  // Cache Redis 1h pour éviter de pinger GitHub à chaque chargement du panel
  // admin. Query param `?force=true` permet à l'admin de forcer un refresh
  // (bouton "Vérifier maintenant" côté UI). Avant : TTL 6h, le panel restait
  // "en retard" 6h après chaque release, source de confusion.

  app.get<{ Querystring: { force?: string } }>(
    '/update-check',
    { preHandler: [rateLimit, adminOnly] },
    async (request, reply) => {
      const CURRENT   = NODYX_VERSION
      // La clé porte la version en cours : la réponse mise en cache contient
      // current_version, et sans cela une instance tout juste mise à jour
      // ressortait pendant 1h le « Mise à jour disponible 2.12.0 -> 2.13.0 »
      // de son ancienne version (le bandeau trompeur de commit 134f692).
      const CACHE_KEY = `update_check:${CURRENT}`
      const CACHE_TTL = 3600  // 1h
      const force     = request.query.force === 'true' || request.query.force === '1'

      if (!force) {
        const cached = await redis.get(CACHE_KEY).catch(() => null)
        if (cached) return reply.send(JSON.parse(cached))
      }

      try {
        const ghRes = await fetch('https://api.github.com/repos/Pokled/nodyx/releases/latest', {
          headers: { 'User-Agent': 'Nodyx-Instance/1.0', Accept: 'application/vnd.github+json' },
          signal: AbortSignal.timeout(8000),
        })
        if (!ghRes.ok) throw new Error(`GitHub API ${ghRes.status}`)

        const ghJson = await ghRes.json() as { tag_name: string; html_url: string }
        const latest = (ghJson.tag_name ?? '').replace(/^v/, '')
        const parseVer = (v: string) => v.split('.').map(Number)
        const [cMaj, cMin, cPat] = parseVer(CURRENT)
        const [lMaj, lMin, lPat] = parseVer(latest)
        const has_update =
          lMaj > cMaj ||
          (lMaj === cMaj && lMin > cMin) ||
          (lMaj === cMaj && lMin === cMin && lPat > cPat)

        const payload = {
          current_version: CURRENT,
          latest_version:  latest,
          has_update,
          release_url:     ghJson.html_url,
        }
        await redis.set(CACHE_KEY, JSON.stringify(payload), 'EX', CACHE_TTL).catch(() => {})
        return reply.send(payload)
      } catch {
        return reply.send({ current_version: CURRENT, latest_version: null, has_update: false, release_url: null })
      }
    },
  )

  // ── SMTP status + test ────────────────────────────────────────────────────

  app.get('/smtp/status', {
    preHandler: [rateLimit, adminOnly],
  }, async (_request, reply) => {
    return reply.send({
      configured: isSmtpConfigured(),
      host: process.env.SMTP_HOST ?? null,
      port: Number(process.env.SMTP_PORT ?? 587),
      from: process.env.SMTP_FROM ?? process.env.SMTP_USER ?? null,
    })
  })

  app.post('/smtp/test', {
    preHandler: [rateLimit, adminOnly],
    schema: { body: { type: 'object', required: ['to'], properties: { to: { type: 'string' } } } },
  }, async (request, reply) => {
    if (!isSmtpConfigured()) {
      return reply.code(503).send({
        error: 'SMTP non configuré. Ajoute SMTP_HOST, SMTP_USER et SMTP_PASS dans le fichier .env.',
        code: 'SMTP_NOT_CONFIGURED',
        doc: 'https://github.com/Pokled/Nodyx/blob/main/docs/fr/EMAIL.md',
      })
    }

    const { to } = request.body as { to: string }

    try {
      await sendPasswordResetEmail({
        to,
        username: 'Admin',
        resetUrl: `${process.env.FRONTEND_URL ?? 'http://localhost:5173'}/reset-password/test-smtp`,
        locale: resolveServerLocale(null, process.env.NODYX_COMMUNITY_LANGUAGE),
      })
      return reply.send({ success: true, message: `Email de test envoyé à ${to}` })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur inconnue'
      return reply.code(500).send({
        error: `Échec de l'envoi : ${message}`,
        code: 'SMTP_SEND_FAILED',
        hint: `Vérifie tes identifiants SMTP dans .env, voir docs/fr/EMAIL.md`,
      })
    }
  })

  // ── Announcements ─────────────────────────────────────────────────────────

  // GET  /admin/announcements — list all
  app.get('/announcements', { preHandler: [adminOnly] }, async (_request, reply) => {
    const { rows } = await db.query(
      `SELECT id, message, color, is_active, created_at, expires_at
       FROM system_announcements
       ORDER BY created_at DESC`
    )
    return reply.send({ announcements: rows })
  })

  // POST /admin/announcements — create
  app.post('/announcements', { preHandler: [adminOnly] }, async (request, reply) => {
    const adminUser = (request as any).user as { userId: string }
    const { message, color, expires_at } = request.body as {
      message: string; color?: string; expires_at?: string | null
    }
    if (!message?.trim()) return reply.code(400).send({ error: 'message requis' })
    if (expires_at && Number.isNaN(Date.parse(expires_at))) {
      return reply.code(400).send({ error: 'Invalid expiry date', code: 'ANNOUNCEMENT_BAD_EXPIRY' })
    }

    const safeColor = ANNOUNCEMENT_COLORS.includes(color ?? '') ? color : 'indigo'

    const { rows } = await db.query(
      `INSERT INTO system_announcements (message, color, expires_at)
       VALUES ($1, $2, $3)
       RETURNING id, message, color, is_active, created_at, expires_at`,
      [message.trim(), safeColor, expires_at ? new Date(expires_at).toISOString() : null]
    )
    logAction(adminUser.userId, 'create_announcement', 'announcement', rows[0].id,
      message.trim().slice(0, 60), { color: safeColor })
    return reply.code(201).send({ announcement: rows[0] })
  })

  // PATCH /admin/announcements/:id — toggle active / update
  app.patch('/announcements/:id', { preHandler: [adminOnly] }, async (request, reply) => {
    const adminUser = (request as any).user as { userId: string }
    const { id } = request.params as { id: string }
    const { is_active, message, color, expires_at } = (request.body ?? {}) as {
      is_active?: boolean; message?: string; color?: string; expires_at?: string | null
    }
    if (!ANNOUNCEMENT_ID_RE.test(id)) return reply.code(400).send({ error: 'Invalid id', code: 'INVALID_REQUEST' })
    if (message !== undefined && (typeof message !== 'string' || !message.trim())) {
      return reply.code(400).send({ error: 'Message required', code: 'ANNOUNCEMENT_MESSAGE_REQUIRED' })
    }
    if (color !== undefined && !ANNOUNCEMENT_COLORS.includes(color)) {
      return reply.code(400).send({ error: 'Invalid color', code: 'ANNOUNCEMENT_BAD_COLOR' })
    }
    // null efface l'expiration ; une date doit être lisible
    if (expires_at !== undefined && expires_at !== null && (typeof expires_at !== 'string' || Number.isNaN(Date.parse(expires_at)))) {
      return reply.code(400).send({ error: 'Invalid expiry date', code: 'ANNOUNCEMENT_BAD_EXPIRY' })
    }

    const sets: string[] = []
    const vals: unknown[] = []
    let idx = 1

    if (is_active !== undefined)  { sets.push(`is_active = $${idx++}`);  vals.push(is_active) }
    if (message !== undefined)    { sets.push(`message = $${idx++}`);    vals.push(message.trim()) }
    if (color !== undefined)      { sets.push(`color = $${idx++}`);      vals.push(color) }
    if (expires_at !== undefined) { sets.push(`expires_at = $${idx++}`); vals.push(expires_at === null ? null : new Date(expires_at).toISOString()) }

    if (sets.length === 0) return reply.code(400).send({ error: 'rien à mettre à jour', code: 'INVALID_REQUEST' })

    vals.push(id)
    const { rows } = await db.query(
      `UPDATE system_announcements SET ${sets.join(', ')}
       WHERE id = $${idx}
       RETURNING id, message, color, is_active, created_at, expires_at`,
      vals
    )
    if (!rows[0]) return reply.code(404).send({ error: 'not found' })
    logAction(adminUser.userId, 'update_announcement', 'announcement', id,
      rows[0].message?.slice(0, 60) ?? null, { is_active, color, ...(message !== undefined ? { message_changed: true } : {}), ...(expires_at !== undefined ? { expires_at } : {}) })
    return reply.send({ announcement: rows[0] })
  })

  // DELETE /admin/announcements/:id
  app.delete('/announcements/:id', { preHandler: [adminOnly] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const adminUser = (request as any).user as { userId: string }
    const { rows: annRows } = await db.query(`SELECT message FROM system_announcements WHERE id = $1`, [id])
    await db.query(`DELETE FROM system_announcements WHERE id = $1`, [id])
    logAction(adminUser.userId, 'delete_announcement', 'announcement', id,
      annRows[0]?.message?.slice(0, 60) ?? null, {})
    return reply.send({ ok: true })
  })

  // ── Audit log ─────────────────────────────────────────────────────────────

  // GET /admin/audit-log
  app.get('/audit-log', { preHandler: [requirePermission('view_audit_log')] }, async (request, reply) => {
    const q = request.query as { limit?: string; offset?: string; action?: string; actor?: string }
    const limit  = Math.min(Number(q.limit  ?? 50), 200)
    const offset = Math.max(0, Math.min(Number(q.offset ?? 0), 100000))

    const conditions: string[] = []
    const params: unknown[] = []
    let idx = 1

    // Troncature défensive pour éviter les ReDoS via ILIKE sur de longues chaînes
    if (q.action) { conditions.push(`action = $${idx++}`); params.push(String(q.action).slice(0, 100)) }
    if (q.actor)  { conditions.push(`actor_username ILIKE $${idx++}`); params.push(`%${String(q.actor).slice(0, 50)}%`) }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    const { rows } = await db.query(
      `SELECT id, actor_id, actor_username, action, target_type, target_id, target_label, metadata, created_at
       FROM admin_audit_log
       ${where}
       ORDER BY created_at DESC
       LIMIT $${idx++} OFFSET $${idx}`,
      [...params, limit, offset]
    )

    const { rows: countRows } = await db.query(
      `SELECT COUNT(*)::int AS total FROM admin_audit_log ${where}`,
      params
    )

    return reply.send({ entries: rows, total: countRows[0].total, limit, offset })
  })

  // ── Modules — public (no auth) ───────────────────────────────────────────
  // Returns the enabled state of all modules. Safe to expose publicly —
  // no config data, no sensitive info. Used by the frontend global layout.

  app.get('/modules/public', async (_req, reply) => {
    const { rows } = await db.query(
      `SELECT id, family, enabled FROM modules ORDER BY family, id`
    )
    return reply.send({ modules: rows })
  })

  // ── Modules — admin list ─────────────────────────────────────────────────

  app.get('/modules', { preHandler: [rateLimit, adminOnly] }, async (_req, reply) => {
    const { rows } = await db.query(
      `SELECT id, family, enabled, config, updated_at FROM modules ORDER BY family, id`
    )
    return reply.send(rows)
  })

  // ── Modules — toggle / configure ─────────────────────────────────────────

  app.patch('/modules/:id', {
    preHandler: [rateLimit, adminOnly, validate({ body: PatchModuleBody })],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const body   = request.body   as { enabled?: boolean; config?: Record<string, unknown> }

    const { rows: existing } = await db.query(
      `SELECT id, family FROM modules WHERE id = $1`,
      [id]
    )
    if (!existing.length) {
      return reply.code(404).send({ error: 'Module introuvable.' })
    }
    if (existing[0].family === 'core') {
      return reply.code(403).send({ error: 'core_module', message: 'Les modules core ne peuvent pas être modifiés.' })
    }

    const setParts: string[] = ['updated_at = NOW()']
    const values:   unknown[] = []
    let   i = 1

    if (body.enabled !== undefined) { setParts.push(`enabled = $${i++}`); values.push(body.enabled) }
    if (body.config  !== undefined) { setParts.push(`config = $${i++}`);  values.push(JSON.stringify(body.config)) }
    values.push(id)

    await db.query(
      `UPDATE modules SET ${setParts.join(', ')} WHERE id = $${i}`,
      values
    )

    // Invalidate Redis cache so requireModule sees the change immediately
    await redis.del(`module:${id}:enabled`)

    await logAction(
      (request as any).user.userId,
      'module_toggle',
      'module', id, id,
      { enabled: body.enabled, config: body.config }
    )

    return reply.send({ success: true })
  })

  // ── Homepage Builder — positions ──────────────────────────────────────────
  // GET  /api/v1/admin/homepage/positions
  app.get('/homepage/positions', { preHandler: [rateLimit, adminOnly] }, async (_req, reply) => {
    const { rows } = await db.query(
      `SELECT id, label, description, layout, max_widgets, sort_order, enabled
       FROM homepage_positions ORDER BY sort_order ASC`
    )
    return reply.send({ positions: rows })
  })

  // PATCH /api/v1/admin/homepage/positions/:id  (enable/disable, reorder)
  app.patch('/homepage/positions/:id', { preHandler: [rateLimit, adminOnly] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = request.body as { enabled?: boolean; sort_order?: number; label?: string }
    const sets: string[] = []
    const vals: unknown[] = []
    let i = 1
    if (body.enabled    !== undefined) { sets.push(`enabled = $${i++}`);    vals.push(body.enabled) }
    if (body.sort_order !== undefined) { sets.push(`sort_order = $${i++}`); vals.push(body.sort_order) }
    if (body.label      !== undefined) { sets.push(`label = $${i++}`);      vals.push(body.label) }
    if (!sets.length) return reply.code(400).send({ error: 'Nothing to update' })
    vals.push(id)
    await db.query(`UPDATE homepage_positions SET ${sets.join(', ')} WHERE id = $${i}`, vals)
    await redis.del('homepage:cache')
    return reply.send({ success: true })
  })

  // ── Homepage Builder — widgets ────────────────────────────────────────────
  // GET  /api/v1/admin/homepage/widgets
  app.get('/homepage/widgets', { preHandler: [rateLimit, adminOnly] }, async (_req, reply) => {
    const { rows } = await db.query(
      `SELECT id, position_id, widget_type, title, config, sort_order, enabled,
              visibility, width, mobile_height, hide_mobile, hide_tablet, page_path,
              created_at, updated_at
       FROM homepage_widgets
       ORDER BY position_id, sort_order ASC`
    )
    return reply.send({ widgets: rows })
  })

  // POST /api/v1/admin/homepage/widgets
  app.post('/homepage/widgets', { preHandler: [rateLimit, adminOnly] }, async (request, reply) => {
    const body = request.body as {
      position_id: string; widget_type: string; title?: string;
      config?: Record<string, unknown>; sort_order?: number;
      visibility?: Record<string, unknown>; width?: string;
      mobile_height?: string; hide_mobile?: boolean; hide_tablet?: boolean
    }
    if (!body.position_id || !body.widget_type) {
      return reply.code(400).send({ error: 'position_id and widget_type are required' })
    }

    // Verify position exists
    const pos = await db.query('SELECT id FROM homepage_positions WHERE id = $1', [body.position_id])
    if (!pos.rows.length) return reply.code(404).send({ error: 'Position not found' })

    const { rows } = await db.query(
      `INSERT INTO homepage_widgets
         (position_id, widget_type, title, config, sort_order, visibility, width, mobile_height, hide_mobile, hide_tablet)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id`,
      [
        body.position_id,
        body.widget_type,
        body.title ?? null,
        JSON.stringify(body.config ?? {}),
        body.sort_order ?? 0,
        JSON.stringify(body.visibility ?? { audience: 'all' }),
        body.width ?? 'full',
        body.mobile_height ?? null,
        body.hide_mobile ?? false,
        body.hide_tablet ?? false,
      ]
    )
    await redis.del('homepage:cache')
    return reply.code(201).send({ id: rows[0].id })
  })

  // PATCH /api/v1/admin/homepage/widgets/:id
  app.patch('/homepage/widgets/:id', { preHandler: [rateLimit, adminOnly] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = request.body as Record<string, unknown>
    const allowed = ['position_id','widget_type','title','config','sort_order','enabled',
                     'visibility','width','mobile_height','hide_mobile','hide_tablet','page_path']
    const sets: string[] = []
    const vals: unknown[] = []
    let i = 1
    for (const key of allowed) {
      if (key in body) {
        const val = (key === 'config' || key === 'visibility') ? JSON.stringify(body[key]) : body[key]
        sets.push(`${key} = $${i++}`)
        vals.push(val)
      }
    }
    if (!sets.length) return reply.code(400).send({ error: 'Nothing to update' })
    sets.push(`updated_at = now()`)
    vals.push(id)
    const res = await db.query(
      `UPDATE homepage_widgets SET ${sets.join(', ')} WHERE id = $${i} RETURNING id`,
      vals
    )
    if (!res.rows.length) return reply.code(404).send({ error: 'Widget not found' })
    await redis.del('homepage:cache')
    return reply.send({ success: true })
  })

  // DELETE /api/v1/admin/homepage/widgets/:id
  app.delete('/homepage/widgets/:id', { preHandler: [rateLimit, adminOnly] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const res = await db.query('DELETE FROM homepage_widgets WHERE id = $1 RETURNING id', [id])
    if (!res.rows.length) return reply.code(404).send({ error: 'Widget not found' })
    await redis.del('homepage:cache')
    return reply.send({ success: true })
  })

  // POST /api/v1/admin/homepage/widgets/reorder  — bulk sort_order update
  app.post('/homepage/widgets/reorder', { preHandler: [rateLimit, adminOnly] }, async (request, reply) => {
    const body = request.body as { items: { id: string; position_id: string; sort_order: number }[] }
    if (!Array.isArray(body.items) || !body.items.length) {
      return reply.code(400).send({ error: 'items array required' })
    }
    for (const item of body.items) {
      await db.query(
        `UPDATE homepage_widgets SET position_id = $1, sort_order = $2, updated_at = now() WHERE id = $3`,
        [item.position_id, item.sort_order, item.id]
      )
    }
    await redis.del('homepage:cache')
    return reply.send({ success: true })
  })

  // ── Homepage Grid Builder v2 ───────────────────────────────────────────────

  // GET /api/v1/admin/homepage/grid — draft + published + theme
  app.get('/homepage/grid', { preHandler: [rateLimit, adminOnly] }, async (_req, reply) => {
    const { rows } = await db.query<{
      draft_layout: unknown; published_layout: unknown; theme: unknown; updated_at: string
    }>('SELECT draft_layout, published_layout, theme, updated_at FROM homepage_grid LIMIT 1')
    const row = rows[0] ?? {}
    return reply.send({
      draft:     row.draft_layout     ?? null,
      published: row.published_layout ?? null,
      theme:     row.theme            ?? {},
      updated_at: row.updated_at      ?? null,
    })
  })

  // PUT /api/v1/admin/homepage/grid/draft — sauvegarde le brouillon
  app.put('/homepage/grid/draft', { preHandler: [rateLimit, adminOnly] }, async (request, reply) => {
    const body = request.body as { layout?: unknown; theme?: unknown }
    const sets: string[] = []
    const vals: unknown[] = []
    let i = 1
    if (body.layout !== undefined) { sets.push(`draft_layout = $${i++}`); vals.push(JSON.stringify(body.layout)) }
    if (body.theme  !== undefined) { sets.push(`theme = $${i++}`);         vals.push(JSON.stringify(body.theme)) }
    if (!sets.length) return reply.code(400).send({ error: 'Nothing to update' })
    sets.push('updated_at = now()')
    await db.query(
      `UPDATE homepage_grid SET ${sets.join(', ')} WHERE id = 1`,
      vals
    )
    return reply.send({ success: true })
  })

  // POST /api/v1/admin/homepage/grid/publish — publie le brouillon
  app.post('/homepage/grid/publish', { preHandler: [rateLimit, adminOnly] }, async (_req, reply) => {
    await db.query(
      `UPDATE homepage_grid SET published_layout = draft_layout, updated_at = now() WHERE id = 1`
    )
    await redis.del('homepage:grid:cache')
    return reply.send({ success: true })
  })

  // POST /api/v1/admin/homepage/grid/revert — annule le brouillon → revient au publié
  app.post('/homepage/grid/revert', { preHandler: [rateLimit, adminOnly] }, async (_req, reply) => {
    await db.query(
      `UPDATE homepage_grid SET draft_layout = published_layout, updated_at = now() WHERE id = 1`
    )
    return reply.send({ success: true })
  })
}
