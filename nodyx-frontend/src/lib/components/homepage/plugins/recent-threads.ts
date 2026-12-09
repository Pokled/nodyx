import type { WidgetPlugin } from './_types'
import RecentThreads from '../widgets/RecentThreads.svelte'
import { recentThreadsChecks } from './recentThreadsChecks'

// Sujets récents (lot L7, maquette « Sujets récents ») : les derniers sujets du forum, ou d'une
// seule catégorie, filtrés par le cœur (?category=). Libellés : clés i18n (« hpw. »). Les clés
// enregistrées ne changent pas : une page réglée avant ce lot garde ses réglages.
const K = 'hpw.threads.'

export default {
	id:      'recent-threads',
	label:   `${K}label`,
	icon:    '💬',
	desc:    `${K}desc`,
	family:  'community',
	phase:   1,
	component: RecentThreads,
	schema: [
		{ key: 'heading', type: 'text', label: `${K}heading`, example: `${K}heading_ph`, default: '' },
		{ key: 'category_id', type: 'category', label: `${K}category`, hint: `${K}category_hint`, default: '' },
		{ key: 'limit', type: 'slider', label: `${K}limit`, min: 3, max: 10, step: 1, default: 5 },
		{
			key: 'style', type: 'choice-visual', label: `${K}style`, default: 'list',
			options: [
				{ value: 'list', label: `${K}style_list`, sketch: [{ x: 0, y: 4, w: 100, h: 10, tone: 'soft' }, { x: 0, y: 18, w: 100, h: 10, tone: 'soft' }, { x: 0, y: 32, w: 100, h: 10, tone: 'soft' }, { x: 0, y: 46, w: 70, h: 8, tone: 'soft' }] },
				{ value: 'cards', label: `${K}style_cards`, sketch: [{ x: 0, y: 4, w: 31, h: 48, tone: 'soft' }, { x: 34.5, y: 4, w: 31, h: 48, tone: 'soft' }, { x: 69, y: 4, w: 31, h: 48, tone: 'soft' }] },
			],
		},
	],
	advanced: [
		{ key: 'show_avatar', type: 'boolean', label: `${K}show_avatar`, default: true },
		{ key: 'show_category', type: 'boolean', label: `${K}show_category`, default: true },
		{ key: 'show_date', type: 'boolean', label: `${K}show_date`, default: true },
		{ key: 'show_replies', type: 'boolean', label: `${K}show_replies`, default: true },
	],
	anatomy: () => [
		{ labelKey: `${K}anat_list_l`, textKey: `${K}anat_list` },
		{ labelKey: `${K}anat_click_l`, textKey: `${K}anat_click` },
		{ labelKey: `${K}anat_empty_l`, textKey: `${K}anat_empty` },
	],
	starter: t => ({ heading: t(`${K}heading_ph`), category_id: '', limit: 5, style: 'list' }),
	checks: recentThreadsChecks,
} satisfies WidgetPlugin
