// L'écran des réglages du module Créations (lot C4a) : petites fonctions pures. Le cœur
// revérifie tout (services/creations/config.ts) ; ici on évite à l'admin les erreurs bêtes.

const KEY_RE = /^[a-z0-9][a-z0-9-]{0,23}$/

/** Une clé (« un-jeu ») tirée d'un nom, unique parmi `taken`, au format du cœur (24 caractères au plus). */
export function keyFrom(name: string, taken: string[], fallback = 'type'): string {
	let base = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
		.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20).replace(/-+$/, '')
	if (!KEY_RE.test(base)) base = fallback
	let key = base, n = 2
	while (taken.includes(key)) key = `${base}-${n++}`
	return key
}

/** Déplace l'élément `i` d'un cran (vers le haut : -1, vers le bas : +1). Hors bornes : liste inchangée. */
export function moveItem<T>(list: T[], i: number, d: -1 | 1): T[] {
	const j = i + d
	if (i < 0 || i >= list.length || j < 0 || j >= list.length) return list
	const out = [...list]
	;[out[i], out[j]] = [out[j], out[i]]
	return out
}

/** Ajoute une valeur à une liste de puces : espaces resserrés, sans doublon (casse ignorée), dans la limite. */
export function addChip(list: string[], value: string, max: number, maxLen = 40): string[] {
	const v = value.replace(/\s+/g, ' ').trim()
	if (!v || v.length > maxLen || list.length >= max) return list
	if (list.some(x => x.toLowerCase() === v.toLowerCase())) return list
	return [...list, v]
}

/** Ce qui empêche d'allumer le module : au moins un type allumé, et la catégorie des sujets liés. */
export function cannotEnable(c: { types: { enabled: boolean }[]; thread_category: string }): ('no_type' | 'no_category')[] {
	const out: ('no_type' | 'no_category')[] = []
	if (!c.types.some(t => t.enabled)) out.push('no_type')
	if (!c.thread_category) out.push('no_category')
	return out
}

/**
 * Le chemin d'un réglage refusé par le cœur (« types[1].key »), dit en mots pour l'admin :
 * la clé i18n de la section et le numéro de ligne (à partir de 1). null : chemin inconnu.
 */
export function fieldPlace(path: string): { key: string; n?: number } | null {
	const m = /^([a-z_]+)(?:\.([a-z_]+))?(?:\[(\d+)\])?/.exec(path ?? '')
	if (!m) return null
	const [, a, b, idx] = m
	const n = idx !== undefined ? Number(idx) + 1 : undefined
	if (a === 'types') return { key: 'cre.a.place.types', n }
	if (a === 'tools') return { key: b === 'quick' ? 'cre.a.place.quick' : 'cre.a.place.all', n }
	if (a === 'needs') return { key: 'cre.a.place.families', n }
	if (a === 'fields') return { key: 'cre.a.place.fields', n }
	if (a === 'thread_category') return { key: 'cre.a.place.topics' }
	if (a === 'max_per_member') return { key: 'cre.a.place.limit' }
	return null
}
