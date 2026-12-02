// Ouvrir une session : la seule façon de le faire, pour toutes les portes de connexion.
// Une session = la clé `session:<jeton>` (lue par requireAuth à chaque requête) + l'index
// `user_sessions:<userId>` (pour tout couper d'un coup : ban, mot de passe changé).
// Sorti de routes/auth.ts le 02/12/2026 : l'étape 2FA rendait un jeton SANS ouvrir de
// session (requireAuth répondait 401 juste après), et elle ne pouvait pas importer
// auth.ts sans import circulaire.
import { redis } from '../config/database'
import { io } from '../socket/io'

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

/** Coupe TOUTES les sessions du membre (ban, mot de passe réinitialisé, compte fermé). */
export async function invalidateUserSessions(userId: string): Promise<void> {
  const indexKey = `user_sessions:${userId}`
  const tokens = await redis.smembers(indexKey)
  if (tokens.length > 0) {
    await redis.del(...tokens.map((t: string) => `session:${t}`), indexKey)
  } else {
    await redis.del(indexKey)
  }
}

/** Ferme les connexions en direct (Socket.IO) du membre, sauf celle ouverte avec
 *  `keepToken`. Couper la session dans Redis bloque les REQUÊTES, pas une connexion déjà
 *  ouverte : sans ça, un appareil « déconnecté » recevait encore le chat en direct. */
export async function disconnectLiveSockets(userId: string, keepToken: string | null): Promise<void> {
  if (!io) return
  const sockets = await io.in(`user:${userId}`).fetchSockets().catch(() => [])
  for (const s of sockets) {
    if (keepToken && (s.handshake.auth as { token?: string })?.token === keepToken) continue
    s.emit('session:revoked')
    s.disconnect(true)
  }
}
