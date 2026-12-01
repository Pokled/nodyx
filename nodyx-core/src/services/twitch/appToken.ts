// Clés Twitch d'une instance, au même endroit pour tout le monde.
//
// Deux applications Twitch peuvent coexister (et coexistent sur nodyx.org) :
//   - celle du Streamer Hub (STREAMER_TWITCH_*) : connexion du streamer, liaison du compte d'un membre,
//     alertes, chat. Ses jetons d'utilisateur et son adresse de retour OAuth lui appartiennent : rien ne
//     la remplace jamais.
//   - celle du widget de l'accueil (TWITCH_*), facultative.
// Pour ce qui ne demande qu'un jeton d'APPLICATION (lire qui est en direct : widget, membres en live),
// n'importe laquelle convient : celle du widget si elle est posée, sinon celle du Hub. Une instance n'a
// donc plus besoin que d'UNE application Twitch.
import { redis } from '../../config/database'

const TOKEN_CACHE_TTL = 55 * 24 * 3600

/** Le cache est rangé PAR application : un jeton n'est valable qu'avec le Client-ID qui l'a obtenu. */
export const tokenCacheKey = (clientId: string) => `twitch:app_token:${clientId}`

export interface TwitchApp { clientId: string; clientSecret: string; source: 'widget' | 'hub' }

const pair = (id?: string, secret?: string) => {
  const a = (id ?? '').trim(), b = (secret ?? '').trim()
  return a && b ? { clientId: a, clientSecret: b } : null
}

/** Les clés pour lire l'API publique (jeton d'application) : widget, sinon Hub, sinon rien. */
export function twitchCredentials(env: NodeJS.ProcessEnv = process.env): TwitchApp | null {
  const w = pair(env.TWITCH_CLIENT_ID, env.TWITCH_CLIENT_SECRET)
  if (w) return { ...w, source: 'widget' }
  const h = pair(env.STREAMER_TWITCH_CLIENT_ID, env.STREAMER_TWITCH_CLIENT_SECRET)
  return h ? { ...h, source: 'hub' } : null
}

/** L'application du Hub est-elle prête pour une connexion OAuth (streamer ou membre) ? */
export function twitchHubReady(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!pair(env.STREAMER_TWITCH_CLIENT_ID, env.STREAMER_TWITCH_CLIENT_SECRET) && !!(env.STREAMER_OAUTH_REDIRECT_URI ?? '').trim()
}

export async function getAppToken(clientId: string, clientSecret: string): Promise<string | null> {
  const key = tokenCacheKey(clientId)
  const cached = await redis.get(key)
  if (cached) return cached
  try {
    const res = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
    })
    if (!res.ok) return null
    const data = await res.json() as { access_token: string; expires_in: number }
    if (!data.access_token) return null
    await redis.set(key, data.access_token, 'EX', TOKEN_CACHE_TTL)
    return data.access_token
  } catch {
    return null
  }
}
