import { redirect, error } from '@sveltejs/kit'
import type { PageServerLoad } from './$types'
import { apiFetch } from '$lib/api'
import { wikiRedirect } from '$lib/wiki/sommaire'
import { WIKI_REDIRECTS } from '$lib/wiki/instanceConfig'

export const load: PageServerLoad = async ({ fetch, parent, params }) => {
	// Une page fusionnée dans une autre : son ancienne adresse y mène, pour de bon (301)
	const to = wikiRedirect(params.slug, WIKI_REDIRECTS)
	if (to) redirect(301, `/wiki/${to}`)

	const { token } = await parent()
	// Sans compte : le cœur ne renvoie que les pages publiques (plus de détour par la connexion)

	const res = await apiFetch(fetch, `/wiki/${params.slug}`, {
		headers: token ? { Authorization: `Bearer ${token}` } : {},
	})

	if (res.status === 503) redirect(302, '/')
	// Introuvable pour un visiteur : peut-être une page réservée aux membres. On propose de se
	// connecter, comme avant, que la page existe ou non (rien n'est révélé).
	if (res.status === 404 && !token) redirect(302, `/auth/login?redirectTo=/wiki/${params.slug}`)
	if (res.status === 404) error(404, 'Page introuvable')
	if (!res.ok) error(500, 'Erreur')

	const wikiPage = await res.json()
	return { wikiPage }
}
