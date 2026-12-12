import type { WidgetPlugin } from './_types'
import RendezVous from '../widgets/RendezVous.svelte'
import { K, RDV_SCHEMA, rdvAnatomy, rdvStarter } from './rendezVousSchema'

const plugin: WidgetPlugin = {
	id:        'meetup',
	label:     `${K}label`,
	icon:      '🏰',
	desc:      `${K}desc`,
	family:    'community',
	phase:     1,
	component: RendezVous,
	schema:    RDV_SCHEMA,
	anatomy:   rdvAnatomy,
	starter:   rdvStarter,
}

export default plugin
