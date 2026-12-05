import type { PageServerLoad } from './$types';
import { apiFetch } from '$lib/api';
import { measureExtras } from '$lib/homepage/measures';
import { upcomingEvents } from '$lib/homepage/agenda';
import { nowOf } from '$lib/homepage/now';

// Le nouvel éditeur de page d'accueil (lot L1a, SPECS/NODYX_EDITEUR_ACCUEIL_CDC.md §3).
// Mêmes données que l'ancien builder (brouillon, version publiée, thème de la grille,
// widgets installés, extensions), plus ce que les blocs affichent (chiffres de l'instance),
// pour que la page de l'éditeur soit la vraie page, à sa vraie taille.
export const load: PageServerLoad = async ({ fetch, parent }) => {
	const { token, ssrLocale } = await parent();
	const auth = { headers: { Authorization: `Bearer ${token}` } };

	const [gridRes, widgetsRes, extensionsRes, infoRes, catRes, tagsRes, eventsRes, nowRes] = await Promise.all([
		apiFetch(fetch, '/admin/homepage/grid', auth),
		apiFetch(fetch, '/widget-store-public').catch(() => null),
		apiFetch(fetch, `/extensions/public?locale=${encodeURIComponent(ssrLocale ?? '')}`).catch(() => null),
		apiFetch(fetch, '/instance/info').catch(() => null),
		// Les catégories, pour choisir un lien ou une catégorie avec son nombre de sujets (lot L1c)
		apiFetch(fetch, '/instance/categories').catch(() => null),
		// Chiffres (lot L4) : tags et prochain événement, pour « Aujourd'hui : … » dans les réglages
		apiFetch(fetch, '/instance/tags').catch(() => null),
		apiFetch(fetch, '/instance/events-public?limit=6').catch(() => null),
		// « En ce moment » (lot L8) : le bloc et le chiffre « en vocal » montrent le vrai état
		apiFetch(fetch, '/instance/now').catch(() => null),
	]);

	const grid = gridRes.ok ? await gridRes.json() : { draft: null, published: null, theme: {} };
	const widgetsJson = widgetsRes?.ok ? await widgetsRes.json() : { widgets: [] };
	const extensionsJson = extensionsRes?.ok ? await extensionsRes.json() : { extensions: [] };
	const info = infoRes?.ok ? await infoRes.json() : {};
	const catJson = catRes?.ok ? await catRes.json() : { categories: [] };
	const tagsJson = tagsRes?.ok ? await tagsRes.json() : { tags: [] };
	const eventsJson = eventsRes?.ok ? await eventsRes.json() : { events: [] };
	const now = nowOf(nowRes?.ok ? await nowRes.json().catch(() => null) : null);
	// L'identifiant sert à « Avant de publier » : une ancienne page a pu garder l'identifiant
	// de la catégorie au lieu de son nom d'adresse.
	const categories = (catJson.categories ?? []).map((c: { id: string; slug: string; name: string; thread_count?: number; depth?: number }) => ({
		id: c.id, slug: c.slug, name: c.name, thread_count: c.thread_count ?? 0, depth: c.depth ?? 0,
	}));

	return {
		draft:     grid.draft     ?? null,
		published: grid.published ?? null,
		theme:     grid.theme     ?? {},
		installedWidgets: Object.fromEntries(
			(widgetsJson.widgets ?? []).map((w: { id: string; manifest: unknown }) => [w.id, w.manifest]),
		),
		extensions: extensionsJson.extensions ?? [],
		categories,
		instance: {
			name:         info.name         ?? 'Nodyx',
			description:  info.description  ?? '',
			slug:         info.slug         ?? '',
			community_id: info.community_id ?? null,
			member_count: info.member_count ?? 0,
			online_count: info.online_count ?? 0,
			thread_count: info.thread_count ?? 0,
			post_count:   info.post_count   ?? 0,
			logo_url:     info.logo_url     ?? null,
			banner_url:   info.banner_url   ?? null,
			...measureExtras({ categories: catJson.categories, tags: tagsJson.tags, events: eventsJson.events }),
			events: upcomingEvents(eventsJson.events),
			now,
			voice_total: now.voice_total,
		},
	};
};
