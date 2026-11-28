import type { AnatomyLine, FieldSchema } from './_types'

// Étapes (lot L5, maquette builder-maquette) : un parcours en quelques étapes pour guider les
// nouveaux. Les numéros sont automatiques, dans l'ordre de la liste. Libellés : clés i18n.
export const K = 'hpw.etapes.'
export const MAX_ETAPES = 6

export interface Etape { title: string; text: string }

export const ETAPES_SCHEMA: FieldSchema[] = [
	{ key: 'title', type: 'text', label: `${K}title`, example: `${K}title_ph`, default: '' },
	{ key: 'text', type: 'textarea', label: `${K}text`, example: `${K}text_ph`, default: '' },
	{
		key: 'items', type: 'list', label: `${K}items`, hint: `${K}items_hint`, maxItems: MAX_ETAPES, itemLabelKey: 'title',
		newItem: { title: '', text: '' },
		fields: [
			{ key: 'title', type: 'text', label: `${K}item_title`, example: `${K}item_title_ph` },
			{ key: 'text', type: 'textarea', label: `${K}item_text`, example: `${K}item_text_ph` },
		],
	},
]

export function etapesAnatomy(): AnatomyLine[] {
	return [
		{ labelKey: `${K}anat_num_l`, textKey: `${K}anat_num` },
		{ labelKey: `${K}anat_text_l`, textKey: `${K}anat_text` },
	]
}

/** Les étapes lisibles d'une config : une étape sans titre ne s'affiche pas. */
export function etapesOf(config: Record<string, unknown>): Etape[] {
	const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
	return (Array.isArray(config.items) ? config.items : [])
		.slice(0, MAX_ETAPES)
		.map(x => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {}))
		.map(x => ({ title: s(x.title), text: s(x.text) }))
		.filter(e => e.title)
}

/** Le contenu de départ : quatre étapes d'exemple, à réécrire. */
export function etapesStarter(t: (k: string) => string): Record<string, unknown> {
	return {
		title: t(`${K}title_ph`), text: t(`${K}text_ph`),
		items: [1, 2, 3, 4].map(n => ({ title: t(`${K}ex${n}_title`), text: t(`${K}ex${n}_text`) })),
	}
}
