// Ouvrir une session : la seule façon de le faire, pour toutes les portes de connexion.
// Une session = la clé `session:<jeton>` (lue par requireAuth à chaque requête) + l'index
// `user_sessions:<userId>` (pour tout couper d'un coup : ban, mot de passe changé).
// Sorti de routes/auth.ts le 02/12/2026 : l'étape 2FA rendait un jeton SANS ouvrir de
// session (requireAuth répondait 401 juste après), et elle ne pouvait pas importer
// auth.ts sans import circulaire.
import { redis } from '../config/database'

export const SESSION_TTL = 7 * 24 * 60 * 60 // 7 jours, en secondes

export async function trackSession(userId: string, token: string): Promise<void> {
  const indexKey = `user_sessions:${userId}`
  await redis.sadd(indexKey, token)
  await redis.expire(indexKey, SESSION_TTL)
}

/** Rend le jeton utilisable : sans cette clé, requireAuth le refuse (401). */
export async function openSession(userId: string, token: string): Promise<void> {
  await redis.set(`session:${token}`, userId, 'EX', SESSION_TTL)
  await trackSession(userId, token)
}
