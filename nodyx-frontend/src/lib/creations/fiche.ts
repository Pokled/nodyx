// La page d'une fiche (lot C2b-2, maquette nodyx.org/fiche-creation-maquette.html, validée le
// 29/11). Petites fonctions pures : le site d'un lien (toujours écrit à côté du bouton) et
// « il y a 2 jours » dans la langue du membre.

/** Le site d'une adresse, sans « www. » : « remanence.itch.io ». '' si l'adresse est illisible. */
export function siteOf(url: string): string {
	try { return new URL(url).hostname.toLowerCase().replace(/^www\./, '') } catch { return '' }
}

/** « il y a 2 jours », « dans 3 heures »… dans la langue donnée. '' pour une date illisible. */
export function ago(iso: string, locale: string, now: Date = new Date()): string {
	const t = Date.parse(iso)
	if (!Number.isFinite(t)) return ''
	const s = Math.round((t - now.getTime()) / 1000)
	const abs = Math.abs(s)
	const rtf = new Intl.RelativeTimeFormat(locale || 'fr', { numeric: 'auto' })
	if (abs < 60) return rtf.format(0, 'second')
	if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute')
	if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour')
	if (abs < 86400 * 30) return rtf.format(Math.round(s / 86400), 'day')
	if (abs < 86400 * 365) return rtf.format(Math.round(s / (86400 * 30)), 'month')
	return rtf.format(Math.round(s / (86400 * 365)), 'year')
}
