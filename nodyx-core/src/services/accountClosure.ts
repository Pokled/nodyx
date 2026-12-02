// Fermer son compte, et changer d'avis (CDC « Mon compte », lot B, étapes B2 et B3).
//
// Jour 0 : le compte est FERMÉ. Il quitte la communauté (son adhésion est gardée telle
// quelle pour la lui rendre), ses inscriptions aux événements à venir sont retirées (D7),
// toutes ses sessions et connexions en direct sont coupées. Ses messages restent.
// Pendant 7 jours, se reconnecter propose de garder le compte (rien de silencieux : un
// jeton de retour à usage unique, c'est la personne qui clique). Jour 7 : effacement
// (lot suivant).
import crypto from 'crypto'
import { db, redis } from '../config/database'
import { invalidateUserSessions, disconnectLiveSockets } from './sessions'
import { hashPassword } from '../models/user'
import { isContainedUploadPath } from '../utils/uploadPath'
import fs from 'fs/promises'
import path from 'path'

const UPLOADS_DIR = path.join(process.cwd(), 'uploads')

export const GRACE_DAYS = 7
const RESTORE_TTL = 10 * 60 // le jeton de retour vaut 10 minutes

export type Closing = { scheduled_for: string }

/** Le compte est-il en fermeture (fermé, pas encore effacé) ? Rend la date d'effacement. */
export async function closingOf(userId: string): Promise<Closing | null> {
  const { rows: [r] } = await db.query<{ scheduled_for: Date }>(
    `SELECT deletion_requested_at + make_interval(days => $2) AS scheduled_for
       FROM users WHERE id = $1 AND deletion_requested_at IS NOT NULL AND deleted_at IS NULL`,
    [userId, GRACE_DAYS]
  )
  // Une ligne sans date valide = pas en fermeture : cette fonction est sur le chemin de
  // TOUTES les connexions, elle ne doit jamais les faire tomber.
  const quand = r?.scheduled_for ? new Date(r.scheduled_for) : null
  return quand && !Number.isNaN(quand.getTime()) ? { scheduled_for: quand.toISOString() } : null
}

/** Ferme le compte (une transaction), puis coupe sessions et connexions. */
export async function closeAccount(userId: string): Promise<Closing> {
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    // La photo de l'adhésion se prend DANS PostgreSQL : passer par JavaScript tronquait
    // joined_at à la milliseconde (vu sur le banc : la date d'arrivée revenait différente).
    await client.query(
      `UPDATE users SET deletion_requested_at = NOW(), closing_membership = (
         SELECT COALESCE(jsonb_agg(to_jsonb(cm) - 'user_id'), '[]'::jsonb)
           FROM community_members cm WHERE cm.user_id = $1)
        WHERE id = $1`, [userId]
    )
    await client.query(`DELETE FROM community_members WHERE user_id = $1`, [userId])
    // D7 : libérer les places des événements à venir ; les passés restent (c'est de l'histoire)
    await client.query(
      `DELETE FROM event_rsvps r USING events e
        WHERE r.event_id = e.id AND r.user_id = $1 AND e.starts_at > NOW()`, [userId]
    )
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    client.release()
  }
  await invalidateUserSessions(userId)
  await disconnectLiveSockets(userId, null)
  return (await closingOf(userId))!
}

/** Rend le compte (une transaction) : la même place dans la communauté qu'avant. */
export async function restoreAccount(userId: string): Promise<boolean> {
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const { rows: [u] } = await client.query(
      `SELECT 1 FROM users
        WHERE id = $1 AND deletion_requested_at IS NOT NULL AND deleted_at IS NULL FOR UPDATE`, [userId]
    )
    if (!u) { await client.query('ROLLBACK'); return false }
    // Restitution exacte, dans PostgreSQL (mêmes valeurs, microsecondes comprises)
    await client.query(
      `INSERT INTO community_members (community_id, user_id, role, joined_at, grade_id)
       SELECT m.community_id, $1, m.role, m.joined_at, m.grade_id
         FROM users u, jsonb_to_recordset(COALESCE(u.closing_membership, '[]'::jsonb))
              AS m(community_id uuid, role varchar, joined_at timestamp, grade_id uuid)
        WHERE u.id = $1
       ON CONFLICT (community_id, user_id) DO NOTHING`, [userId]
    )
    await client.query(
      `UPDATE users SET deletion_requested_at = NULL, closing_membership = NULL WHERE id = $1`, [userId]
    )
    await client.query('COMMIT')
    return true
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    client.release()
  }
}

