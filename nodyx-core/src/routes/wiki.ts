/**
 * NODYX — Wiki routes
 * Internal knowledge base, gated behind the "wiki" module toggle.
 * Prefix: /api/v1/wiki
 *
 * Permissions:
 *   - Read  : any authenticated member ; a visitor without an account reads
 *             only the pages marked public (is_public), the others answer 404
 *   - Write : admin or moderator only
 *   - Delete: admin or moderator only
 */

import { moderateText, textForModeration, blockedBody } from '../services/octoguard/moderate'
import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z }               from 'zod'
import { db, redis }       from '../config/database.js'
import { requireAuth, optionalAuth } from '../middleware/auth.js'
import { getInstanceCommunityId } from '../middleware/adminOnly.js'
import { rateLimit }       from '../middleware/rateLimit.js'
import { validate }        from '../middleware/validate.js'
import { requireModule }   from '../middleware/requireModule.js'
import { randomUUID }      from 'crypto'
import { announceWikiPage } from '../services/webhooks/announce'
import { sanitize } from '../utils/sanitize'
import { rehostExternalImages } from '../services/inlineImageRehost'

// Le contenu d'une page wiki est affiché tel quel ({@html}) : il passe par le
// MÊME nettoyeur que le forum et les tâches (images externes rapatriées, puis
// seulement les balises et attributs connus). Avant le 12/11/2026, il était
// enregistré brut : un modérateur pouvait y glisser un script exécuté chez
// chaque lecteur, propriétaire compris.
async function cleanWikiContent(raw: string): Promise<string> {
  if (!raw) return ''
  const rehost = await rehostExternalImages(raw)
  return sanitize(rehost.html)
}

// Lecture ouverte aux visiteurs (optionalAuth), mais un membre banni reste refusé
// comme avec requireAuth : sinon sa session lui rouvrirait les pages réservées.
async function rejectBanned(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.user && await redis.exists(`banned:${request.user.userId}`)) {
    return reply.code(403).send({ error: 'You are banned from this community', code: 'BANNED' })
  }
}

// ── Slug generation ───────────────────────────────────────────────────────────

function generateWikiSlug(title: string): string {
  const base = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')  // strip diacritics
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 72)
  return `${base}-${randomUUID().slice(0, 8)}`
}

// ── Role helper ───────────────────────────────────────────────────────────────

// Scopé à LA communauté de l'instance : sans ce scope, un utilisateur membre
// de PLUSIEURS communautés (ex: après s'être fabriqué la sienne via
// POST /communities, désormais admin-only) voyait son rôle résolu sur
// l'adhésion la plus ancienne, N'IMPORTE LAQUELLE, y compris son propre rôle
// owner auto-attribué ailleurs, ou son rôle d'origine après avoir quitté la
// vraie communauté (trouvé en audit le 16/09).
async function getUserRole(userId: string): Promise<string> {
  const communityId = await getInstanceCommunityId()
  if (!communityId) return 'member'
  const { rows } = await db.query(
    `SELECT role FROM community_members WHERE community_id = $1 AND user_id = $2`,
    [communityId, userId]
  )
  return rows[0]?.role ?? 'member'
}

// ── Schemas ───────────────────────────────────────────────────────────────────

const CreateBody = z.object({
  title:     z.string().min(1).max(200),
  content:   z.string(),
  // null = vide : le formulaire envoie null pour un résumé ou une catégorie laissés vides
  // (facultatifs). Refusé avant le 02/12 : impossible de créer une page sans catégorie,
  // ni d'effacer un résumé en modification, et l'erreur brute s'affichait en anglais.
  excerpt:   z.string().max(500).nullable().optional(),
  category:  z.string().max(100).nullable().optional(),
  is_public: z.boolean().optional(),
})

