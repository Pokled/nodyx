// « En ce moment » (lot L8, SPECS/NODYX_EDITEUR_ACCUEIL_CDC.md § 5.3 bis) : qui est en vocal, et
// où l'on parle dans le chat depuis moins d'une heure. Lu dans GET /instance/now (jamais le texte
// des messages). Module pur : ce que la page reçoit est nettoyé ici, une réponse abîmée donne
// « rien en ce moment », jamais une page cassée.

export interface NowPerson { username: string; avatar: string | null }
export interface NowVoice { id: string; name: string; description: string; count: number; people: NowPerson[] }
export interface NowChat { id: string; name: string; messages: number; minutes_ago: number }
export interface InstanceNow { voice: NowVoice[]; voice_total: number; chat: NowChat[] }

export const EMPTY_NOW: InstanceNow = { voice: [], voice_total: 0, chat: [] }
/** La page d'accueil redemande l'état toutes les 30 s (le cœur le garde 15 s). */
export const NOW_REFRESH_MS = 30_000

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)
const rows = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[]

/** `voice_total` ne descend jamais sous le salon le plus rempli : chaque présent est quelque part. */
export function nowOf(raw: unknown): InstanceNow {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
	const voice = rows(r.voice)
		.filter(v => str(v.id) && str(v.name))
		.map(v => {
			const people = rows(v.people)
				.filter(p => str(p.username))
				.slice(0, 4)
				.map(p => ({ username: str(p.username), avatar: str(p.avatar) || null }))
			return { id: str(v.id), name: str(v.name), description: str(v.description), count: Math.max(count(v.count), people.length), people }
		})
		.filter(v => v.count > 0)
	const chat = rows(r.chat)
		.filter(c => str(c.id) && str(c.name) && count(c.messages) > 0)
		.map(c => ({ id: str(c.id), name: str(c.name), messages: count(c.messages), minutes_ago: count(c.minutes_ago) }))
	return { voice, voice_total: Math.max(count(r.voice_total), 0, ...voice.map(v => v.count)), chat }
}

/** La grille publiée a-t-elle besoin de cet état ? (« En ce moment », « Le rendez-vous », ou le chiffre « en vocal ») Sinon, la page ne le charge pas. */
export function layoutUsesNow(layout: unknown): boolean {
	const s = JSON.stringify(layout ?? null)
	return s.includes('"widget":"now"') || s.includes('"widget":"meetup"') || s.includes('"measure":"voice"')
}

/** L'adresse d'un salon du chat. */
export function channelHref(id: string): string {
	return `/chat?channel=${encodeURIComponent(id)}`
}

/** La connexion qui ramène dans le salon (le filtre de redirectTo n'accepte qu'un chemin interne). */
export function loginHref(id: string): string {
	return `/auth/login?redirectTo=${encodeURIComponent(channelHref(id))}`
}

/** Depuis quand on parle : la clé i18n et ses variables. */
export function sinceKey(minutes: number): { key: string; vars?: Record<string, string> } {
	return minutes < 1 ? { key: 'hpw.now.since_now' } : { key: 'hpw.now.since_min', vars: { n: String(minutes) } }
}
