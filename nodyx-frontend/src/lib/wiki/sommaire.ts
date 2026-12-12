// Le sommaire du wiki (12/12/2026, demandé pour Wildlands) : au lieu d'une longue liste de cartes
// toutes pareilles, de grandes cases, une par catégorie, chacune avec ses pages. On sait où aller
// d'un coup d'œil, et chaque page est rangée dans UNE seule case (celle de sa catégorie).
//
// Sans réglage, une case par catégorie, dans l'ordre où le wiki les donne. Une instance peut
// décrire ses cases (titre, phrase, image, page d'entrée, liens en plus) dans instanceConfig.ts ;
// les pages d'une catégorie qu'aucune case ne prend tombent dans « le reste », jamais perdues.
// Module pur, testé (sommaire.test.ts).

export interface SommairePage { slug: string; title: string; category: string | null; views: number }

/** Une case décrite par l'instance. `category` : la catégorie du wiki qu'elle range. */
export interface SommaireCaseConfig {
	category: string
	title?: string
	text?: string
	img?: string
	/** La page d'entrée (son adresse) : le titre de la case y mène. Sinon, la liste de la catégorie. */
	entry?: string
	/** Des liens en plus, hors du wiki (des guides du forum, par exemple). */
	links?: { title: string; href: string }[]
}

export interface SommaireCase {
	category: string
	title: string
	text: string
	img: string
	href: string
	pages: SommairePage[]
	links: { title: string; href: string }[]
	/** Toutes les pages de la case, y compris celles que la vignette n'affiche pas. */
	total: number
}

export interface Sommaire { cases: SommaireCase[]; rest: SommairePage[] }

/** Combien de pages une case montre ; le reste est derrière « Tout voir ». */
export const PAGES_PAR_CASE = 6

export function categoryHref(category: string): string {
	return `/wiki?category=${encodeURIComponent(category)}`
}

const byViews = (a: SommairePage, b: SommairePage) => b.views - a.views || a.title.localeCompare(b.title)

/** Une adresse interne seulement (« /… », pas « //… ») : une case ne mène jamais ailleurs par surprise. */
function internal(href: unknown): string {
	return typeof href === 'string' && href.startsWith('/') && !href.startsWith('//') ? href : ''
}

export function buildSommaire(pages: SommairePage[], categories: string[], config: SommaireCaseConfig[] | null): Sommaire {
	const byCat = new Map<string, SommairePage[]>()
	const rest: SommairePage[] = []
	for (const p of pages) {
		if (!p.category) { rest.push(p); continue }
		const list = byCat.get(p.category) ?? []
		list.push(p)
		byCat.set(p.category, list)
	}

	const wanted: SommaireCaseConfig[] = config?.length
		? config
		: [...new Set([...categories, ...byCat.keys()])].map(category => ({ category }))

	const taken = new Set<string>()
	const cases: SommaireCase[] = []
	for (const c of wanted) {
		if (!c?.category || taken.has(c.category)) continue
		const list = (byCat.get(c.category) ?? []).slice().sort(byViews)
		const links = (c.links ?? []).filter(l => l?.title && internal(l.href)).map(l => ({ title: l.title, href: internal(l.href) }))
		if (!list.length && !links.length) continue
		taken.add(c.category)
		const entry = internal(c.entry)
		// La page d'entrée passe en tête de sa case : c'est elle qu'on lit en premier
		const entrySlug = entry.startsWith('/wiki/') ? entry.slice(6) : ''
		const ordered = entrySlug ? [...list.filter(p => p.slug === entrySlug), ...list.filter(p => p.slug !== entrySlug)] : list
		cases.push({
			category: c.category,
			title: c.title?.trim() || c.category,
			text: c.text?.trim() ?? '',
			img: internal(c.img),
			href: entry || categoryHref(c.category),
			pages: ordered.slice(0, PAGES_PAR_CASE),
			links,
			total: list.length,
		})
	}

	// Les catégories qu'aucune case ne prend : leurs pages rejoignent le reste
	for (const [cat, list] of byCat) if (!taken.has(cat)) rest.push(...list)
	return { cases, rest: rest.sort((a, b) => a.title.localeCompare(b.title)) }
}

/** Les onglets du wiki dans l'ordre des cases du sommaire ; les autres catégories ensuite, telles quelles. */
export function orderCategories(categories: string[], config: SommaireCaseConfig[] | null): string[] {
	if (!config?.length) return categories
	const rank = new Map(config.map((c, i) => [c?.category, i] as const))
	return categories
		.map((c, i) => ({ c, i, r: rank.get(c) ?? config.length + i }))
		.sort((a, b) => a.r - b.r)
		.map(x => x.c)
}

/** Une ancienne adresse fusionnée dans une autre : la nouvelle, ou rien. */
export function wikiRedirect(slug: string, redirects: Record<string, string>): string | null {
	const to = Object.prototype.hasOwnProperty.call(redirects, slug) ? redirects[slug] : ''
	return typeof to === 'string' && /^[a-z0-9-]+$/.test(to) && to !== slug ? to : null
}
