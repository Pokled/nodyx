import type { WidgetPlugin } from './_types'
import Metiers from '../widgets/Metiers.svelte'
import { K, METIERS_SCHEMA, metiersAnatomy, metiersStarter, metiersChecks } from './metiersSchema'

const plugin: WidgetPlugin = {
	id:        'metiers',
	label:     `${K}label`,
	icon:      '🧭',
	desc:      `${K}desc`,
	family:    'community',
	phase:     1,
	component: Metiers,
	schema:    METIERS_SCHEMA,
	anatomy:   metiersAnatomy,
	starter:   metiersStarter,
	checks:    metiersChecks,
}

export default plugin
