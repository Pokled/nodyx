import type { WidgetPlugin } from './_types'
import Affiche from '../widgets/Affiche.svelte'
import { K, AFFICHE_SCHEMA, afficheAnatomy, afficheStarter, afficheChecks } from './afficheSchema'

const plugin: WidgetPlugin = {
	id:        'affiche',
	label:     `${K}label`,
	icon:      '🎬',
	desc:      `${K}desc`,
	family:    'gaming',
	phase:     1,
	component: Affiche,
	schema:    AFFICHE_SCHEMA,
	anatomy:   afficheAnatomy,
	starter:   afficheStarter,
	checks:    afficheChecks,
}

export default plugin
