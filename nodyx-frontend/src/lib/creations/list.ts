// La page des créations (lot C3, maquette polygone-maquette, section « Les créations ») : les
// filtres (type, « À tester maintenant », « Cherche quelqu'un ») lus dans l'adresse de la page,
// pour qu'un filtre se partage par un lien. Module pur.

export interface ListFilters {
	type: string
	testable: boolean
	seeking: boolean
}

const KEY_RE = /^[a-z0-9][a-z0-9-]{0,23}$/

/** Les filtres de l'adresse ; un type inconnu de l'instance est ignoré (jamais une page vide par erreur). */
export function filtersFromUrl(sp: URLSearchParams, typeKeys: string[]): ListFilters {
	const type = sp.get('type') ?? ''
	return {
		type: KEY_RE.test(type) && typeKeys.includes(type) ? type : '',
		testable: sp.get('testable') === '1',
		seeking: sp.get('seeking') === '1',
	}
}

/** La requête vers le cœur (GET /creations?…), avec le curseur de la page suivante. */
export function apiQuery(f: ListFilters, after?: string | null): string {
	const p = new URLSearchParams()
	if (f.type) p.set('type', f.type)
	if (f.testable) p.set('testable', '1')
	if (f.seeking) p.set('seeking', '1')
	if (after) p.set('after', after)
	const s = p.toString()
	return s ? `?${s}` : ''
}

/** L'adresse de la page pour ces filtres (sans curseur : un lien partagé montre le début). */
export function pageHref(f: ListFilters): string {
	return `/creations${apiQuery(f)}`
}

/** Le nom d'un type dans les filtres : son nom court (« Jeux ») s'il en a un, sinon son nom. */
export function chipLabel(t: { name: string; short?: string }): string {
	return t.short?.trim() || t.name
}
