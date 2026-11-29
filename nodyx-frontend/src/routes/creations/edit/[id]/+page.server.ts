import { error, redirect } from '@sveltejs/kit'
import type { PageServerLoad } from './$types'
import { apiFetch } from '$lib/api'

// Reprendre SA fiche (brouillon ou publiée) dans le formulaire (lot C2b-1). Une fiche qui n'est
// pas à toi : 404, comme le cœur (on ne dit jamais qu'elle existe).
export const load: PageServerLoad = async ({ fetch, parent, params, url }) => {
	const { token, user, modules } = await parent()
	if (!modules?.creations) error(404, 'Not found')
	if (!token || !user) redirect(302, `/auth/login?redirectTo=${encodeURIComponent(url.pathname)}`)
	const auth = { headers: { Authorization: `Bearer ${token}` } }
	const [cfgRes, mineRes] = await Promise.all([
		apiFetch(fetch, '/creations/config', auth).catch(() => null),
		apiFetch(fetch, '/creations/mine', auth).catch(() => null),
	])
	if (!cfgRes?.ok || !mineRes?.ok) error(503, 'Unavailable')
	const { config } = await cfgRes.json()
	const { creations } = await mineRes.json() as { creations: Record<string, unknown>[] }
	const fiche = creations.find(c => c.id === params.id)
	if (!fiche) error(404, 'Not found')
	return { config, userId: user.id as string, fiche }
}
