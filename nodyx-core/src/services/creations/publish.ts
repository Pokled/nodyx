/**
 * Publier une fiche création (lot C2a, SPECS/NODYX_CREATIONS_CDC.md § 8.1).
 *
 * Tout ou rien : la fiche passe à « published » ET son sujet lié naît dans la catégorie réglée
 * (sujet + premier message + lien de la fiche vers le sujet), dans UNE transaction sur une
 * connexion dédiée. Si une seule étape échoue, rien n'est écrit et la fiche garde son état.
 *
 * Appelé de deux endroits : la route « publier » (fiche en brouillon) et l'approbation d'une
 * fiche retenue par OctoGuard (fiche « held »). La condition `state = $2` dans la mise à jour
 * fait que deux appels simultanés ne publient jamais deux fois : le second ne trouve plus rien.
 */

import { db, redis } from '../../config/database'
import { awardPoints, REPUTATION } from '../../models/reputation'
import { announceThread } from '../webhooks/announce'
import { generateSlug } from '../../models/thread'
import { sanitize } from '../../utils/sanitize'
import { creationThreadStrings, resolveServerLocale } from '../../i18n/serverStrings'
import { DRAFT_COLUMNS, draftParams } from './store'
import type { DraftValues } from './fiche'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface FicheTexts {
  title: string; pitch: string; studio: string; tool: string; need_other: string
  try_url: string; steam_url: string; channel_url: string; video_url: string
  links: { name: string; url: string }[]
  extra: Record<string, { name: string; values: string[] }>
}

/** Tout ce qu'un membre a écrit sur sa fiche, pour OctoGuard : les noms ET les adresses des liens. */
export function moderationTexts(f: FicheTexts): string[] {
  return [
    f.title, f.pitch, f.studio, f.tool, f.need_other,
    ...Object.values(f.extra ?? {}).flatMap(e => e.values),
    ...(f.links ?? []).flatMap(l => [l.name, l.url]),
    f.try_url, f.steam_url, f.channel_url, f.video_url,
  ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
}

/**
 * Ce que l'équipe relit dans la file « À relire » : chaque valeur écrite par le membre, un
 * paragraphe par valeur, échappée. Aucun libellé (rien à traduire côté serveur) : le nom, la
 * phrase, puis le reste, les liens en clair.
 */
export function reviewHtml(f: FicheTexts): string {
  return moderationTexts(f).map(s => `<p>${esc(s)}</p>`).join('')
}

/** Le premier message du sujet lié : la phrase de la fiche et le lien vers elle. Langue de l'instance (écrit une fois en base). */
export function firstPostHtml(f: { pitch: string; title: string }, slug: string, lang = process.env.NODYX_COMMUNITY_LANGUAGE): string {
  const s = creationThreadStrings(resolveServerLocale(null, lang))
  const pitch = f.pitch.trim() ? `<p>${esc(f.pitch)}</p>` : ''
  return sanitize(`${pitch}<p><a href="/creations/${encodeURIComponent(slug)}">${esc(s.seeFiche)}</a></p>`)
}

export interface Published { thread_id: string; slug: string; title: string; author_id: string }

/**
 * Publie la fiche `creationId` si elle est dans l'état `from`. null : rien publié (elle n'est
 * plus dans cet état, ou une étape a échoué ; tout est annulé).
 */
/** Une connexion dédiée (transaction). Les tests passent un vrai PostgreSQL jetable. */
export interface TxClient {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>
  release(): void
}

export async function publishCreation(
  creationId: string, from: 'draft' | 'held', categoryId: string,
  connect: () => Promise<TxClient> = () => db.connect() as unknown as Promise<TxClient>,
): Promise<Published | null> {
  const client = await connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query<{ slug: string; title: string; pitch: string; author_id: string }>(
      `UPDATE creations
          SET state = 'published', published_at = NOW(), advanced_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND state = $2
        RETURNING slug, title, pitch, author_id`,
      [creationId, from],
    )
    const c = rows[0]
    if (!c) { await client.query('ROLLBACK'); return null }
    const { rows: t } = await client.query<{ id: string }>(
      `INSERT INTO threads (category_id, author_id, title) VALUES ($1, $2, $3) RETURNING id`,
      [categoryId, c.author_id, c.title],
    )
    const threadId = t[0].id
    await client.query(`UPDATE threads SET slug = $1 WHERE id = $2`, [generateSlug(c.title, threadId), threadId])
    await client.query(`INSERT INTO posts (thread_id, author_id, content) VALUES ($1, $2, $3)`, [threadId, c.author_id, firstPostHtml(c, c.slug)])
    await client.query(`UPDATE creations SET thread_id = $2 WHERE id = $1`, [creationId, threadId])
    await client.query('COMMIT')
    return { thread_id: threadId, slug: c.slug, title: c.title, author_id: c.author_id }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    console.warn('[creations] publish failed, nothing written:', err)
    return null
  } finally {
    client.release()
  }
}

