import type { PageServerLoad } from './$types'
import { apiFetch } from '$lib/api'

// Rapports de bug envoyés par un jeu (maquette validée le 16/12/2026).
// Porte fermée sur l'instance : le cœur répond 404, la page le dit simplement.
export const load: PageServerLoad = async ({ fetch, cookies }) => {
	const token = cookies.get('token')
	const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
	try {
		const res = await apiFetch(fetch, '/admin/bug-reports?status=new', { headers })
		if (res.status === 404) return { disabled: true, failed: false, data: null }
		if (!res.ok) return { disabled: false, failed: true, data: null }
		return { disabled: false, failed: false, data: await res.json() }
	} catch {
		return { disabled: false, failed: true, data: null }
	}
}
