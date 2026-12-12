import type { AnatomyLine, FieldSchema } from './_types'
import type { InstanceNow } from '$lib/homepage/now'

// « Le rendez-vous » (12/12/2026, demandé pour Wildlands) : ce que la communauté a de vivant,
// en quatre portes (le vocal, le chat, le forum, le wiki), chacune avec ce qui s'y passe en ce
// moment ; puis une ligne qui dit que le site tourne sur Nodyx. Un visiteur venu pour le jeu
// découvre qu'il peut parler, écrire et jouer avec les autres, ici même.
//
// Libellés : clés i18n (« hpw. »), jamais de texte en dur. Les chiffres viennent de la page
// (instance.now, thread_count, member_count, online_count), rien n'est inventé.

export const K = 'hpw.rdv.'

export const DOORS = ['voice', 'chat', 'forum', 'wiki'] as const
export type Door = typeof DOORS[number]

export const RDV_SCHEMA: FieldSchema[] = [
	{ key: 'title', type: 'text', label: `${K}title`, example: `${K}title_ph`, default: '' },
	{ key: 'text', type: 'textarea', label: `${K}text`, example: `${K}text_ph`, default: '' },
	{ key: 'cta_text', type: 'text', label: `${K}cta_text`, example: `${K}cta_text_ph`, hint: `${K}cta_hint` },
	{ key: 'show_voice', type: 'boolean', label: `${K}show_voice`, default: true },
	{ key: 'show_chat', type: 'boolean', label: `${K}show_chat`, default: true },
	{ key: 'show_forum', type: 'boolean', label: `${K}show_forum`, default: true },
	{ key: 'show_wiki', type: 'boolean', label: `${K}show_wiki`, default: true },
	{ key: 'show_nodyx', type: 'boolean', label: `${K}show_nodyx`, hint: `${K}show_nodyx_hint`, default: true },
]

export function rdvAnatomy(): AnatomyLine[] {
	return [
		{ labelKey: `${K}anat_doors_l`, textKey: `${K}anat_doors` },
		{ labelKey: `${K}anat_live_l`, textKey: `${K}anat_live` },
		{ labelKey: `${K}anat_nodyx_l`, textKey: `${K}anat_nodyx` },
	]
}

export function rdvStarter(t: (k: string) => string): Record<string, unknown> {
	return {
		title: t(`${K}title_ph`), text: t(`${K}text_ph`), cta_text: t(`${K}cta_text_ph`),
		show_voice: true, show_chat: true, show_forum: true, show_wiki: true, show_nodyx: true,
	}
}

/** Les portes que l'admin a laissées allumées, dans l'ordre (une valeur illisible = allumée). */
export function rdvDoors(config: Record<string, unknown>): Door[] {
	return DOORS.filter(d => config[`show_${d}`] !== false)
}

/** Ce qu'une porte dit de ce qui s'y passe : une clé i18n, ses variables, et si c'est « en direct ». */
export interface DoorLive { key: string; vars?: Record<string, string>; live: boolean }

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

/**
 * La ligne vivante de chaque porte. Le vocal compte qui y parle maintenant ; le chat, le salon
 * où l'on a écrit le plus récemment (dans l'heure) ; le forum, ses sujets. Sans activité, une
 * phrase calme : jamais « 0 personne », qui ferait fuir.
 */
export function doorLive(door: Door, now: InstanceNow, instance: Record<string, unknown>): DoorLive {
	if (door === 'voice') {
		const v = n(now.voice_total)
		if (v === 1) return { key: `${K}live_voice_one`, live: true }
		if (v > 1) return { key: `${K}live_voice_n`, vars: { n: String(v) }, live: true }
		return { key: `${K}calm_voice`, live: false }
	}
	if (door === 'chat') {
		const c = [...now.chat].sort((a, b) => a.minutes_ago - b.minutes_ago)[0]
		if (c) return c.minutes_ago < 1
			? { key: `${K}live_chat_now`, vars: { salon: c.name }, live: true }
			: { key: `${K}live_chat_min`, vars: { salon: c.name, n: String(c.minutes_ago) }, live: true }
		return { key: `${K}calm_chat`, live: false }
	}
	if (door === 'forum') {
		const t = n(instance.thread_count)
		if (t === 1) return { key: `${K}count_forum_one`, live: false }
		if (t > 1) return { key: `${K}count_forum_n`, vars: { n: String(t) }, live: false }
		return { key: `${K}calm_forum`, live: false }
	}
	return { key: `${K}calm_wiki`, live: false }
}

/** Où mène chaque porte. */
export const DOOR_HREF: Record<Door, string> = { voice: '/chat', chat: '/chat', forum: '/forum', wiki: '/wiki' }
