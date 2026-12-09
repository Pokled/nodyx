/**
 * L'ancre d'un bloc de la page d'accueil : un lien direct vers lui (`/#vitrine`).
 *
 * Elle se calcule, elle ne s'enregistre pas : le nom du type de bloc, en lettres simples.
 * Deux blocs du même type : le premier garde le nom, les suivants prennent -2, -3…
 * Le même calcul sert à l'éditeur (pour l'afficher) et à la page publique (pour poser l'`id`),
 * donc le lien montré dans l'éditeur mène toujours au bon bloc.
 */

/** Le type de bloc ramené à des lettres sûres pour un `id` : a-z, 0-9 et tirets. */
export function anchorBase(widget: string): string {
	const s = widget
		.normalize('NFD').replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40)
		.replace(/-+$/, '')
	// Un id doit commencer par une lettre pour servir aussi de sélecteur CSS sans échappement.
	return /^[a-z]/.test(s) ? s : `bloc-${s || 'x'}`
}

/** Les ancres de tous les blocs, dans l'ordre de la page. Les places libres n'en ont pas. */
export function blockAnchors(cols: { id: string; widget: string | null }[]): Record<string, string> {
	const out: Record<string, string> = {}
	const used = new Set<string>()
	for (const c of cols) {
		if (!c.widget) continue
		const base = anchorBase(c.widget)
		let a = base
		for (let n = 2; used.has(a); n++) a = `${base}-${n}`
		used.add(a)
		out[c.id] = a
	}
	return out
}
