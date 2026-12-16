// Pages de l'administration déjà refaites sur le kit admin (routes/admin/admin-kit.css)
// et sur le thème clair/sombre. La refonte avance par lots : tant qu'une page n'est pas
// dans cette liste, l'admin entière reste sombre comme avant (.nx-on-dark), pour ne
// jamais montrer une barre latérale claire à côté d'un contenu encore codé en sombre.
// Lu par routes/+layout.svelte (feuille thémée) et routes/admin/+layout.svelte.
export const ADMIN_THEMED_ROUTES: readonly string[] = [
	'/admin', '/admin/members',
	// Lot 1 : gestion de la communauté
	'/admin/grades', '/admin/categories', '/admin/tags', '/admin/moderation', '/admin/audit-log',
	// OctoGuard 2, livraison 3a
	'/admin/octoguard', '/admin/octoguard/rules', '/admin/octoguard/sandbox',
	// OctoGuard 2, livraison 3b
	'/admin/octoguard/templates', '/admin/octoguard/logs', '/admin/octoguard/mutes',
	'/admin/octoguard/welcome', '/admin/octoguard/commands', '/admin/octoguard/webhook',
	// OctoGuard 2, livraison 3c
	'/admin/octoguard/guide', '/admin/octoguard/member-view',
	// OctoGuard 2, mise en conformité (E4h) : Signalements dans OctoGuard
	'/admin/octoguard/reports',
	// Lot 4b : le barème des sanctions
	'/admin/octoguard/ladder',
	// Lot 6 : le bouclier anti-raid
	'/admin/octoguard/shield',
	// Lot 7 : les chartes
	'/admin/octoguard/charter',
	// Intégrations : les webhooks de la communauté (D38-D39)
	'/admin/webhooks',
	// Rapports de bug d'un jeu (16/12/2026)
	'/admin/bugs',
	'/admin/creations',
	'/admin/creations/fiches',
]

// Sous-pages dynamiques déjà migrées (fiche d'un membre : /admin/members/<id>)
const ADMIN_THEMED_PREFIXES: readonly string[] = ['/admin/members/']

export function isAdminThemed(pathname: string): boolean {
	const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
	return ADMIN_THEMED_ROUTES.includes(path) || ADMIN_THEMED_PREFIXES.some((p) => path.startsWith(p))
}

// Encre lisible posée sur une couleur choisie par l'admin (grade, étiquette) :
// noir sur fond clair, blanc sur fond sombre. Une couleur invalide retombe sur
// du blanc (fond supposé sombre), jamais sur un texte invisible.
export function inkOn(hex: string | null | undefined): string {
	const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim())
	if (!m) return '#fff'
	const n = parseInt(m[1], 16)
	const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
	return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? '#111' : '#fff'
}
