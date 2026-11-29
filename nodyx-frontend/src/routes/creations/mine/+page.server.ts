import { error, redirect } from '@sveltejs/kit'
import type { PageServerLoad } from './$types'
import { apiFetch } from '$lib/api'

// « Mes créations » (lot C3) : toutes mes fiches, brouillons compris (visibles de moi seul).
export const load: PageServerLoad = async ({ fetch, parent, url }) => {
	const { token, modules } = await parent()
	if (!modules?.creations) error(404, 'Not found')
	if (!token) redirect(302, `/auth/login?redirectTo=${encodeURIComponent(url.pathname)}`)
	const res = await apiFetch(fetch, '/creations/mine', { headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
	if (!res?.ok) error(503, 'Unavailable')
	const { creations } = await res.json()
	return { items: (creations ?? []) as Record<string, unknown>[] }
}
