// « Présenter mon projet » (lot C2b-1, SPECS/NODYX_CREATIONS_CDC.md § 3.1, maquette
// polygone-maquette, écran « Présenter mon projet ») : l'état du formulaire en 4 étapes et sa
// traduction vers l'API du cœur. Module pur : le cœur revérifie tout (services/creations/fiche.ts),
// ici on aide le membre (préfixe https ajouté, nom d'un lien deviné, étape à rouvrir sur une erreur).

export const STATUSES = ['idea', 'dev', 'demo', 'released'] as const
export type CreationStatus = typeof STATUSES[number]
export const TERMS = ['volunteer', 'revenue_share', 'paid'] as const
export type CreationTerms = typeof TERMS[number]
export const MAX_SCREENSHOTS = 8
export const MAX_LINKS = 8

/** Ce que le cœur envoie au formulaire (GET /creations/config). */
export interface PublicConfig {
	types: { key: string; name: string; short?: string; icon: string; needs_tool: boolean }[]
	tools: { quick: string[]; all: string[]; free: boolean }
	needs: { families: { name: string; items: string[]; terms: boolean }[]; other: boolean }
	fields: { id: string; name: string; multi: boolean; options: string[]; types: string[]; allow_add: boolean }[]
}

export interface FormState {
	type_key: string
	title: string
	pitch: string
	status: CreationStatus
	tool: string
	studio: string
	cover_url: string
	screenshots: string[]
	video_url: string
	try_url: string
	steam_url: string
	channel_url: string
	links: { name: string; url: string }[]
	needs: string[]
	need_other: string
	terms: '' | CreationTerms
	extra: Record<string, string[]>
}

