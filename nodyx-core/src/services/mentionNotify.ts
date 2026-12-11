// Prévenir les personnes mentionnées : le point UNIQUE, pour le chat et le forum
// (SPECS/NODYX_MENTIONS_CDC.md). Avant le 13/11/2026, chaque endroit avait sa copie :
// le premier message d'un nouveau sujet ne prévenait personne, et la notification sur
// le téléphone d'une mention du chat affichait le HTML brut du message.
//
// Destinataires = personnes mentionnées (resolveMentions) + groupes développés au
// serveur (mentionGroups, droits vérifiés, plafonné). Jamais l'auteur. Une personne qui
// regarde déjà le salon n'est pas dérangée (elle lit le message en direct).
import { db } from '../config/database'
import { io } from '../socket/io'
import * as NotificationModel from '../models/notification'
import { resolveMentions } from '../utils/mentions'
import { groupRecipients, isTeam, eventKey } from './mentionGroups'
import { recipientRules, accepts, isQuietNow } from './mentionPrefs'
import { sendPushToUser } from '../routes/notifications'
import { resolveServerLocale, pushStrings } from '../i18n/serverStrings'

export type MentionWhere =
  | { kind: 'chat'; channelId: string; messageId?: string | null }
  | { kind: 'forum'; threadId: string; postId: string | null }

