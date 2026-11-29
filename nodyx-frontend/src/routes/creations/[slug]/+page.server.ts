import { error } from '@sveltejs/kit'
import type { PageServerLoad } from './$types'
import { apiFetch } from '$lib/api'

// La page d'une fiche (lot C2b-2). Publiée : tout le monde la voit. Brouillon, relecture,
// retirée : son auteur seulement (le cœur répond 404 aux autres, on fait pareil).
export const load: PageServerLoad = async ({ fetch, parent, params }) => {
	const { token, modules } = await parent()
	if (!modules?.creations) error(404, 'Not found')
	if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(params.slug)) error(404, 'Not found')
	const res = await apiFetch(fetch, `/creations/${params.slug}`, token ? { headers: { Authorization: `Bearer ${token}` } } : {}).catch(() => null)
	if (!res) error(503, 'Unavailable')
	if (res.status === 404) error(404, 'Not found')
	if (!res.ok) error(503, 'Unavailable')
	const json = await res.json()
	return {
		fiche: json.creation as Record<string, unknown>,
		// L'état et le motif ne sont envoyés qu'à l'auteur (ficheView côté cœur)
		isAuthor: typeof json.creation?.state === 'string',
		advances: (json.advances ?? []) as { excerpt: string; created_at: string }[],
		replies: Number(json.replies) || 0,
		others: (json.others ?? []) as { slug: string; title: string; type_label: string; cover_url: string }[],
		authorPublished: Number(json.author_published) || 0,
	}
}
