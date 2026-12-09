import type { AnatomyLine, CheckContext, FieldSchema, WidgetCheck } from './_types'
import { safeImg } from '../widgets/vitrineUrls'

// « Tu fais quoi, toi ? » (lot L5, maquette builder-maquette) : des onglets par métier. Chaque
// onglet a une phrase, une photo de la médiathèque et ses espaces sur le forum (des catégories,
// avec leur nombre de sujets lu dans Nodyx). Libellés : clés i18n (« hpw. »).
export const K = 'hpw.metiers.'
export const MAX_METIERS = 8

export interface Metier { name: string; text: string; img: string; categories: string[] }

export const METIERS_SCHEMA: FieldSchema[] = [
	{ key: 'title', type: 'text', label: `${K}title`, example: `${K}title_ph`, default: '' },
	{
		key: 'items', type: 'list', label: `${K}items`, hint: `${K}items_hint`, maxItems: MAX_METIERS, itemLabelKey: 'name',
		newItem: { name: '', text: '', img: '', categories: [] },
		fields: [
			{ key: 'name', type: 'text', label: `${K}name`, example: `${K}name_ph` },
			{ key: 'text', type: 'textarea', label: `${K}text`, example: `${K}text_ph` },
			{ key: 'img', type: 'media', label: `${K}img` },
			{ key: 'categories', type: 'categories', label: `${K}categories`, hint: `${K}categories_hint` },
		],
	},
]

export function metiersAnatomy(): AnatomyLine[] {
	return [
		{ labelKey: `${K}anat_tabs_l`, textKey: `${K}anat_tabs` },
		{ labelKey: `${K}anat_spaces_l`, textKey: `${K}anat_spaces` },
		{ labelKey: `${K}anat_img_l`, textKey: `${K}anat_img` },
	]
}

/** Les métiers lisibles d'une config : nom obligatoire, catégories sous forme de liste. */
export function metiersOf(config: Record<string, unknown>): Metier[] {
	const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
	return (Array.isArray(config.items) ? config.items : [])
		.slice(0, MAX_METIERS)
		.map(x => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {}))
		.map(x => ({ name: s(x.name), text: s(x.text), img: s(x.img), categories: Array.isArray(x.categories) ? x.categories.filter((c): c is string => typeof c === 'string' && !!c) : [] }))
		.filter(m => m.name)
}

/** Le contenu de départ : trois métiers d'exemple, sans catégorie cochée (l'admin choisit). */
export function metiersStarter(t: (k: string) => string): Record<string, unknown> {
	return {
		title: t(`${K}title_ph`),
		items: [1, 2, 3].map(n => ({ name: t(`${K}ex${n}_name`), text: t(`${K}ex${n}_text`), img: '', categories: [] })),
	}
}

/**
 * « Avant de publier » : un onglet sans photo s'affiche sans image, un onglet sans espace
 * ne mène nulle part. Les indices suivent la liste enregistrée (pour ouvrir le bon onglet).
 */
export function metiersChecks(config: Record<string, unknown>, _ctx: CheckContext): WidgetCheck[] {
	const out: WidgetCheck[] = []
	const items = Array.isArray(config.items) ? config.items.slice(0, MAX_METIERS) : []
	items.forEach((x, i) => {
		const m = x && typeof x === 'object' ? (x as Record<string, unknown>) : {}
		const tab = typeof m.name === 'string' ? m.name.trim() : ''
		if (!tab) return // un onglet sans nom ne s'affiche pas (metiersOf)
		if (!safeImg(m.img)) out.push({ level: 'warning', titleKey: 'hpe.check.tab_img', textKey: 'hpe.check.tab_img_text', vars: { tab }, actionKey: 'hpe.check.tab_img_action', field: `items.${i}.img` })
		if (!(Array.isArray(m.categories) && m.categories.some(c => typeof c === 'string' && c))) out.push({ level: 'warning', titleKey: 'hpe.check.tab_spaces', textKey: 'hpe.check.tab_spaces_text', vars: { tab }, actionKey: 'hpe.check.tab_spaces_action', field: `items.${i}.categories` })
	})
	return out
}
