// Sur grand écran, ce n'est pas la fenêtre qui défile mais <main> (+layout.svelte).
// SvelteKit remet la FENÊTRE en haut à chaque nouvelle page, jamais <main> : une page
// ouverte depuis le bas d'un article s'ouvrait donc au milieu ou en bas (bug du 12/12).
// Ce module décide quoi faire de la position de <main> après une navigation.

export type DecisionDefilement = 'top' | 'restore' | 'keep'

interface Nav {
	type: string
	from: { url: URL } | null
	to: { url: URL } | null
}

export function decisionDefilement(nav: Nav): DecisionDefilement {
	const { from, to } = nav
	// Premier affichage, ou sortie du site : rien à faire
	if (nav.type === 'enter' || nav.type === 'leave' || !from || !to) return 'keep'
	// Précédent / suivant du navigateur : on retrouve la position qu'on avait quittée
	if (nav.type === 'popstate') return 'restore'
	// Une ancre (#section) : le navigateur fait défiler jusqu'à elle
	if (to.url.hash) return 'keep'
	// Même page (onglet, filtre, paramètre d'état) : on ne bouge pas,
	// sauf si on change de page dans une liste (?page=2) : on repart du haut
	if (from.url.pathname === to.url.pathname) {
		return from.url.searchParams.get('page') === to.url.searchParams.get('page') ? 'keep' : 'top'
	}
	return 'top'
}

/** La clé d'une position mémorisée : l'adresse sans l'ancre. */
export function clePosition(url: URL): string {
	return url.pathname + url.search
}
