import { error, redirect } from '@sveltejs/kit'
import type { PageServerLoad } from './$types'
import { apiFetch } from '$lib/api'

// « Présenter mon projet » (lot C2b-1) : module allumé, membre connecté, réglages de l'instance.
export const load: PageServerLoad = async ({ fetch, parent, url }) => {
	const { token, user, modules } = await parent()
	if (!modules?.creations) error(404, 'Not found')
	if (!token || !user) redirect(302, `/auth/login?redirectTo=${encodeURIComponent(url.pathname)}`)
	const res = await apiFetch(fetch, '/creations/config', { headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
	if (!res?.ok) error(503, 'Unavailable')
	const { config } = await res.json()
	return { config, userId: user.id as string }
}
