import type { PageServerLoad } from './$types'
import { apiFetch } from '$lib/api'

// Les fiches, pour l'équipe (lot C4b) : publiées ou retirées, avec les décisions possibles.
export const load: PageServerLoad = async ({ fetch, cookies, url }) => {
	const token = cookies.get('token')
	const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
	const state = url.searchParams.get('state') === 'removed' ? 'removed' : 'published'
	const res = await apiFetch(fetch, `/admin/creations/list?state=${state}`, { headers }).catch(() => null)
	if (!res?.ok) return { failed: true as const, state, items: [] as Record<string, unknown>[] }
	const { creations } = await res.json()
	return { failed: false as const, state, items: (creations ?? []) as Record<string, unknown>[] }
}
