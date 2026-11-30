/**
 * Les requêtes du module Créations (lot C1). Chaque fonction reçoit la fonction de requête :
 * la route lui passe `db.query`, les tests un vrai PostgreSQL 16 jetable (PGlite) avec toutes
 * les migrations. Le SQL testé est exactement celui qui tourne en prod.
 *
 * Toutes les valeurs passent en paramètres ($1, $2…), jamais dans le texte de la requête.
 */

import { randomUUID } from 'node:crypto'
import { generateSlug } from '../../models/thread'
import { CONFIG_KEY, parseStoredConfig, type CreationsConfig } from './config'
import type { DraftValues, CreationStatus } from './fiche'

export type Query = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>

// ── Réglages ──────────────────────────────────────────────────────────────────

export async function loadConfig(q: Query): Promise<CreationsConfig> {
  const { rows } = await q(`SELECT value FROM instance_settings WHERE key = $1`, [CONFIG_KEY])
  return parseStoredConfig((rows[0] as { value?: string } | undefined)?.value)
}

export async function saveConfig(q: Query, config: CreationsConfig, userId: string): Promise<void> {
  await q(
    `INSERT INTO instance_settings (key, value, is_secret, updated_by, updated_at)
     VALUES ($1, $2, FALSE, $3, NOW())
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [CONFIG_KEY, JSON.stringify(config), userId],
  )
}

// ── Fiches ────────────────────────────────────────────────────────────────────

/** Les colonnes écrites par un brouillon, dans l'ordre des paramètres. */
export const DRAFT_COLUMNS = [
  'type_key', 'type_label', 'title', 'pitch', 'status', 'tool', 'studio',
  'cover_url', 'screenshots', 'video_url', 'try_url', 'steam_url', 'channel_url', 'links',
  'needs', 'need_other', 'terms', 'extra',
] as const

export function draftParams(v: DraftValues): unknown[] {
  return DRAFT_COLUMNS.map(c => (c === 'links' || c === 'extra' ? JSON.stringify(v[c]) : v[c]))
}

/** Ce que voit l'auteur de SA fiche, et ce que voit tout le monde d'une fiche publiée. */
const FICHE_SELECT = `
  c.id, c.slug, c.type_key, c.type_label, c.title, c.pitch, c.status, c.tool, c.studio,
  c.cover_url, c.screenshots, c.video_url, c.try_url, c.steam_url, c.channel_url, c.links,
  c.needs, c.need_other, c.terms, c.extra, c.state, c.removed_reason, c.removed_category, c.thread_id,
  c.published_at, c.advanced_at, c.featured_at, c.created_at, c.updated_at,
  c.author_id, u.username AS author_username, u.avatar AS author_avatar`

/** Les fiches d'un membre qui comptent dans sa limite (une fiche retirée par la modération n'en libère pas). */
export async function countByAuthor(q: Query, communityId: string, authorId: string): Promise<number> {
  const { rows } = await q(
    `SELECT COUNT(*)::int AS n FROM creations WHERE community_id = $1 AND author_id = $2`,
    [communityId, authorId],
  )
  return Number((rows[0] as { n?: number } | undefined)?.n) || 0
}

/** L'adresse d'une fiche. Un titre sans lettre latine (japonais, émojis) donne « creation-<id> », jamais « -<id> ». */
export function creationSlug(title: string, id: string): string {
  const s = generateSlug(title, id)
  return s.startsWith('-') ? `creation${s}` : s
}

export async function createDraft(q: Query, communityId: string, authorId: string, v: DraftValues): Promise<{ id: string; slug: string }> {
  const id = randomUUID()
  const slug = creationSlug(v.title, id)
  const cols = DRAFT_COLUMNS.join(', ')
  const marks = DRAFT_COLUMNS.map((_, i) => `$${i + 5}`).join(', ')
  await q(
    `INSERT INTO creations (id, community_id, author_id, slug, ${cols}) VALUES ($1, $2, $3, $4, ${marks})`,
    [id, communityId, authorId, slug, ...draftParams(v)],
  )
  return { id, slug }
}

/** Modifie un brouillon de SON auteur. null : pas de brouillon à lui sous cet identifiant. */
export async function updateDraft(q: Query, id: string, authorId: string, v: DraftValues): Promise<{ id: string; slug: string } | null> {
  const sets = DRAFT_COLUMNS.map((c, i) => `${c} = $${i + 3}`).join(', ')
  const { rows } = await q(
    `UPDATE creations SET ${sets}, updated_at = NOW()
      WHERE id = $1 AND author_id = $2 AND state = 'draft'
      RETURNING id, slug`,
    [id, authorId, ...draftParams(v)],
  )
  return (rows[0] as { id: string; slug: string } | undefined) ?? null
}

/** Toutes les fiches d'un membre, la plus récemment touchée d'abord (100 au plus). */
export async function listMine(q: Query, communityId: string, authorId: string): Promise<unknown[]> {
  const { rows } = await q(
    `SELECT ${FICHE_SELECT}
       FROM creations c JOIN users u ON u.id = c.author_id
      WHERE c.community_id = $1 AND c.author_id = $2
      ORDER BY c.updated_at DESC
      LIMIT 100`,
    [communityId, authorId],
  )
  return rows
}

export async function getBySlug(q: Query, communityId: string, slug: string): Promise<Record<string, unknown> | null> {
  const { rows } = await q(
    `SELECT ${FICHE_SELECT}
       FROM creations c JOIN users u ON u.id = c.author_id
      WHERE c.community_id = $1 AND c.slug = $2`,
    [communityId, slug],
  )
  return (rows[0] as Record<string, unknown> | undefined) ?? null
}

/** Une fiche de SON auteur, par identifiant (toutes ses colonnes utiles), ou null. */
export async function getOwned(q: Query, communityId: string, id: string, authorId: string): Promise<Record<string, unknown> | null> {
  const { rows } = await q(
    `SELECT ${FICHE_SELECT}
       FROM creations c JOIN users u ON u.id = c.author_id
      WHERE c.community_id = $1 AND c.id = $2 AND c.author_id = $3`,
    [communityId, id, authorId],
  )
  return (rows[0] as Record<string, unknown> | undefined) ?? null
}

/** Passe un brouillon en « retenue » (OctoGuard). false : ce n'est plus un brouillon de cet auteur. */
export async function markHeld(q: Query, id: string, authorId: string): Promise<boolean> {
  const { rows } = await q(
    `UPDATE creations SET state = 'held', updated_at = NOW()
      WHERE id = $1 AND author_id = $2 AND state = 'draft' RETURNING id`,
    [id, authorId],
  )
  return rows.length > 0
}

/** Ordre des états : une fiche « avance » quand elle franchit une étape (idée → … → sorti). */
export const STATUS_RANK: Record<string, number> = { idea: 0, dev: 1, demo: 2, released: 3 }
/** Au plus une remontée dans la vitrine par 24 h, même en franchissant plusieurs étapes. */
export const ADVANCE_COOLDOWN_HOURS = 24

/**
 * Change l'état d'une fiche PUBLIÉE de son auteur. La date d'avancée (tri de la vitrine) ne
 * remonte que si l'état AVANCE et qu'elle n'a pas déjà remonté dans les 24 h : alterner
 * « démo » et « en développement » ne garde pas une fiche en tête. null : pas une fiche
 * publiée de cet auteur.
 */
export async function setStatus(q: Query, id: string, authorId: string, status: string): Promise<{ status: string; advanced: boolean } | null> {
  const { rows } = await q(
    `WITH old AS (SELECT status, advanced_at FROM creations WHERE id = $1 AND author_id = $2 AND state = 'published' FOR UPDATE)
     UPDATE creations c
        SET status = $3,
            updated_at = NOW(),
            advanced_at = CASE
              WHEN $4::int > (CASE old.status WHEN 'idea' THEN 0 WHEN 'dev' THEN 1 WHEN 'demo' THEN 2 ELSE 3 END)
               AND old.advanced_at < NOW() - ($5 || ' hours')::interval
              THEN NOW() ELSE c.advanced_at END
       FROM old
      WHERE c.id = $1
      RETURNING c.status, (c.advanced_at <> old.advanced_at) AS advanced`,
    [id, authorId, status, STATUS_RANK[status], String(ADVANCE_COOLDOWN_HOURS)],
  )
  const r = rows[0] as { status: string; advanced: boolean } | undefined
  return r ? { status: r.status, advanced: r.advanced === true } : null
}

/** Supprime une fiche de SON auteur, brouillon ou publiée (le sujet lié reste). Pas une fiche en relecture ni retirée. */
export async function deleteOwn(q: Query, id: string, authorId: string): Promise<boolean> {
  const { rows } = await q(
    `DELETE FROM creations WHERE id = $1 AND author_id = $2 AND state IN ('draft', 'published') RETURNING id`,
    [id, authorId],
  )
  return rows.length > 0
}

// ── La page d'une fiche : ce qui l'accompagne (lot C2b-2) ──────────────────────

/**
 * Un message du forum (HTML nettoyé) réduit à un extrait de texte brut. Jamais de balise en sortie.
 *
 * Lecture en UN passage, sans expression régulière sur les balises : `/<[^>]*>/g` sur un message
 * hostile (des milliers de « < » jamais fermés) reparcourt la fin du texte à chaque « < » et
 * bloque le cœur (211 s mesurées sur 500 Ko, gotcha « regex à retour arrière »). Ici, chaque
 * caractère est lu une fois : dès qu'il n'y a plus de « > » plus loin, le reste est du texte.
 */
export function excerptOf(html: string, max = 220): string {
  const src = String(html ?? '')
  let out = ''
  let i = 0
  while (i < src.length) {
    const lt = src.indexOf('<', i)
    if (lt === -1) { out += src.slice(i); break }
    out += src.slice(i, lt)
    const gt = src.indexOf('>', lt + 1)
    if (gt === -1) { out += src.slice(lt); break }   // plus aucune balise fermée plus loin : texte
    out += ' '                                       // une balise sépare deux mots
    i = gt + 1
    if (out.length > max * 8) break                  // assez de texte pour l'extrait
  }
  const txt = out
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim()
  return txt.length > max ? txt.slice(0, max - 1).trimEnd() + '…' : txt
}

export interface FicheExtras {
  /** Les derniers messages de l'auteur dans le sujet lié (hors message d'ouverture), le plus récent d'abord */
  advances: { excerpt: string; created_at: string }[]
  /** Réponses du sujet lié (hors message d'ouverture) */
  replies: number
  /** Ses autres créations publiées (3 au plus) */
  others: { slug: string; title: string; type_label: string; cover_url: string }[]
  /** Combien de créations publiées a cet auteur sur l'instance */
  author_published: number
}

/** Ce qui accompagne une fiche sur sa page. Trois requêtes indexées, en parallèle. */
export async function ficheExtras(q: Query, communityId: string, row: { id: string; author_id: string; thread_id: string | null }): Promise<FicheExtras> {
  const [adv, rep, oth] = await Promise.all([
    row.thread_id
      ? q(
          `SELECT p.content, p.created_at FROM posts p
            WHERE p.thread_id = $1 AND p.author_id = $2
              AND p.id <> (SELECT id FROM posts WHERE thread_id = $1 ORDER BY created_at ASC, id ASC LIMIT 1)
            ORDER BY p.created_at DESC
            LIMIT 2`,
          [row.thread_id, row.author_id],
        )
      : Promise.resolve({ rows: [] as unknown[] }),
    row.thread_id
      ? q(`SELECT GREATEST(COUNT(*) - 1, 0)::int AS n FROM posts WHERE thread_id = $1`, [row.thread_id])
      : Promise.resolve({ rows: [{ n: 0 }] as unknown[] }),
    q(
      `SELECT slug, title, type_label, cover_url, COUNT(*) OVER ()::int AS total
         FROM creations
        WHERE community_id = $1 AND author_id = $2 AND state = 'published' AND id <> $3
        ORDER BY advanced_at DESC
        LIMIT 3`,
      [communityId, row.author_id, row.id],
    ),
  ])
  const others = oth.rows as { slug: string; title: string; type_label: string; cover_url: string; total: number }[]
  return {
    advances: (adv.rows as { content: string; created_at: string | Date }[]).map(r => ({
      excerpt: excerptOf(r.content),
      created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    })).filter(a => a.excerpt),
    replies: Number((rep.rows[0] as { n?: number } | undefined)?.n) || 0,
    others: others.map(({ total: _t, ...o }) => o),
    // Les autres + celle-ci si elle est publiée (le total des « autres » vient de la fenêtre, avant la limite de 3)
    author_published: (others[0]?.total ?? 0),
  }
}

// ── L'équipe : retirer, remettre, la création de la semaine (lot C4b) ─────────

export const REMOVAL_CATEGORIES = ['spam', 'harassment', 'hate', 'illegal', 'other'] as const

/** Les fiches pour l'équipe : publiées ou retirées, les plus récemment touchées d'abord (100 au plus). */
export async function listForStaff(q: Query, communityId: string, state: 'published' | 'removed'): Promise<unknown[]> {
  const { rows } = await q(
    `SELECT c.id, c.slug, c.title, c.type_label, c.status, c.state, c.cover_url, c.removed_category, c.removed_reason,
            c.featured_at, c.published_at, c.updated_at, c.author_id, u.username AS author_username
       FROM creations c JOIN users u ON u.id = c.author_id
      WHERE c.community_id = $1 AND c.state = $2
      ORDER BY c.updated_at DESC
      LIMIT 100`,
    [communityId, state],
  )
  return rows
}

/** Une fiche de la communauté, pour une décision de l'équipe (l'auteur, l'état, le titre). */
export async function getForStaff(q: Query, communityId: string, id: string): Promise<{ id: string; slug: string; title: string; state: string; author_id: string } | null> {
  const { rows } = await q(`SELECT id, slug, title, state, author_id FROM creations WHERE community_id = $1 AND id = $2`, [communityId, id])
  return (rows[0] as { id: string; slug: string; title: string; state: string; author_id: string } | undefined) ?? null
}

/** Retire une fiche PUBLIÉE (motif de la liste fermée, précision facultative). Elle cesse d'être la création de la semaine. */
export async function removeCreation(q: Query, id: string, category: string, note: string): Promise<boolean> {
  const { rows } = await q(
    `UPDATE creations SET state = 'removed', removed_category = $2, removed_reason = $3, featured_at = NULL, updated_at = NOW()
      WHERE id = $1 AND state = 'published' RETURNING id`,
    [id, category, note],
  )
  return rows.length > 0
}

/** Remet en ligne une fiche retirée (la décision se défait en un clic). */
export async function restoreCreation(q: Query, id: string): Promise<boolean> {
  const { rows } = await q(
    `UPDATE creations SET state = 'published', removed_category = '', removed_reason = '', updated_at = NOW()
      WHERE id = $1 AND state = 'removed' RETURNING id`,
    [id],
  )
  return rows.length > 0
}

/**
 * La création de la semaine : une seule à la fois. `on` : celle-ci le devient et la précédente
 * cesse de l'être, dans la même requête (rien ne change si la fiche n'est pas publiée). Sinon :
 * elle cesse de l'être.
 */
export async function featureCreation(q: Query, communityId: string, id: string, on: boolean): Promise<boolean> {
  if (!on) {
    const { rows } = await q(`UPDATE creations SET featured_at = NULL WHERE community_id = $1 AND id = $2 AND featured_at IS NOT NULL RETURNING id`, [communityId, id])
    return rows.length > 0
  }
  const { rows } = await q(
    `UPDATE creations SET featured_at = CASE WHEN id = $2 THEN NOW() ELSE NULL END
      WHERE community_id = $1
        AND (id = $2 OR featured_at IS NOT NULL)
        AND EXISTS (SELECT 1 FROM creations t WHERE t.id = $2 AND t.community_id = $1 AND t.state = 'published')
      RETURNING id, featured_at`,
    [communityId, id],
  )
  return (rows as { id: string; featured_at: unknown }[]).some(r => r.id === id && r.featured_at)
}

// ── La liste publique ─────────────────────────────────────────────────────────

export const PAGE_SIZE = 24

export interface ListFilters {
  type?: string
  status?: CreationStatus
  tool?: string
  /** À tester maintenant : une démo jouable, ou un lien pour tester */
  testable?: boolean
  /** Cherche quelqu'un : au moins un besoin */
  seeking?: boolean
  /** Après cette fiche (curseur : date d'avancée + identifiant de la dernière reçue) */
  after?: { advanced_at: string; id: string }
}

/** Les fiches publiées, la plus récemment avancée d'abord. Une page de plus = `next` non nul. */
export async function listPublished(q: Query, communityId: string, f: ListFilters): Promise<{ items: unknown[]; next: { advanced_at: string; id: string } | null }> {
  const params: unknown[] = [communityId]
  const where: string[] = [`c.community_id = $1`, `c.state = 'published'`]
  const add = (sql: (n: number) => string, v: unknown) => { params.push(v); where.push(sql(params.length)) }
  if (f.type) add(n => `c.type_key = $${n}`, f.type)
  if (f.status) add(n => `c.status = $${n}`, f.status)
  if (f.tool) add(n => `lower(c.tool) = lower($${n})`, f.tool)
  if (f.testable) where.push(`(c.status = 'demo' OR c.try_url <> '')`)
  if (f.seeking) where.push(`(cardinality(c.needs) > 0 OR c.need_other <> '')`)
  if (f.after) {
    params.push(f.after.advanced_at, f.after.id)
    where.push(`(c.advanced_at, c.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
  }
  params.push(PAGE_SIZE + 1)
  const { rows } = await q(
    `SELECT c.id, c.slug, c.type_key, c.type_label, c.title, c.pitch, c.status, c.tool, c.studio,
            c.cover_url, c.needs, c.need_other, c.terms, c.advanced_at, c.featured_at,
            -- « À tester » sur la carte : la même règle que le filtre (une démo, ou un lien pour tester)
            (c.status = 'demo' OR c.try_url <> '') AS testable,
            -- Le curseur garde la date À LA MICROSECONDE (une Date JavaScript s'arrête à la
            -- milliseconde : deux fiches avancées dans la même milliseconde se perdraient)
            to_char(c.advanced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at,
            u.username AS author_username, u.avatar AS author_avatar
       FROM creations c JOIN users u ON u.id = c.author_id
      WHERE ${where.join(' AND ')}
      ORDER BY c.advanced_at DESC, c.id DESC
      LIMIT $${params.length}`,
    params,
  )
  const page = rows.slice(0, PAGE_SIZE) as { cursor_at: string; id: string }[]
  const last = page[page.length - 1]
  const next = rows.length > PAGE_SIZE && last ? { advanced_at: last.cursor_at, id: last.id } : null
  const items = page.map(({ cursor_at: _c, ...rest }) => rest)
  return { items, next }
}