/**
 * Après une publication réussie : comme un sujet du forum (cache des listes, +10 de
 * réputation, annonce aux webhooks). Effets secondaires : l'appelant les isole, leur échec ne
 * dit jamais « rien publié ».
 */
export async function afterPublish(p: Published): Promise<void> {
  await redis.incr('threads:cache:ver').catch(() => {})
  await awardPoints(p.author_id, REPUTATION.THREAD)
  announceThread(p.thread_id)
}

/** Une fiche retenue puis refusée, ou laissée sans décision : elle redevient un brouillon (rien n'est perdu pour l'auteur). */
export async function releaseHeldCreation(
  creationId: string,
  query: (sql: string, params: unknown[]) => Promise<unknown> = (sql, params) => db.query(sql, params),
): Promise<void> {
  await query(`UPDATE creations SET state = 'draft', updated_at = NOW() WHERE id = $1 AND state = 'held'`, [creationId])
}

// ── Modifier une fiche publiée (lot C2a-2) ────────────────────────────────────

type Q = (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>
const dbq: Q = (sql, params) => db.query(sql, params)

/**
 * Applique une modification à une fiche PUBLIÉE de son auteur, et garde le titre du sujet lié
 * accordé au nom de la fiche, tout ou rien. null : rien appliqué (ce n'est plus une fiche publiée
 * de cet auteur, ou une étape a échoué).
 */
export async function applyPublishedEdit(
  creationId: string, authorId: string, v: DraftValues,
  connect: () => Promise<TxClient> = () => db.connect() as unknown as Promise<TxClient>,
): Promise<{ id: string; thread_id: string | null } | null> {
  const client = await connect()
  try {
    await client.query('BEGIN')
    const sets = DRAFT_COLUMNS.map((c, i) => `${c} = $${i + 3}`).join(', ')
    const { rows } = await client.query<{ id: string; thread_id: string | null }>(
      `UPDATE creations SET ${sets}, updated_at = NOW()
        WHERE id = $1 AND author_id = $2 AND state = 'published'
        RETURNING id, thread_id`,
      [creationId, authorId, ...draftParams(v)],
    )
    const c = rows[0]
    if (!c) { await client.query('ROLLBACK'); return null }
    if (c.thread_id) {
      await client.query(`UPDATE threads SET title = $1 WHERE id = $2 AND author_id = $3`, [v.title, c.thread_id, authorId])
    }
    await client.query('COMMIT')
    return c
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    console.warn('[creations] edit failed, nothing written:', err)
    return null
  } finally {
    client.release()
  }
}

/** Une modification de cette fiche attend-elle déjà l'équipe ? (une seule à la fois : sinon, approuver l'ancienne après la nouvelle ramènerait la fiche en arrière) */
export async function hasPendingEdit(creationId: string, query: Q = dbq): Promise<boolean> {
  const { rows } = await query(
    `SELECT 1 FROM octoguard_held
      WHERE kind = 'creation_edit' AND status = 'pending' AND payload->>'creation_id' = $1
      LIMIT 1`,
    [creationId],
  )
  return rows.length > 0
}

/**
 * L'auteur d'une fiche vient de répondre dans son sujet lié : la fiche remonte dans la vitrine,
 * au plus une fois par 24 h (même règle que le changement d'état). Une réponse d'un autre membre
 * ne fait rien remonter. Ne lève jamais : une réponse du forum ne dépend pas des créations.
 */
export async function advanceOnAuthorPost(threadId: string, authorId: string, query: Q = dbq): Promise<void> {
  try {
    await query(
      `UPDATE creations SET advanced_at = NOW()
        WHERE thread_id = $1 AND author_id = $2 AND state = 'published'
          AND advanced_at < NOW() - INTERVAL '24 hours'`,
      [threadId, authorId],
    )
  } catch { /* la réponse est publiée ; la vitrine attendra la prochaine */ }
}
