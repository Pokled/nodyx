import type { WidgetPlugin } from './_types'
import StatsBar from '../widgets/StatsBar.svelte'
import { legacyItems } from '$lib/homepage/measures'

// Chiffres (lot L4, maquette « Chiffres ») : l'admin choisit ce qu'on compte. Libellés : clés i18n
// (« hpw. »). Une barre réglée avant le lot L4 (ses quatre compteurs fixes) se lit comme une liste
// de chiffres et garde son rendu tant qu'on ne la modifie pas.
const K = 'hpw.stats.'

const plugin: WidgetPlugin = {
	id:        'stats-bar',
	label:     `${K}label`,
	icon:      '📊',
	desc:      `${K}desc`,
	family:    'community',
	phase:     1,
	component: StatsBar,
	schema: [
		{
			key: 'items', type: 'list', label: `${K}items`, hint: `${K}items_hint`, maxItems: 5, itemLabelKey: 'label',
			newItem: { measure: 'members', category: '', tag: '', label: '' },
			fields: [
				{ key: 'measure', type: 'measure', label: `${K}measure`, default: 'members' },
				{ key: 'category', type: 'category', label: `${K}category`, showIf: { measure: 'category' } },
				{ key: 'tag', type: 'tag', label: `${K}tag`, showIf: { measure: 'tag' } },
				{ key: 'label', type: 'text', label: `${K}item_label`, example: `${K}item_label_ph` },
			],
		},
	],
	anatomy:   () => [{ labelKey: `${K}anat_l`, textKey: `${K}anat` }],
	normalize: config => (Array.isArray(config.items) ? config : { ...config, items: legacyItems(config) }),
	// Contenu de départ : trois chiffres que toute communauté a
	starter:   () => ({ items: ['members', 'online', 'threads'].map(measure => ({ measure, category: '', tag: '', label: '' })) }),
}

export default plugin
