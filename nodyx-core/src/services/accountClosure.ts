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

/** Réponse commune des portes de connexion quand le compte est en fermeture. */
export async function closingResponse(userId: string, closing: Closing) {
  return {
    error: 'Ce compte est fermé et sera effacé bientôt.',
    code: 'ACCOUNT_CLOSING',
    scheduled_for: closing.scheduled_for,
    restore_token: await issueRestoreToken(userId),
  }
}
