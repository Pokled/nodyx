// Membres en live (lot L10, D-E4) : qui est en direct sur Twitch, parmi les membres qui l'ont choisi.
// Un seul appel groupé à Twitch (100 chaînes par appel) toutes les 2 minutes, résultat gardé dans Redis
// et poussé aux membres connectés quand il change. Jamais rien pour un membre qui ne l'a pas activé,
// jamais rien si l'admin a éteint le module ou si l'instance n'a pas de clés Twitch.
import { db, redis } from '../config/database'
import { isModuleEnabled } from '../middleware/requireModule'
import { getAppToken, twitchCredentials } from './twitch/appToken'
import type { Server } from 'socket.io'

export const MODULE_ID = 'members-live'
export const CACHE_KEY = 'members:live'
const CACHE_TTL = 5 * 60
const HELIX_MAX = 100

export interface LiveCandidate { user_id: string; username: string; avatar: string | null; twitch_login: string }
export interface HelixStream { user_login: string; title: string; game_name: string; viewer_count: number; started_at: string; type: string }
export interface LiveMember {
  user_id: string; username: string; avatar: string | null
  login: string; url: string; title: string; game: string; viewers: number; started_at: string
}

/** Paquets de 100 pseudos au plus (limite de Helix), sans doublon, en minuscules. */
export function chunkLogins(logins: string[]): string[][] {
  const uniq = [...new Set(logins.map(l => l.toLowerCase()).filter(l => /^[a-z0-9_]{1,25}$/.test(l)))]
  const out: string[][] = []
  for (let i = 0; i < uniq.length; i += HELIX_MAX) out.push(uniq.slice(i, i + HELIX_MAX))
  return out
}

/** Adresse Helix pour un paquet : un paramètre user_login par chaîne. */
export function helixStreamsUrl(logins: string[]): string {
  const p = new URLSearchParams()
  for (const l of logins) p.append('user_login', l)
  p.set('first', String(HELIX_MAX))
  return `https://api.twitch.tv/helix/streams?${p.toString()}`
}

/** Rapproche les directs Twitch des membres. Seul un direct « live » compte. Trié du plus ancien au plus récent. */
export function matchLive(candidates: LiveCandidate[], streams: HelixStream[]): LiveMember[] {
  const byLogin = new Map(candidates.map(c => [c.twitch_login.toLowerCase(), c]))
  const out: LiveMember[] = []
  for (const s of streams) {
    if (s.type !== 'live') continue
    const c = byLogin.get(String(s.user_login).toLowerCase())
    if (!c || out.some(o => o.user_id === c.user_id)) continue
    out.push({
      user_id: c.user_id, username: c.username, avatar: c.avatar,
      login: c.twitch_login.toLowerCase(), url: `https://www.twitch.tv/${encodeURIComponent(c.twitch_login.toLowerCase())}`,
      title: String(s.title ?? '').slice(0, 140), game: String(s.game_name ?? '').slice(0, 80),
      viewers: Number.isFinite(s.viewer_count) ? s.viewer_count : 0, started_at: s.started_at,
    })
  }
  return out.sort((a, b) => a.started_at.localeCompare(b.started_at))
}

/** Signature d'une liste : change seulement si quelqu'un arrive, part, ou change de titre ou de jeu. */
export function signature(list: LiveMember[]): string {
  return list.map(m => `${m.user_id}|${m.title}|${m.game}`).sort().join('\n')
}

/** La liste en cache (vide si le module est éteint ou si rien n'a encore été lu). */
export async function getMembersLive(): Promise<LiveMember[]> {
  if (!(await isModuleEnabled(MODULE_ID))) return []
  try {
    const raw = await redis.get(CACHE_KEY)
    return raw ? (JSON.parse(raw) as LiveMember[]) : []
  } catch { return [] }
}

async function candidates(): Promise<LiveCandidate[]> {
  const { rows } = await db.query<LiveCandidate>(
    `SELECT u.id AS user_id, u.username, u.avatar, u.twitch_login
       FROM user_profiles p
       JOIN users u ON u.id = p.user_id
      WHERE p.live_share AND u.twitch_login IS NOT NULL AND u.twitch_login <> ''
        AND EXISTS (SELECT 1 FROM community_members cm WHERE cm.user_id = u.id)
      LIMIT 1000`)
  return rows
}

/** Une lecture : interroge Twitch, met le cache à jour, prévient les membres connectés si ça a changé. */
export async function refreshMembersLive(io: Server | null): Promise<LiveMember[]> {
  const before = await redis.get(CACHE_KEY).catch(() => null)
  let list: LiveMember[] = []
  const creds = twitchCredentials()
  if (creds && await isModuleEnabled(MODULE_ID)) {
    const cands = await candidates()
    if (cands.length) {
      const token = await getAppToken(creds.clientId, creds.clientSecret)
      if (!token) return before ? JSON.parse(before) as LiveMember[] : [] // Twitch indisponible : on garde la dernière lecture
      const streams: HelixStream[] = []
      for (const chunk of chunkLogins(cands.map(c => c.twitch_login))) {
        try {
          const res = await fetch(helixStreamsUrl(chunk), { headers: { 'Client-ID': creds.clientId, Authorization: `Bearer ${token}` } })
          if (!res.ok) return before ? JSON.parse(before) as LiveMember[] : []
          const data = await res.json() as { data?: HelixStream[] }
          streams.push(...(data.data ?? []))
        } catch { return before ? JSON.parse(before) as LiveMember[] : [] }
      }
      list = matchLive(cands, streams)
    }
  }
  const prev: LiveMember[] = before ? (() => { try { return JSON.parse(before) } catch { return [] } })() : []
  await redis.set(CACHE_KEY, JSON.stringify(list), 'EX', CACHE_TTL).catch(() => {})
  if (signature(prev) !== signature(list)) io?.to('presence').emit('members:live', list)
  return list
}