export function emptyState(config: PublicConfig): FormState {
	return {
		type_key: config.types[0]?.key ?? '', title: '', pitch: '', status: 'idea', tool: '', studio: '',
		cover_url: '', screenshots: [], video_url: '', try_url: '', steam_url: '', channel_url: '', links: [],
		needs: [], need_other: '', terms: '', extra: {},
	}
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** Une fiche enregistrée (GET /creations/mine), remise dans le formulaire. */
export function stateFromFiche(row: Record<string, unknown>, config: PublicConfig): FormState {
	const extra: Record<string, string[]> = {}
	const rawExtra = row.extra && typeof row.extra === 'object' ? row.extra as Record<string, unknown> : {}
	for (const [k, v] of Object.entries(rawExtra)) extra[k] = strs((v as { values?: unknown } | null)?.values)
	const status = (STATUSES as readonly string[]).includes(row.status as string) ? row.status as CreationStatus : 'idea'
	const terms = (TERMS as readonly string[]).includes(row.terms as string) ? row.terms as CreationTerms : ''
	return {
		...emptyState(config),
		type_key: str(row.type_key), title: str(row.title), pitch: str(row.pitch), status, tool: str(row.tool), studio: str(row.studio),
		cover_url: str(row.cover_url), screenshots: strs(row.screenshots).slice(0, MAX_SCREENSHOTS), video_url: str(row.video_url),
		try_url: str(row.try_url), steam_url: str(row.steam_url), channel_url: str(row.channel_url),
		links: (Array.isArray(row.links) ? row.links : []).map(l => ({ name: str((l as { name?: unknown }).name), url: str((l as { url?: unknown }).url) })),
		needs: strs(row.needs), need_other: str(row.need_other), terms, extra,
	}
}

/**
 * Une adresse tapée sans « https:// » (la maquette écrit « remanence.itch.io/cartouche ») : on
 * l'ajoute. Une adresse qui a déjà un protocole est laissée telle quelle : le cœur refusera
 * « http: » ou « javascript: » avec un message clair, on ne les déguise jamais en https.
 */
export function withHttps(v: string): string {
	const s = v.trim()
	if (!s) return ''
	if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s
	return `https://${s.replace(/^\/+/, '')}`
}

/** Les sites qu'on reconnaît à leur adresse (marques, jamais traduites). */
const KNOWN_SITES: [RegExp, string][] = [
	[/(^|\.)gog\.com$/, 'GOG'],
	[/(^|\.)epicgames\.com$/, 'Epic Games'],
	[/(^|\.)bandcamp\.com$/, 'Bandcamp'],
	[/(^|\.)itch\.io$/, 'itch.io'],
	[/(^|\.)steampowered\.com$/, 'Steam'],
	[/(^|\.)(discord\.gg|discord\.com)$/, 'Discord'],
	[/(^|\.)github\.com$/, 'GitHub'],
	[/(^|\.)gitlab\.com$/, 'GitLab'],
	[/(^|\.)codeberg\.org$/, 'Codeberg'],
	[/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'],
	[/(^|\.)twitch\.tv$/, 'Twitch'],
	[/(^|\.)artstation\.com$/, 'ArtStation'],
	[/(^|\.)sketchfab\.com$/, 'Sketchfab'],
	[/(^|\.)soundcloud\.com$/, 'SoundCloud'],
	[/(^|\.)kickstarter\.com$/, 'Kickstarter'],
	[/(^|\.)patreon\.com$/, 'Patreon'],
	[/(^|\.)gamejolt\.com$/, 'Game Jolt'],
]

/** Le nom d'un lien deviné depuis son adresse (« Le nom se remplit tout seul quand on reconnaît l'adresse »). '' : inconnu. */
export function guessLinkName(url: string): string {
	try {
		const host = new URL(withHttps(url)).hostname.toLowerCase().replace(/^www\./, '')
		return KNOWN_SITES.find(([re]) => re.test(host))?.[1] ?? ''
	} catch { return '' }
}

/** Faut-il annoncer les conditions ? Oui dès qu'un besoin d'une famille « avec conditions » est coché (charte). */
export function needsTerms(config: PublicConfig, needs: string[]): boolean {
	return config.needs.families.some(f => f.terms && f.items.some(i => needs.includes(i)))
}

/** Le type choisi demande-t-il un outil ? */
export function typeNeedsTool(config: PublicConfig, typeKey: string): boolean {
	return config.types.find(t => t.key === typeKey)?.needs_tool === true
}

/** Les champs en plus qui concernent ce type. */
export function fieldsFor(config: PublicConfig, typeKey: string): PublicConfig['fields'] {
	return config.fields.filter(f => f.types.includes(typeKey))
}

/** Ce que le formulaire envoie au cœur : adresses complétées, ce qui ne concerne pas le type retiré. */
export function toPayload(s: FormState, config: PublicConfig): Record<string, unknown> {
	const fields = new Set(fieldsFor(config, s.type_key).map(f => f.id))
	const extra: Record<string, string[]> = {}
	for (const [k, v] of Object.entries(s.extra)) if (fields.has(k) && v.length) extra[k] = v
	return {
		type_key: s.type_key, title: s.title.trim(), pitch: s.pitch.trim(), status: s.status,
		tool: typeNeedsTool(config, s.type_key) ? s.tool.trim() : '', studio: s.studio.trim(),
		cover_url: s.cover_url, screenshots: s.screenshots.slice(0, MAX_SCREENSHOTS), video_url: withHttps(s.video_url),
		try_url: withHttps(s.try_url), steam_url: withHttps(s.steam_url), channel_url: withHttps(s.channel_url),
		links: s.links.filter(l => l.url.trim() || l.name.trim()).slice(0, MAX_LINKS).map(l => ({ name: l.name.trim(), url: withHttps(l.url) })),
		needs: s.needs, need_other: config.needs.other ? s.need_other.trim() : '',
		terms: s.terms, extra,
	}
}

/** L'étape (1 à 4) où se trouve un champ que le cœur a refusé : le formulaire y retourne. */
export function stepOfField(field: string): 1 | 2 | 3 | 4 {
	const f = field.replace(/[[.].*$/, '')
	if (['cover_url', 'screenshots', 'video_url'].includes(f)) return 2
	if (['try_url', 'steam_url', 'channel_url', 'links'].includes(f)) return 3
	if (['needs', 'need_other', 'terms'].includes(f)) return 4
	return 1
}

/** Peut-on passer à l'étape suivante ? Seule l'étape 1 a des obligations (un type, un nom). */
export function stepReady(s: FormState, step: number): boolean {
	return step !== 1 || (!!s.type_key && s.title.trim().length > 0)
}
