import type { PageServerLoad } from './$types';
import { apiFetch } from '$lib/api';
import { layoutUsesTags, measureExtras } from '$lib/homepage/measures';
import { upcomingEvents } from '$lib/homepage/agenda';
import { layoutUsesNow, nowOf } from '$lib/homepage/now';

export const load: PageServerLoad = async ({ fetch, parent }) => {
	const { modules, ssrLocale } = await parent()

	const [infoRes, catRes, threadsRes, featuredRes, eventsRes, homepageRes, widgetStoreRes, gridRes, extensionsRes] = await Promise.all([
		apiFetch(fetch, '/instance/info'),
		apiFetch(fetch, '/instance/categories'),
		apiFetch(fetch, '/instance/threads/recent'),
		apiFetch(fetch, '/instance/threads/featured'),
		modules['events-public'] ? apiFetch(fetch, '/instance/events-public?limit=6') : Promise.resolve(null),
		apiFetch(fetch, '/instance/homepage'),
		apiFetch(fetch, '/widget-store-public'),
		apiFetch(fetch, '/instance/homepage/grid'),
		// Extensions activees (SDK api 1). Tolerante : une instance qui n'a pas
		// encore la table repond en erreur, la page d'accueil ne doit pas tomber
		// pour autant.
		apiFetch(fetch, `/extensions/public?locale=${encodeURIComponent(ssrLocale ?? '')}`).catch(() => null),
	]);

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const [infoJson, catJson, threadsJson, featuredJson, eventsJson, homepageJson, widgetStoreJson, gridJson, extensionsJson]: any[] = await Promise.all([
		infoRes.ok          ? infoRes.json()          : {},
		catRes.ok           ? catRes.json()           : {},
		threadsRes.ok       ? threadsRes.json()       : {},
		featuredRes.ok      ? featuredRes.json()      : {},
		eventsRes?.ok       ? eventsRes.json()        : {},
		homepageRes.ok      ? homepageRes.json()      : { positions: [] },
		widgetStoreRes?.ok  ? widgetStoreRes.json()   : { widgets: [] },
		gridRes?.ok         ? gridRes.json()          : { layout: null, theme: {} },
		extensionsRes?.ok   ? extensionsRes.json()    : { extensions: [] },
	]);

	// Chiffres (lot L4) : les tags ne sont chargés que si un chiffre de la grille publiée en
	// compte ; catégories et événements sont déjà là. « En ce moment » (lot L8) : seulement si la
	// grille a le bloc ou le chiffre « en vocal ». Les deux partent ensemble.
	const [tagsJson, nowJson]: [{ tags?: unknown }, unknown] = await Promise.all([
		layoutUsesTags(gridJson.layout)
			? apiFetch(fetch, '/instance/tags').then(r => (r.ok ? r.json() : {})).catch(() => ({}))
			: Promise.resolve({}),
		layoutUsesNow(gridJson.layout)
			? apiFetch(fetch, '/instance/now').then(r => (r.ok ? r.json() : null)).catch(() => null)
			: Promise.resolve(null),
	])
	const extras = measureExtras({ categories: catJson.categories, tags: tagsJson.tags, events: eventsJson?.events })
	const nowState = nowOf(nowJson)

	// Resolve hero-banner dynamic variant server-side (live > event > night > default)
	// and inject into the hero-banner widget config so the component gets it pre-resolved
	let heroVariant: 'live' | 'event' | 'night' | 'default' = 'default'
	let featuredEvent: Record<string, unknown> | null = null

	const now = new Date()
	const hour = now.getHours()

	// Check for featured event in next 72h
	if (eventsJson?.events?.length > 0) {
		const upcoming = eventsJson.events.find((e: any) =>
			e.tags?.includes('featured') || e.is_featured
		)
		if (upcoming) {
			heroVariant = 'event'
			featuredEvent = upcoming
		}
	}

	// Night variant (22h–6h)
	if (heroVariant === 'default' && (hour >= 22 || hour < 6)) {
		heroVariant = 'night'
	}

	// Inject variant into homepage data
	const positions = (homepageJson.positions ?? []).map((pos: any) => ({
		...pos,
		widgets: (pos.widgets ?? []).map((w: any) => {
			if (w.widget_type === 'hero-banner') {
				return {
					...w,
					config: {
						...w.config,
						_variant: heroVariant,
						_featured_event: featuredEvent,
					},
				}
			}
			return w
		}),
	}))

	return {
		// Normalisation défensive : si l'API est down au démarrage, on ne crashe pas
		instance: {
			name:         infoJson.name         ?? 'Nodyx',
			description:  infoJson.description  ?? '',
			language:     infoJson.language      ?? 'fr',
			country:      infoJson.country       ?? '',
			slug:         infoJson.slug          ?? '',
			community_id: infoJson.community_id  ?? null,
			member_count: infoJson.member_count  ?? 0,
			online_count: infoJson.online_count  ?? 0,
			thread_count: infoJson.thread_count  ?? 0,
			post_count:   infoJson.post_count    ?? 0,
			logo_url:     infoJson.logo_url      ?? null,
			banner_url:   infoJson.banner_url    ?? null,
			version:      infoJson.version       ?? null,
			// Ce que le bloc Chiffres lit (lot L4)
			...extras,
			// Ce que le bloc « À venir » lit (lot L3)
			events: upcomingEvents(eventsJson?.events),
			// Ce que « En ce moment » et le chiffre « en vocal » lisent (lot L8)
			now:         nowState,
			voice_total: nowState.voice_total,
		},
		categories:    catJson.categories      ?? [],
		threads:       threadsJson.threads      ?? [],
		articles:      featuredJson.articles    ?? [],
		publicEvents:  eventsJson?.events       ?? [],
		// Homepage builder positions
		homepagePositions: positions,
		// Installed widgets (externe → Web Components) : Record<id, manifest>
		installedWidgets: Object.fromEntries(
			(widgetStoreJson.widgets ?? []).map((w: any) => [w.id, w.manifest])
		),
		// Extensions activées (SDK api 1) : surfaces widget montées en frame isolée
		extensions: extensionsJson?.extensions ?? [],
		// Grid Builder v2 — layout publié + thème
		// Si layout est non-null → GridRenderer prend le relais sur la homepage
		gridLayout: gridJson.layout ?? null,
		gridTheme:  gridJson.theme  ?? {},
	};
};
