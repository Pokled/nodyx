// Le bloc « À venir » (lot L3, maquette « Agenda ») : les prochains événements, lus dans
// l'agenda de la communauté (R10 : rien à recopier). Même règle d'heure que le calendrier
// (lib/eventTime.ts, showZone) : au rendu serveur l'heure de l'organisateur, puis celle du
// visiteur ; une journée entière reste une date, la même pour tout le monde.
// Module pur, testé sans navigateur.

export interface AgendaEvent {
	id: string
	title: string
	starts_at: string
	is_all_day: boolean
	timezone: string | null
	location: string
}

/** Les événements à venir, du plus proche au plus lointain, sous une forme sûre. */
export function upcomingEvents(raw: unknown, now: Date = new Date()): AgendaEvent[] {
	const list = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []
	return list
		.filter(e => e && typeof e.id === 'string' && typeof e.title === 'string' && typeof e.starts_at === 'string')
		.filter(e => {
			const t = Date.parse(e.starts_at as string)
			// Une journée entière reste « à venir » jusqu'à la fin de ce jour
			return Number.isFinite(t) && (e.is_all_day ? t + 86_400_000 : t) > now.getTime()
		})
		.map(e => ({
			id: e.id as string,
			title: (e.title as string).trim(),
			starts_at: e.starts_at as string,
			is_all_day: e.is_all_day === true,
			timezone: typeof e.timezone === 'string' && e.timezone ? e.timezone : null,
			location: typeof e.location === 'string' ? e.location.trim() : '',
		}))
		.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
}

/** Les morceaux d'une date, dans un fuseau et une langue : la pastille et la ligne grise. */
export function eventParts(ev: Pick<AgendaEvent, 'starts_at' | 'is_all_day'>, timeZone: string, locale: string): { day: string; month: string; weekday: string; time: string | null } {
	const d = new Date(ev.starts_at)
	const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...o, timeZone }).format(d)
	const weekday = f({ weekday: 'long' })
	return {
		day: f({ day: 'numeric' }),
		month: f({ month: 'short' }),
		weekday: weekday.charAt(0).toLocaleUpperCase(locale) + weekday.slice(1),
		time: ev.is_all_day ? null : f({ hour: '2-digit', minute: '2-digit' }),
	}
}