/** Jeton de retour : remis à qui vient de prouver son identité (mot de passe, et 2FA). */
export async function issueRestoreToken(userId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex')
  await redis.set(`account_restore:${token}`, userId, 'EX', RESTORE_TTL)
  return token
}

/** Consomme le jeton (une seule fois) ; rend le compte concerné ou null. */
export async function consumeRestoreToken(token: string): Promise<string | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null
  const key = `account_restore:${token}`
  const userId = await redis.get(key)
  if (!userId) return null
  const deleted = await redis.del(key)
  return deleted === 1 ? userId : null // deux clics simultanés : un seul gagne
}

/** D8 : le membre banni ne peut plus se connecter ; ce jeton, remis après le bon mot de
 *  passe, lui permet de demander l'effacement de son compte. 10 minutes, un seul usage. */
export async function issueEraseToken(userId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex')
  await redis.set(`account_erase:${token}`, userId, 'EX', RESTORE_TTL)
  return token
}
/** Lit le jeton SANS le consommer (vérifier le code 2FA d'abord : une faute de frappe ne
 *  doit pas obliger à tout recommencer). */
export async function peekEraseToken(token: string): Promise<string | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null
  return (await redis.get(`account_erase:${token}`)) ?? null
}
export async function consumeEraseToken(token: string): Promise<string | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null
  const key = `account_erase:${token}`
  const userId = await redis.get(key)
  if (!userId) return null
  return (await redis.del(key)) === 1 ? userId : null
}

