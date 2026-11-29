import type { PageServerLoad } from './$types'
import { apiFetch } from '$lib/api'

// Réglages du module Créations (lot C4a) : les réglages enregistrés, l'état du module, et les
// catégories du forum (pour choisir où naissent les sujets liés). Le layout admin vérifie l'accès.
type Cat = { id: string; name: string; children?: Cat[] }
function flatten(list: Cat[], depth = 0, out: { id: string; name: string; depth: number }[] = []) {
	for (const c of list ?? []) { out.push({ id: c.id, name: c.name, depth }); flatten(c.children ?? [], depth + 1, out) }
	return out
}

export const load: PageServerLoad = async ({ fetch, cookies }) => {
	const token = cookies.get('token')
	const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
	const [cfgRes, modRes, catRes] = await Promise.all([
		apiFetch(fetch, '/admin/creations/config', { headers }).catch(() => null),
		apiFetch(fetch, '/admin/modules', { headers }).catch(() => null),
		apiFetch(fetch, '/instance/categories').catch(() => null),
	])
	if (!cfgRes?.ok) return { failed: true as const }
	const { config } = await cfgRes.json()
	const modules = modRes?.ok ? await modRes.json() as { id: string; enabled: boolean }[] : []
	const cats = catRes?.ok ? (await catRes.json()).categories as Cat[] : []
	return {
		failed: false as const,
		config,
		enabled: !!modules.find(m => m.id === 'creations')?.enabled,
		categories: flatten(cats),
	}
}
