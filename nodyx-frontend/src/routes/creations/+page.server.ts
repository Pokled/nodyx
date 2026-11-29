import { error } from '@sveltejs/kit'
import type { PageServerLoad } from './$types'
import { apiFetch } from '$lib/api'
import { filtersFromUrl, apiQuery } from '$lib/creations/list'
import type { PublicConfig } from '$lib/creations/form'

// La page des créations (lot C3) : la grille et ses filtres, lus dans l'adresse (un filtre se
// partage par un lien, et la page marche sans JavaScript).
export const load: PageServerLoad = async ({ fetch, parent, url }) => {
	const { token, modules } = await parent()
	if (!modules?.creations) error(404, 'Not found')
	const cfgRes = await apiFetch(fetch, '/creations/config').catch(() => null)
	if (!cfgRes?.ok) error(503, 'Unavailable')
	const { config } = await cfgRes.json() as { config: PublicConfig }
	const filters = filtersFromUrl(url.searchParams, config.types.map(t => t.key))
	const listRes = await apiFetch(fetch, `/creations${apiQuery(filters)}`).catch(() => null)
	if (!listRes?.ok) error(503, 'Unavailable')
	const list = await listRes.json() as { creations: Record<string, unknown>[]; next: string | null }
	return { config, filters, items: list.creations ?? [], next: list.next ?? null, loggedIn: !!token }
}