/** Le compte est-il sous bannissement actif ? */
export async function isBanned(userId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM community_bans WHERE user_id = $1 AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`, [userId]
  )
  return rows.length > 0
}

/** Ce qu'on ajoute à la réponse BANNED de la connexion (mot de passe déjà vérifié) : de quoi
 *  effacer son compte, ou, s'il est déjà en fermeture, la date et de quoi l'annuler. */
export async function bannedExtras(userId: string) {
  const closing = await closingOf(userId)
  return closing
    ? { closing: true, scheduled_for: closing.scheduled_for, restore_token: await issueRestoreToken(userId) }
    : { erase_token: await issueEraseToken(userId) }
}

/** Réponse commune des portes de connexion quand le compte est en fermeture. */
export async function closingResponse(userId: string, closing: Closing) {
  return {
    error: 'Ce compte est fermé et sera effacé bientôt.',
    code: 'ACCOUNT_CLOSING',
    scheduled_for: closing.scheduled_for,
    restore_token: await issueRestoreToken(userId),
  }
}

// ── Jour 7 : l'effacement, en « pierre tombale » (CDC compte, B4) ────────────
// La ligne `users` RESTE (elle tient les sujets, réponses, messages du chat et messages
// privés : D1, D2), mais vidée : plus rien ne relie ces contenus à la personne. Le pseudo
// d'origine redevient libre. Ce qui est personnel part ; la clé publique ECDH reste (sans
// elle, l'autre personne ne relirait plus ses messages privés chiffrés).

/** Données personnelles supprimées (table, colonne du compte). Les CONTENUS restent. */
const PERSONAL: Array<[string, string]> = [
  ['user_profiles', 'user_id'],                // profil, avatar, bannière, liens
  ['status_posts', 'author_id'],               // publications du profil (sa vitrine)
  ['creations', 'author_id'],                  // D5 : fiches de création
  ['notifications', 'user_id'],
  ['push_subscriptions', 'user_id'],
  ['password_resets', 'user_id'],
  ['follows', 'follower_id'], ['follows', 'following_id'],
  ['user_mention_prefs', 'user_id'],
  ['user_mention_mutes', 'user_id'], ['user_mention_mutes', 'muted_user_id'],
  ['e2e_key_backups', 'user_id'],              // sauvegarde (chiffrée) de SA clé privée
  ['authenticator_devices', 'user_id'], ['authenticator_challenges', 'user_id'], ['authenticator_enrollment_tokens', 'user_id'],
  ['streamer_oauth_tokens', 'user_id'], ['streamer_audio_library', 'owner_user_id'], ['streamer_audio_playlists', 'owner_user_id'], ['streamer_obs_scenes', 'owner_user_id'],
  ['extension_storage', 'user_id'],
  ['member_notes', 'user_id'],                 // notes de l'équipe SUR la personne
  ['charter_signatures', 'user_id'], ['charter_views', 'user_id'], ['charter_welcome_pending', 'user_id'], ['charter_bot_stops', 'user_id'],
  ['canvas_board_collaborators', 'user_id'], ['canvas_board_views', 'user_id'],
]

/** Un fichier d'avatar ou de bannière envoyé ICI (chemin du serveur, nom généré). */
function ownUploadFile(value: string | null | undefined): string | null {
  if (!value) return null
  let p = value
  try { if (/^https?:\/\//i.test(value)) p = new URL(value).pathname } catch { return null }
  if (!/^\/uploads\/(avatars|banners)\/[0-9a-f-]{36}\.(png|jpe?g|webp|gif)$/i.test(p)) return null
  return isContainedUploadPath(p) ? p : null
}

/** Efface UN compte arrivé au jour 7. Rend false s'il n'est pas (ou plus) à effacer. */
export async function eraseAccount(userId: string): Promise<boolean> {
  const unusable = await hashPassword(crypto.randomBytes(32).toString('hex')) // plus aucun mot de passe ne correspond
  const client = await db.connect()
  let files: string[] = []
  try {
    await client.query('BEGIN')
    const { rows: [u] } = await client.query(
      `SELECT id FROM users
        WHERE id = $1 AND deleted_at IS NULL AND deletion_requested_at IS NOT NULL
          AND deletion_requested_at <= NOW() - make_interval(days => $2)
        FOR UPDATE`, [userId, GRACE_DAYS]
    )
    if (!u) { await client.query('ROLLBACK'); return false }

    const { rows: [prof] } = await client.query<{ avatar_url: string | null; banner_url: string | null }>(
      `SELECT avatar_url, banner_url FROM user_profiles WHERE user_id = $1`, [userId]
    )
    const { rows: [usr] } = await client.query<{ avatar: string | null }>(`SELECT avatar FROM users WHERE id = $1`, [userId])
    files = [prof?.avatar_url, prof?.banner_url, usr?.avatar].map(ownUploadFile).filter((f): f is string => !!f)

    // Pseudo de pierre tombale : unique, sans rien de la personne
    let tomb = ''
    for (let i = 0; i < 5 && !tomb; i++) {
      const c = `membre-parti-${crypto.randomBytes(4).toString('hex')}`
      const { rows } = await client.query(`SELECT 1 FROM users WHERE username = $1`, [c])
      if (rows.length === 0) tomb = c
    }
    if (!tomb) throw new Error('pseudo de pierre tombale introuvable')

    for (const [table, col] of PERSONAL) {
      await client.query(`DELETE FROM ${table} WHERE ${col} = $1`, [userId])
    }
    // Les rares endroits qui recopient le pseudo en texte
    await client.query(`UPDATE admin_audit_log SET actor_username = $2 WHERE actor_id = $1`, [userId, tomb])
    await client.query(`UPDATE whisper_messages SET username = $2 WHERE user_id = $1`, [userId, tomb])

    await client.query(
      `UPDATE users SET
         username = $2, email = $3, password = $4,
         avatar = NULL, bio = NULL, points = 0, linked_instances = '{}',
         registration_ip = NULL, last_seen_ip = NULL, locale = NULL,
         email_verification_token = NULL, email_verification_expires_at = NULL,
         totp_enabled = false, totp_secret = NULL, twitch_id = NULL, twitch_login = NULL,
         closing_membership = NULL, deleted_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [userId, tomb, `${userId}@efface.invalid`, unusable]
    )
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    client.release()
  }
  // Les fichiers après le COMMIT : un échec de disque n'annule pas l'effacement
  for (const f of files) await fs.unlink(path.join(UPLOADS_DIR, f.slice('/uploads/'.length))).catch(() => {})
  await invalidateUserSessions(userId)
  return true
}

/** La passe périodique : efface les comptes arrivés au jour 7. Un échec n'arrête pas les autres. */
export async function eraseDueAccounts(): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM users
      WHERE deleted_at IS NULL AND deletion_requested_at IS NOT NULL
        AND deletion_requested_at <= NOW() - make_interval(days => $1)
      ORDER BY deletion_requested_at LIMIT 50`, [GRACE_DAYS]
  )
  let n = 0
  for (const r of rows) {
    try { if (await eraseAccount(r.id)) n++ }
    catch (e) { console.error('[comptes] effacement en échec pour', r.id, e) }
  }
  if (n > 0) console.log(`[comptes] ${n} compte(s) effacé(s) (jour 7)`)
  return n
}
