// Ce que le bloc Chiffres sait compter (lot L4, SPECS/NODYX_EDITEUR_ACCUEIL_CDC.md §5.2, maquette
// « Chiffres »). Chaque chiffre se lit dans Nodyx (R10 : aucune donnée à recopier) et ouvre la
// bonne page. Un chiffre à zéro ne s'affiche pas : un visiteur ne voit jamais « 0 en ligne ».
// Module pur : la valeur se calcule à partir de ce que la page a déjà chargé (le contexte).
//
// « En vocal » (lot L8) : les personnes en vocal maintenant, lues dans GET /instance/now.

export type MeasureId = 'members' | 'online' | 'threads' | 'posts' | 'category' | 'tag' | 'event' | 'voice'

export const MEASURES: { id: MeasureId; nameKey: string; clickKey: string }[] = [
	{ id: 'members', nameKey: 'hpe.m_members', clickKey: 'hpe.m_click_members' },
	{ id: 'online', nameKey: 'hpe.m_online', clickKey: 'hpe.m_click_members' },
	{ id: 'voice', nameKey: 'hpe.m_voice', clickKey: 'hpe.m_click_chat' },
	{ id: 'threads', nameKey: 'hpe.m_threads', clickKey: 'hpe.m_click_forum' },
	{ id: 'posts', nameKey: 'hpe.m_posts', clickKey: 'hpe.m_click_forum' },
	{ id: 'category', nameKey: 'hpe.m_category', clickKey: 'hpe.m_click_category' },
	{ id: 'tag', nameKey: 'hpe.m_tag', clickKey: 'hpe.m_click_forum' },
	{ id: 'event', nameKey: 'hpe.m_event', clickKey: 'hpe.m_click_event' },
]

/** Ce que la page a chargé et que les chiffres lisent. */
export interface MeasureCtx {
	member_count?: number
	online_count?: number
	/** Personnes en vocal maintenant (lot L8), chargé seulement si la grille en a besoin */
	voice_total?: number
	thread_count?: number
	post_count?: number
	categories?: { slug: string; name: string; thread_count?: number }[]
	tags?: { slug: string; name: string; thread_count?: number }[]
	next_event?: { id: string; title?: string; starts_at: string } | null
}

/** Un chiffre tel que l'admin l'a réglé. */
export interface MeasureItem { measure?: string; category?: string; tag?: string; label?: string }

export interface MeasureValue {
	/** La valeur brute : 0 = le chiffre ne s'affiche pas */
	n: number
	/** Ce qui s'écrit en grand (« 6 j » pour un événement) */
	shown: string
	href: string
	/** La phrase par défaut sous le chiffre, si l'admin n'en a pas écrit (clé i18n, ou nom lu dans Nodyx) */
	defaultLabel: { key?: string; text?: string; vars?: Record<string, string> }
}

/** Jours entiers avant une date (arrondi au jour supérieur : demain à 9 h = 1 j). Passé : 0. */
export function daysUntil(iso: string, now: Date = new Date()): number {
	const t = Date.parse(iso)
	if (!Number.isFinite(t)) return 0
	const ms = t - now.getTime()
	return ms <= 0 ? 0 : Math.ceil(ms / 86_400_000)
}

const nonNeg = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

export function measureValue(item: MeasureItem, ctx: MeasureCtx, now: Date = new Date()): MeasureValue {
	switch (item.measure) {
		case 'online': return { n: nonNeg(ctx.online_count), shown: String(nonNeg(ctx.online_count)), href: '/members', defaultLabel: { key: 'common.online' } }
		case 'voice': return { n: nonNeg(ctx.voice_total), shown: String(nonNeg(ctx.voice_total)), href: '/chat', defaultLabel: { key: 'hpe.m_voice_label' } }
		case 'threads': return { n: nonNeg(ctx.thread_count), shown: String(nonNeg(ctx.thread_count)), href: '/forum', defaultLabel: { key: 'common.topics' } }
		case 'posts': return { n: nonNeg(ctx.post_count), shown: String(nonNeg(ctx.post_count)), href: '/forum', defaultLabel: { key: 'home.stat_posts' } }
		case 'category': {
			const c = ctx.categories?.find(x => x.slug === item.category)
			const n = nonNeg(c?.thread_count)
			return { n, shown: String(n), href: c ? `/forum/${encodeURIComponent(c.slug)}` : '/forum', defaultLabel: c ? { text: c.name } : { key: 'common.topics' } }
		}
		case 'tag': {
			const t = ctx.tags?.find(x => x.slug === item.tag)
			const n = nonNeg(t?.thread_count)
			return { n, shown: String(n), href: '/forum', defaultLabel: t ? { text: t.name } : { key: 'common.topics' } }
		}
		case 'event': {
			const e = ctx.next_event
			const n = e ? daysUntil(e.starts_at, now) : 0
			return { n, shown: n ? `${n} j` : '0', href: e ? `/calendar/${encodeURIComponent(e.id)}` : '/calendar', defaultLabel: { key: 'hpe.m_event_label' } }
		}
		default: return { n: nonNeg(ctx.member_count), shown: String(nonNeg(ctx.member_count)), href: '/members', defaultLabel: { key: 'common.members' } }
	}
}

/** Les chiffres d'une ancienne barre de stats (avant le lot L4) : ses quatre compteurs, dans l'ordre. */
const LEGACY: Record<string, MeasureId> = { members: 'members', online: 'online', threads: 'threads', posts: 'posts' }
export function legacyItems(config: Record<string, unknown>): MeasureItem[] {
	const stats = Array.isArray(config.stats) ? (config.stats as unknown[]) : ['members', 'online', 'threads', 'posts']
	return stats.filter((s): s is string => typeof s === 'string' && s in LEGACY).map(s => ({ measure: LEGACY[s], label: '' }))
}

/** La grille publiée compte-t-elle des sujets par tag ? (sinon, la page ne charge pas les tags) */
export function layoutUsesTags(layout: unknown): boolean {
	return JSON.stringify(layout ?? null).includes('"measure":"tag"')
}

/** Ce que les chiffres lisent, tiré de ce que la page a chargé (réponses brutes de l'API). */
export function measureExtras(src: { categories?: unknown; tags?: unknown; events?: unknown }, now: Date = new Date()): Pick<MeasureCtx, 'categories' | 'tags' | 'next_event'> {
	type Row = { slug?: unknown; name?: unknown; thread_count?: unknown }
	const list = (v: unknown) => (Array.isArray(v) ? (v as Row[]) : [])
		.filter(r => typeof r?.slug === 'string' && r.slug && typeof r.name === 'string')
		.map(r => ({ slug: r.slug as string, name: r.name as string, thread_count: typeof r.thread_count === 'number' ? r.thread_count : Number(r.thread_count) || 0 }))
	const events = (Array.isArray(src.events) ? src.events : []) as { id?: unknown; title?: unknown; starts_at?: unknown }[]
	const next = events
		.filter(e => typeof e?.id === 'string' && typeof e.starts_at === 'string' && Date.parse(e.starts_at) > now.getTime())
		.sort((a, b) => Date.parse(a.starts_at as string) - Date.parse(b.starts_at as string))[0]
	return {
		categories: list(src.categories),
		tags: list(src.tags),
		next_event: next ? { id: next.id as string, title: typeof next.title === 'string' ? next.title : '', starts_at: next.starts_at as string } : null,
	}
}
