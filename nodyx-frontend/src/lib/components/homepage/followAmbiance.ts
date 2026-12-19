import { getContext, setContext } from 'svelte'

/**
 * « Suivre l'ambiance » (SPECS/NODYX_APPARENCE_CDC.md), côté widgets.
 *
 * Quand la grille suit l'ambiance de l'instance, l'ambiance est la SEULE
 * source des couleurs d'accent : un widget ignore alors la couleur d'accent
 * réglée pour lui seul (vitrine d'articles, stream Twitch, bannière
 * d'annonce), sinon un orange fixé il y a des mois restait au milieu d'une
 * ambiance Synthwave (retour de Jonathan, 29/09). L'interrupteur est
 * désactivé par défaut : rien ne change pour qui ne l'active pas.
 */
const KEY = 'nx-follow-ambiance'

/** GridRenderer : publie l'état (getter, pour rester réactif). */
export function provideFollowAmbiance(get: () => boolean): void {
	setContext(KEY, get)
}

/** Widget : à appeler à l'initialisation ; renvoie un getter. */
export function useFollowAmbiance(): () => boolean {
	return getContext<(() => boolean) | undefined>(KEY) ?? (() => false)
}

/**
 * Une seule source de couleurs (étape 1 du regroupement, 19/12) : dès qu'une
 * instance a PUBLIÉ son ambiance (écran Apparence), la grille d'accueil la
 * suit toujours. Il n'y a plus d'interrupteur pour s'en détacher : deux
 * réglages de couleurs pour une même page, c'était le conflit.
 *
 * Sans ambiance publiée, rien ne change : la grille garde ses couleurs à
 * elle (sleemstudio a une grille verte personnalisée, nodyx.org et demo les
 * couleurs par défaut) jusqu'à leur passage à l'Apparence. L'ancien choix
 * « suivre » reste honoré pour qui l'avait allumé.
 *
 * `shell` = l'ambiance publiée, ou l'aperçu en direct de l'écran Apparence :
 * l'admin y voit déjà ce que la publication donnera sur l'accueil.
 */
export function gridFollowsAmbiance(
	theme: object | null | undefined,
	shell: object | null | undefined,
): boolean {
	return !!shell || (theme as { follow_ambiance?: unknown } | null | undefined)?.follow_ambiance === true
}

/** Le thème de grille avec la règle ci-dessus appliquée. */
export function withAmbianceRule<T extends object>(
	theme: T | null | undefined,
	shell: object | null | undefined,
): T {
	return { ...(theme ?? {}), follow_ambiance: gridFollowsAmbiance(theme, shell) } as T
}