const UpdateBody = z.object({
  title:     z.string().min(1).max(200).optional(),
  content:   z.string().optional(),
  // null = vide : le formulaire envoie null pour un résumé ou une catégorie laissés vides
  // (facultatifs). Refusé avant le 02/12 : impossible de créer une page sans catégorie,
  // ni d'effacer un résumé en modification, et l'erreur brute s'affichait en anglais.
  excerpt:   z.string().max(500).nullable().optional(),
  category:  z.string().max(100).nullable().optional(),
  is_public: z.boolean().optional(),
})

// ── Routes ────────────────────────────────────────────────────────────────────

export default async function wikiRoutes(app: FastifyInstance) {
  const guard = requireModule('wiki')

  // GET /api/v1/wiki — list all pages (optionally filtered by category)
  // Un visiteur sans compte ne voit que les pages publiques (is_public) : avant le
  // 10/12/2026 la lecture exigeait un compte, et la case « page publique » ne
  // servait à rien (un wiki de jeu restait invisible des visiteurs et des moteurs).
  app.get('/', { preHandler: [rateLimit, optionalAuth, rejectBanned, guard] }, async (request, reply) => {
    const q        = request.query as Record<string, string>
    const category = q.category ?? null
    const search   = q.search   ?? null
    const visitor  = !request.user

    let sql = `
      SELECT w.id, w.slug, w.title, w.excerpt, w.category,
             w.is_public, w.views, w.created_at, w.updated_at,
             u.username   AS author_username,
             u.avatar AS author_avatar
      FROM wiki_pages w
      LEFT JOIN users u ON u.id = w.author_id
      WHERE 1=1`
    const params: unknown[] = []
    let   i = 1

    if (visitor) sql += ` AND w.is_public = true`

    if (category) { sql += ` AND w.category = $${i++}`;                         params.push(category) }
    if (search)   { sql += ` AND w.title ILIKE $${i++}`;                        params.push(`%${search}%`) }

    sql += ` ORDER BY w.updated_at DESC`

    const { rows: pages } = await db.query(sql, params)

    const { rows: cats } = await db.query(
      `SELECT DISTINCT category FROM wiki_pages WHERE category IS NOT NULL${visitor ? ' AND is_public = true' : ''} ORDER BY category`
    )

    return reply.send({ pages, categories: cats.map((r: { category: string }) => r.category) })
  })

  // GET /api/v1/wiki/:slug — single page with full content
  app.get('/:slug', { preHandler: [rateLimit, optionalAuth, rejectBanned, guard] }, async (request, reply) => {
    const { slug } = request.params as { slug: string }

    const { rows } = await db.query(
      `SELECT w.id, w.slug, w.title, w.content, w.excerpt,
              w.category, w.is_public, w.views, w.created_at, w.updated_at,
              u.username   AS author_username,
              u.avatar AS author_avatar,
              e.username   AS editor_username
       FROM wiki_pages w
       LEFT JOIN users u ON u.id = w.author_id
       LEFT JOIN users e ON e.id = w.editor_id
       WHERE w.slug = $1`,
      [slug]
    )

    // Une page réservée aux membres répond comme une page qui n'existe pas : un
    // visiteur n'apprend même pas qu'elle existe.
    if (!rows.length || (!request.user && !rows[0].is_public)) {
      return reply.code(404).send({ error: 'Page introuvable.', code: 'WIKI_PAGE_NOT_FOUND' })
    }

    // Async view counter — never blocks the response
    db.query(`UPDATE wiki_pages SET views = views + 1 WHERE slug = $1`, [slug]).catch(() => {})

    // Nettoyée aussi à la lecture : rien de ce qui aurait été enregistré avant
    // le correctif (contenu brut) ne peut s'exécuter chez le lecteur.
    return reply.send({ ...rows[0], content: sanitize(rows[0].content ?? '') })
  })

  // POST /api/v1/wiki — create a new page (admin / moderator only)
  app.post('/', {
    preHandler: [rateLimit, requireAuth, guard, validate({ body: CreateBody })],
  }, async (request, reply) => {
    const user = (request as any).user
    const body = request.body as z.infer<typeof CreateBody>

    const role = await getUserRole(user.userId)
    if (role === 'member') {
      return reply.code(403).send({ error: 'Seuls les admins et modérateurs peuvent créer des pages wiki.' })
    }

    // OctoGuard (wiki) : titre et contenu. Sans dossier (une page wiki n'est pas une cible de signalement).
    const ogWiki = await moderateText(user.userId, 'wiki', [body.title, body.excerpt, textForModeration(body.content)], { mentionTexts: [body.title, body.excerpt, body.content] })
    if (ogWiki.blocked) return reply.code(422).send(blockedBody(ogWiki))

    const slug = generateWikiSlug(body.title)
    const content = await cleanWikiContent(body.content)

    const { rows } = await db.query(
      `INSERT INTO wiki_pages (slug, title, content, excerpt, category, is_public, author_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, slug`,
      [
        slug,
        body.title,
        content,
        body.excerpt  ?? null,
        body.category ?? null,
        body.is_public ?? false,
        user.userId,
      ]
    )

    // Webhooks : seulement une page publique (relue en base par announceWikiPage)
    announceWikiPage(rows[0].slug)
    return reply.code(201).send(rows[0])
  })

  // PATCH /api/v1/wiki/:slug — update a page (author or admin/mod)
  app.patch('/:slug', {
    preHandler: [rateLimit, requireAuth, guard, validate({ body: UpdateBody })],
  }, async (request, reply) => {
    const user = (request as any).user
    const { slug } = request.params as { slug: string }
    const body = request.body as z.infer<typeof UpdateBody>

    const { rows: existing } = await db.query(
      `SELECT id, author_id FROM wiki_pages WHERE slug = $1`,
      [slug]
    )
    if (!existing.length) return reply.code(404).send({ error: 'Page introuvable.' })

    const role     = await getUserRole(user.userId)
    const isAuthor = existing[0].author_id === user.userId
    if (role === 'member' && !isAuthor) {
      return reply.code(403).send({ error: 'Permission insuffisante pour modifier cette page.' })
    }

    const ogWikiEdit = await moderateText(user.userId, 'wiki', [body.title, body.excerpt, body.content ? textForModeration(body.content) : undefined], { mentionTexts: [body.title, body.excerpt, body.content] })
    if (ogWikiEdit.blocked) return reply.code(422).send(blockedBody(ogWikiEdit))

    const setParts: string[] = ['updated_at = NOW()', 'editor_id = $1']
    const values:   unknown[] = [user.userId]
    let i = 2

    if (body.title     !== undefined) { setParts.push(`title = $${i++}`);     values.push(body.title) }
    if (body.content   !== undefined) { setParts.push(`content = $${i++}`);   values.push(await cleanWikiContent(body.content)) }
    if (body.excerpt   !== undefined) { setParts.push(`excerpt = $${i++}`);   values.push(body.excerpt) }
    if (body.category  !== undefined) { setParts.push(`category = $${i++}`);  values.push(body.category) }
    if (body.is_public !== undefined) { setParts.push(`is_public = $${i++}`); values.push(body.is_public) }

    values.push(existing[0].id)

    const { rows } = await db.query(
      `UPDATE wiki_pages SET ${setParts.join(', ')} WHERE id = $${i} RETURNING slug`,
      values
    )

    return reply.send(rows[0])
  })

  // DELETE /api/v1/wiki/:slug — delete a page (admin / moderator only)
  app.delete('/:slug', { preHandler: [rateLimit, requireAuth, guard] }, async (request, reply) => {
    const user = (request as any).user
    const { slug } = request.params as { slug: string }

    const role = await getUserRole(user.userId)
    if (!['owner', 'admin', 'moderator'].includes(role)) {
      return reply.code(403).send({ error: 'Seuls les admins et modérateurs peuvent supprimer des pages wiki.' })
    }

    const { rowCount } = await db.query(`DELETE FROM wiki_pages WHERE slug = $1`, [slug])
    if (!rowCount) return reply.code(404).send({ error: 'Page introuvable.' })

    return reply.send({ success: true })
  })
}
