/**
 * « En ce moment » (lot L8 de l'éditeur d'accueil, SPECS/NODYX_EDITEUR_ACCUEIL_CDC.md § 5.3 bis) :
 * qui est en vocal, et dans quels salons texte on parle depuis moins d'une heure.
 *
 * Lu par une route PUBLIQUE : on ne renvoie que ce qu'un membre voit déjà en ouvrant le chat.
 * Jamais le texte d'un message, jamais son auteur, jamais un identifiant de compte : un pseudo
 * et un avatar par personne en vocal, 4 au plus par salon.
 */

import type { Server } from 'socket.io'
import { voiceRoom } from '../socket/voice'

export const NOW_PEOPLE_MAX = 4
export const NOW_CHAT_MAX = 6

export interface NowPerson { username: string; avatar: string | null }
export interface NowVoice { id: string; name: string; description: string | null; count: number; people: NowPerson[] }
export interface NowChat { id: string; name: string; messages: number; minutes_ago: number }
export interface InstanceNow { voice: NowVoice[]; voice_total: number; chat: NowChat[] }

type Query = (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>
type SocketLike = { data?: { userId?: unknown; username?: unknown; avatar?: unknown } }
type Rooms = Pick<Server, 'in'> | null

export async function buildInstanceNow(communityId: string, query: Query, io: Rooms): Promise<InstanceNow> {
  const [voiceChannels, chatRows] = await Promise.all([
    query(
      `SELECT id, name, description FROM channels
        WHERE community_id = $1 AND type = 'voice'
        ORDER BY position ASC, created_at ASC`,
      [communityId],
    ),
    // Salons texte actifs : au moins un message (non supprimé) dans l'heure. Les messages
    // retenus par OctoGuard sont dans octoguard_held, pas ici : ils ne comptent pas.
    query(
      `SELECT c.id, c.name,
              COUNT(m.id)::int AS messages,
              FLOOR(EXTRACT(EPOCH FROM (NOW() - MAX(m.created_at))) / 60)::int AS minutes_ago
         FROM channels c
         JOIN channel_messages m ON m.channel_id = c.id
        WHERE c.community_id = $1 AND c.type = 'text'
          AND m.is_deleted IS NOT TRUE
          AND m.created_at > NOW() - INTERVAL '1 hour'
        GROUP BY c.id, c.name
        ORDER BY MAX(m.created_at) DESC
        LIMIT $2`,
      [communityId, NOW_CHAT_MAX],
    ),
  ])
  const voiceRows = voiceChannels.rows as { id: string; name: string; description: string | null }[]
  const chatList = chatRows.rows as { id: string; name: string; messages: unknown; minutes_ago: unknown }[]

  const everyone = new Set<string>()
  const voice: NowVoice[] = []
  if (io) {
    const rosters = await Promise.all(voiceRows.map(c =>
      io.in(voiceRoom(c.id)).fetchSockets().catch(() => [] as SocketLike[]),
    ))
    voiceRows.forEach((c, i) => {
      // Une personne avec deux onglets dans le salon ne compte qu'une fois
      const seen = new Map<string, NowPerson>()
      for (const s of rosters[i] as SocketLike[]) {
        const uid = s.data?.userId
        const username = s.data?.username
        if (typeof uid !== 'string' || typeof username !== 'string' || seen.has(uid)) continue
        seen.set(uid, { username, avatar: typeof s.data?.avatar === 'string' ? s.data.avatar : null })
      }
      if (!seen.size) return
      for (const uid of seen.keys()) everyone.add(uid)
      voice.push({ id: c.id, name: c.name, description: c.description || null, count: seen.size, people: [...seen.values()].slice(0, NOW_PEOPLE_MAX) })
    })
  }

  return {
    voice,
    voice_total: everyone.size,
    chat: chatList.map(r => ({ id: r.id, name: r.name, messages: Number(r.messages) || 0, minutes_ago: Math.max(0, Number(r.minutes_ago) || 0) })),
  }
}
