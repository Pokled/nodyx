// Jeton d'application Twitch (client_credentials), partagé par tout ce qui lit l'API Helix publique :
// le widget Twitch de l'accueil et les membres en live. Caché 55 jours dans Redis (valide 60 côté Twitch).
// Sans TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET, rien n'est appelé : null.
import { redis } from '../../config/database'

export const TOKEN_CACHE_KEY = 'twitch:app_token'
const TOKEN_CACHE_TTL = 55 * 24 * 3600

export function twitchCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.TWITCH_CLIENT_ID
  const clientSecret = process.env.TWITCH_CLIENT_SECRET
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

export async function getAppToken(clientId: string, clientSecret: string): Promise<string | null> {
  const cached = await redis.get(TOKEN_CACHE_KEY)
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
    await redis.set(TOKEN_CACHE_KEY, data.access_token, 'EX', TOKEN_CACHE_TTL)
    return data.access_token
  } catch {
    return null
  }
}