/** Texte brut court d'un message (pour la notification du téléphone). Jamais de HTML. */
export function plainText(html: string, max = 80): string {
  const t = (html ?? '')
    .replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|div|li|h[1-6])>/gi, ' ')
    .replace(/<[^<>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

export async function notifyMentions(opts: {
  html: string
  communityId: string
  actorId: string
  actorName: string
  where: MentionWhere
}): Promise<number> {
  const { html, communityId, actorId, actorName, where } = opts
  const people = await resolveMentions(html, communityId).catch(() => [] as string[])
  const groups = await groupRecipients(html, communityId, actorId).catch(() => new Map<string, string>())
  const recipients = new Map<string, string | null>()
  people.forEach(id => recipients.set(id, null))
  groups.forEach((key, id) => { if (!recipients.has(id)) recipients.set(id, key) })
  recipients.delete(actorId)
  if (!recipients.size) return 0

  // D54-D55 : ce que chaque destinataire accepte (sourdine, « qui peut me mentionner »,
  // heures calmes). L'équipe passe toujours : c'est elle qui protège.
  const actorTeam = await isTeam(communityId, actorId).catch(() => false)
  const rules = await recipientRules([...recipients.keys()], actorId).catch(() => new Map())

  // Qui regarde déjà ce salon : pas dérangé
  const viewing = new Set<string>()
  if (where.kind === 'chat' && io) {
    const sockets = await io.in(`channel:${where.channelId}`).fetchSockets().catch(() => [])
    sockets.forEach(s => { if (s.data.activeChannel === where.channelId) viewing.add(s.data.userId as string) })
  }

  // @inscrits : la notification dit QUEL événement (« Léa a prévenu les inscrits de Raid »)
  const eventIds = [...new Set([...groups.values()].map(k => eventKey(k)?.id).filter((x): x is string => !!x))]
  const eventTitles = new Map<string, string>()
  const eventLooks = new Map<string, { game_cover: string | null; icon: string | null; icon_color: string | null }>()
  if (eventIds.length) {
    const { rows } = await db.query<{ id: string; title: string; game_cover: string | null; icon: string | null; icon_color: string | null }>(
      `SELECT e.id, e.title, g.cover_path AS game_cover, e.icon, e.icon_color
       FROM events e LEFT JOIN event_games g ON g.id = e.game_id WHERE e.id = ANY($1::uuid[])`, [eventIds])
    rows.forEach(r => { eventTitles.set(r.id, r.title); eventLooks.set(r.id, { game_cover: r.game_cover, icon: r.icon, icon_color: r.icon_color }) })
  }

  const body = plainText(html)
  let sent = 0
  for (const [userId, group] of recipients) {
    if (viewing.has(userId)) continue
    const rule = rules.get(userId)
    if (rule && !accepts(rule, actorTeam)) continue
    // Heures calmes : la notification attend dans la cloche, sans son ni téléphone
    const quiet = !!rule && isQuietNow(rule.prefs)
    const meta: Record<string, unknown> = where.kind === 'chat'
      ? { channel_id: where.channelId, ...(where.messageId ? { message_id: where.messageId } : {}) }
      : {}
    if (group) meta.group = group
    const ev = group ? eventKey(group) : null
    if (ev) {
      meta.event_id = ev.id; meta.event_title = eventTitles.get(ev.id) ?? null
      // La jaquette (ou l'icône) au moment de l'envoi, pour la notification (D66)
      const look = eventLooks.get(ev.id)
      if (look && (look.game_cover || look.icon)) meta.event_look = look
    }
    if (quiet) meta.quiet = true
    // Rafale (D55) : déjà une mention non lue du même auteur, au même endroit, depuis moins
    // de 10 minutes → on la COMPTE au lieu d'en créer une autre ; ni son ni téléphone.
    if (!group && rule?.prefs.bursts !== false) {
      const same = where.kind === 'chat' ? `meta->>'channel_id' = $3` : `thread_id = $3::uuid`
      const { rows: prev } = await db.query<{ id: string }>(
        `SELECT id FROM notifications
         WHERE user_id = $1 AND actor_id = $2 AND type = 'mention' AND is_read = false
           AND created_at > NOW() - INTERVAL '10 minutes' AND ${same} AND COALESCE(meta->>'ghost', '') <> 'true'
         ORDER BY created_at DESC LIMIT 1`,
        [userId, actorId, where.kind === 'chat' ? where.channelId : where.threadId]).catch(() => ({ rows: [] as { id: string }[] }))
      if (prev[0]) {
        // La rafale garde l'identifiant de SON PREMIER message : effacer un message suivant
        // ne la transforme pas en fantôme (mentionGhosts lui donne sa propre notification)
        await db.query(
          `UPDATE notifications SET meta = COALESCE(meta, '{}'::jsonb)
             || jsonb_build_object('count', COALESCE((meta->>'count')::int, 1) + 1, 'last_at', NOW())
           WHERE id = $1`,
          [prev[0].id]).catch(() => {})
        if (io) io.to(`user:${userId}`).emit('notification:new', { unreadCount: await NotificationModel.getUnreadCount(userId).catch(() => 0) })
        sent++
        continue
      }
    }
    try {
      await NotificationModel.create({
        user_id: userId, type: 'mention', actor_id: actorId,
        thread_id: where.kind === 'forum' ? where.threadId : null,
        post_id:   where.kind === 'forum' ? where.postId : null,
        meta: Object.keys(meta).length ? meta : null,
      })
      sent++
    } catch { continue }
    if (io) {
      const count = await NotificationModel.getUnreadCount(userId).catch(() => 0)
      io.to(`user:${userId}`).emit('notification:new', { unreadCount: count })
      if (where.kind === 'chat' && !quiet) io.to(`user:${userId}`).emit('chat:mention')
    }
    if (where.kind === 'chat' && !quiet) {
      // Un push envoyé n'est plus retraduisible : la langue du DESTINATAIRE
      const { rows } = await db.query<{ locale: string | null }>(`SELECT locale FROM users WHERE id = $1`, [userId]).catch(() => ({ rows: [] as { locale: string | null }[] }))
      const locale = resolveServerLocale(rows[0]?.locale, process.env.NODYX_COMMUNITY_LANGUAGE)
      sendPushToUser(userId, { title: pushStrings(locale).mentionTitle(actorName), body, type: 'mention', tag: 'chat-mention', url: '/chat' }).catch(() => {})
    }
  }
  return sent
}
